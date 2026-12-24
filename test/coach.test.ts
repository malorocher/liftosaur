/* eslint-disable @typescript-eslint/no-explicit-any */
import "mocha";
import { expect } from "chai";
import { AddressInfo } from "net";
import { Server } from "http";
import { CoachServer_create } from "../server/coach/coachServer";
import { ICoachData, ICoachStore } from "../server/coach/coachStore";
import { coachTools } from "../server/coach/coachTools";
import { CoachExchange_run, ICoachExchangeRequest, ICoachExchangeState } from "../src/models/coachExchange";
import {
  IProgramChange,
  IProgramChangeOutcome,
  ProgramChange_applyAll,
  ProgramChange_build,
  ProgramChange_normalizeText,
  ProgramChange_textOf,
} from "../src/models/programChange";
import { Storage_getDefault } from "../src/models/storage";
import { IProgram, IStorage } from "../src/types";

const appKey = "a".repeat(40);
const mcpKey = "m".repeat(40);
const textA = "# Week 1\n## Day 1\nSquat / 3x5 100lb / progress: lp(5lb)\n";
const textB = "# Week 1\n## Day 1\nSquat / 5x5 100lb / progress: lp(5lb)\n";
const textC = "# Week 1\n## Day 1\nSquat / 1x5 100lb / progress: lp(5lb)\n";

class MemoryStore implements ICoachStore {
  private data: ICoachData = { changes: [], outcomes: [] };
  public read(): ICoachData {
    return this.data;
  }
  public write(data: ICoachData): void {
    this.data = JSON.parse(JSON.stringify(data));
  }
}

class Phone {
  public storage: IStorage;
  public userId = "user1";
  public isWorkoutOngoing = false;
  public requests: ICoachExchangeRequest[] = [];
  public outcomes: IProgramChangeOutcome[] = [];
  private readonly state: ICoachExchangeState = {};
  private readonly url: string;

  constructor(url: string, programs: IProgram[]) {
    this.url = url;
    this.storage = { ...Storage_getDefault(), programs, currentProgramId: programs[0]?.id };
  }

  public edit(text: string): void {
    const [first, ...rest] = this.storage.programs;
    this.storage = { ...this.storage, programs: [ProgramChange_build(first.id, first.name, text, 1), ...rest] };
  }

  public texts(): string[] {
    return this.storage.programs.map(ProgramChange_textOf);
  }

  public sync(): Promise<void> {
    return CoachExchange_run(this.state, {
      source: () => ({ userId: this.userId, storage: this.storage }),
      isWorkoutOngoing: () => this.isWorkoutOngoing,
      post: async (request) => {
        this.requests.push(request);
        const response = await fetch(`${this.url}/exchange`, {
          method: "POST",
          headers: { authorization: `Bearer ${appKey}` },
          body: JSON.stringify(request),
        });
        return response.json();
      },
      applyChanges: (changes) => {
        const result = ProgramChange_applyAll(this.storage.programs, changes, this.storage.settings);
        this.storage = { ...this.storage, programs: result.programs };
        this.outcomes = result.outcomes;
        return result.outcomes;
      },
    });
  }
}

describe("coach", () => {
  let server: Server;
  let url: string;
  let phone: Phone;

  beforeEach(async () => {
    server = CoachServer_create({ store: new MemoryStore(), appKey, mcpKey });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    phone = new Phone(url, [ProgramChange_build("prog", "PPL", textA, 1)]);
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  async function rpc(method: string, params: object = {}): Promise<any> {
    const response = await fetch(`${url}/mcp/${mcpKey}`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await response.json()).result;
  }

  function call(name: string, args: object = {}): Promise<any> {
    return rpc("tools/call", { name, arguments: args });
  }

  it("keeps a normalized program text unchanged when normalized again", () => {
    const once = ProgramChange_normalizeText(textA);
    expect(ProgramChange_normalizeText(once)).to.equal(once);
  });

  it("answers 404 without the right key", async () => {
    const wrongMcp = await fetch(`${url}/mcp/${"x".repeat(40)}`, { method: "POST", body: "{}" });
    const appKeyOnMcp = await fetch(`${url}/mcp/${appKey}`, { method: "POST", body: "{}" });
    const wrongApp = await fetch(`${url}/exchange`, { method: "POST", body: "{}" });
    expect([wrongMcp.status, appKeyOnMcp.status, wrongApp.status]).to.eql([404, 404, 404]);
  });

  it("refuses to start with a short key", () => {
    expect(() => CoachServer_create({ store: new MemoryStore(), appKey: "", mcpKey })).to.throw("at least 32");
  });

  it("lists its tools and asks for a first sync before reading data", async () => {
    expect((await rpc("initialize", { protocolVersion: "2025-06-18" })).protocolVersion).to.equal("2025-06-18");
    expect((await rpc("tools/list")).tools).to.have.length(coachTools.length);
    expect(coachTools).to.have.length(21);
    expect((await call("list_programs")).isError).to.equal(true);
  });

  it("delivers an update and leaves nothing waiting", async () => {
    await phone.sync();
    const saved = await call("update_program", { id: "current", text: textB });
    expect(saved.structuredContent.status).to.equal("waiting_for_phone");
    await phone.sync();
    expect(phone.texts()).to.eql([ProgramChange_normalizeText(textB)]);
    const status = (await call("get_sync_status")).structuredContent;
    expect(status.waitingForPhone).to.eql([]);
    expect(status.lastResults[0].result).to.equal("applied");
    expect((await call("get_program", { id: "current" })).structuredContent.text).to.equal(phone.texts()[0]);
  });

  it("keeps the user's own edit and adds the change as a copy", async () => {
    await phone.sync();
    await call("update_program", { id: "prog", text: textB });
    phone.edit(textC);
    await phone.sync();
    expect(phone.texts()).to.eql([ProgramChange_normalizeText(textC), ProgramChange_normalizeText(textB)]);
    expect(phone.storage.programs[1].name).to.equal("PPL (Claude)");
  });

  it("waits until the workout is over", async () => {
    await phone.sync();
    await call("update_program", { id: "prog", text: textB });
    phone.isWorkoutOngoing = true;
    await phone.sync();
    expect(phone.texts()).to.eql([ProgramChange_normalizeText(textA)]);
    phone.isWorkoutOngoing = false;
    await phone.sync();
    expect(phone.texts()).to.eql([ProgramChange_normalizeText(textB)]);
  });

  it("applies a second edit made while the phone already holds the first one", async () => {
    await phone.sync();
    await call("update_program", { id: "prog", text: textB });
    phone.edit(textB);
    await call("update_program", { id: "prog", text: textC });
    await phone.sync();
    expect(phone.texts()).to.eql([ProgramChange_normalizeText(textC)]);
  });

  it("creates a program once, and edits it before the phone has it", async () => {
    await phone.sync();
    const created = (await call("create_program", { name: "New", text: textB })).structuredContent;
    await call("update_program", { id: created.id, text: textC });
    await phone.sync();
    await phone.sync();
    expect(phone.storage.programs.map((p) => p.name)).to.eql(["PPL", "New"]);
    expect(phone.texts()[1]).to.equal(ProgramChange_normalizeText(textC));
  });

  it("reports a syntax error and saves nothing", async () => {
    await phone.sync();
    const result = await call("update_program", { id: "prog", text: "# Week 1\n## Day 1\nNope Lift / 3x5\n" });
    expect(result.isError).to.equal(true);
    expect((await call("get_sync_status")).structuredContent.waitingForPhone).to.eql([]);
  });

  it("never gives one account's changes to another", async () => {
    await phone.sync();
    await call("update_program", { id: "prog", text: textB });
    phone.userId = "user2";
    await phone.sync();
    expect(phone.texts()).to.eql([ProgramChange_normalizeText(textA)]);
  });

  it("sends the data again only when it changed", async () => {
    await phone.sync();
    await phone.sync();
    expect(phone.requests.map((r) => r.snapshot != null)).to.eql([true, false]);
  });

  it("applies the same change twice with one result", () => {
    const programs = [ProgramChange_build("prog", "PPL", textC, 1)];
    const change: IProgramChange = {
      id: "change",
      programId: "prog",
      name: "PPL",
      text: ProgramChange_normalizeText(textB),
      isNew: false,
      baseTexts: [ProgramChange_normalizeText(textA)],
      createdAt: 1,
    };
    const { settings } = Storage_getDefault();
    const first = ProgramChange_applyAll(programs, [change], settings);
    const second = ProgramChange_applyAll(first.programs, [change], settings);
    expect(first.programs).to.have.length(2);
    expect(second.programs).to.equal(first.programs);
  });
});
