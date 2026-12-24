import { IMcpToolDef, mcpTools } from "../../lambda/mcp/tools";
import { McpToolExecutor_execute } from "../../lambda/mcp/executor";
import {
  McpReference_getBuiltinProgram,
  McpReference_getLiftohistoryReference,
  McpReference_getLiftoscriptExamples,
  McpReference_getLiftoscriptReference,
  McpReference_getProgramDesignGuide,
  McpReference_listBuiltinPrograms,
  McpReference_listExercises,
} from "../../lambda/mcp/reference";
import { ILimitedUserDao } from "../../lambda/dao/userDao";
import { IDI } from "../../lambda/utils/di";
import { LiftohistorySerializer_serialize } from "../../src/liftohistory/liftohistorySerializer";
import { ICoachSnapshot } from "../../src/models/coachExchange";
import { IProgramChange } from "../../src/models/programChange";
import { IEither } from "../../src/utils/types";
import { ICoachData, ICoachStore } from "./coachStore";
import {
  CoachPrograms_cancel,
  CoachPrograms_create,
  CoachPrograms_find,
  CoachPrograms_list,
  CoachPrograms_update,
} from "./coachPrograms";

type IArgs = Record<string, unknown>;
type IToolResult = IEither<unknown, string>;

const officialReadTools = [
  "list_custom_exercises",
  "get_custom_exercise",
  "list_exercise_data",
  "get_exercise_data",
  "get_program_stats",
  "run_playground",
];

const officialToolNames = [
  "get_history",
  "get_history_record",
  "list_programs",
  "get_program",
  "create_program",
  "update_program",
  "get_liftoscript_reference",
  "get_liftoscript_examples",
  "get_program_design_guide",
  "get_liftohistory_reference",
  "list_builtin_programs",
  "get_builtin_program",
  "list_exercises",
  ...officialReadTools,
];

const deliveryNote =
  "\n\nThe phone picks the change up the next time the app is open outside a workout. If the user edited the same program in the meantime, the app keeps theirs and adds this one as a copy.";

const ownTools: IMcpToolDef[] = [
  {
    name: "get_sync_status",
    description:
      "Tell when the phone last sent its data, which program changes still wait for the phone, and what happened to the last ones (applied, copied next to the user's own edit, or rejected).",
    annotations: { title: "Sync status", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cancel_program_change",
    description: "Drop a program change that the phone has not picked up yet.",
    annotations: { title: "Cancel program change", readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: { programId: { type: "string", description: "Program ID, from get_sync_status" } },
      required: ["programId"],
    },
  },
];

export const coachTools: IMcpToolDef[] = [
  ...mcpTools
    .filter((t) => officialToolNames.includes(t.name))
    .map((t) =>
      t.name === "create_program" || t.name === "update_program"
        ? { ...t, description: `${t.description}${deliveryNote}` }
        : t
    ),
  ...ownTools,
];

function ok(data: unknown): IToolResult {
  return { success: true, data };
}

function fail(error: string): IToolResult {
  return { success: false, error };
}

function stringArg(args: IArgs, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function dateArg(args: IArgs, key: string): IEither<number | undefined, string> {
  const raw = args[key];
  if (raw == null || raw === "") {
    return { success: true, data: undefined };
  }
  const numeric = Number(raw);
  const time = Number.isFinite(numeric)
    ? numeric > 9999999999
      ? numeric
      : numeric * 1000
    : new Date(String(raw)).getTime();
  return Number.isFinite(time) ? { success: true, data: time } : { success: false, error: `Invalid ${key}: ${raw}` };
}

function getHistory(snapshot: ICoachSnapshot, args: IArgs): IToolResult {
  const start = dateArg(args, "startDate");
  const end = dateArg(args, "endDate");
  if (!start.success) {
    return start;
  }
  if (!end.success) {
    return end;
  }
  const limit = Math.max(1, Math.min(parseInt(String(args.limit ?? "50"), 10) || 50, 200));
  const cursor = args.cursor != null && args.cursor !== "" ? Number(args.cursor) : undefined;
  const matching = [...snapshot.history]
    .sort((a, b) => b.id - a.id)
    .filter(
      (r) =>
        (start.data == null || r.startTime >= start.data) &&
        (end.data == null || r.startTime <= end.data) &&
        (cursor == null || r.id < cursor)
    );
  const page = matching.slice(0, limit);
  const hasMore = matching.length > limit;
  return ok({
    records: page.map((r) => ({ id: r.id, text: LiftohistorySerializer_serialize(r, snapshot.settings) })),
    hasMore,
    nextCursor: hasMore ? page[page.length - 1].id : undefined,
  });
}

function changeSummary(change: IProgramChange): object {
  return { programId: change.programId, name: change.name, createdAt: new Date(change.createdAt).toISOString() };
}

function getSyncStatus(data: ICoachData): IToolResult {
  return ok({
    phoneLastSentDataAt: data.snapshotAt != null ? new Date(data.snapshotAt).toISOString() : undefined,
    waitingForPhone: data.changes.map(changeSummary),
    lastResults: data.outcomes.map(({ at, ...outcome }) => ({ ...outcome, at: new Date(at).toISOString() })),
  });
}

function saveProgram(
  store: ICoachStore,
  result: IEither<{ data: ICoachData; change: IProgramChange }, string>
): IToolResult {
  if (!result.success) {
    return fail(
      `${result.error}\n\nHint: If you haven't read the Liftoscript reference yet, call get_liftoscript_reference first.`
    );
  }
  store.write(result.data.data);
  const { change } = result.data;
  return ok({ id: change.programId, name: change.name, text: change.text, status: "waiting_for_phone" });
}

function runReference(toolName: string, args: IArgs): IToolResult | undefined {
  switch (toolName) {
    case "get_liftoscript_reference":
      return ok(McpReference_getLiftoscriptReference());
    case "get_liftoscript_examples":
      return ok(McpReference_getLiftoscriptExamples());
    case "get_program_design_guide":
      return ok(McpReference_getProgramDesignGuide());
    case "get_liftohistory_reference":
      return ok(McpReference_getLiftohistoryReference());
    case "list_exercises":
      return ok(McpReference_listExercises().join("\n"));
    case "list_builtin_programs":
      return ok(
        McpReference_listBuiltinPrograms()
          .map((p) => `${p.id}: ${p.name}`)
          .join("\n")
      );
    case "get_builtin_program": {
      const id = stringArg(args, "id") ?? "";
      const program = /^[\w-]+$/.test(id) ? McpReference_getBuiltinProgram(id) : undefined;
      return program != null ? ok(program) : fail(`Built-in program not found: ${id}`);
    }
    default:
      return undefined;
  }
}

async function runOfficialReadTool(toolName: string, args: IArgs, snapshot: ICoachSnapshot): Promise<IToolResult> {
  const user = { storage: snapshot } as unknown as ILimitedUserDao;
  // These tools only read `user.storage`; an empty DI makes any database access throw instead of passing silently.
  const result = await McpToolExecutor_execute(toolName, args, "", user, "", {} as IDI);
  if (result.success) {
    return ok(result.data);
  }
  const details = (result.error.details ?? []).map((d) => `Line ${d.line}, col ${d.offset}: ${d.message}`);
  return fail([result.error.message, ...details].join("\n"));
}

export async function CoachTools_run(
  store: ICoachStore,
  toolName: string,
  args: IArgs,
  now: number
): Promise<IToolResult> {
  const reference = runReference(toolName, args);
  if (reference != null) {
    return reference;
  }
  const data = store.read();
  const { snapshot } = data;
  if (snapshot == null) {
    return fail("The phone has not sent any data yet. Open Liftosaur-fork on the phone, signed in, and try again.");
  }
  if (officialReadTools.includes(toolName)) {
    return runOfficialReadTool(toolName, args, snapshot);
  }
  switch (toolName) {
    case "get_history":
      return getHistory(snapshot, args);
    case "get_history_record": {
      const record = snapshot.history.find((r) => r.id === Number(args.id));
      return record != null
        ? ok({ id: record.id, text: LiftohistorySerializer_serialize(record, snapshot.settings) })
        : fail("History record not found");
    }
    case "list_programs":
      return ok({ programs: CoachPrograms_list(data, snapshot).map(({ text: _text, ...program }) => program) });
    case "get_program": {
      const program = CoachPrograms_find(data, snapshot, stringArg(args, "id") ?? "current");
      return program != null ? ok(program) : fail("Program not found. Call list_programs for the ids.");
    }
    case "create_program": {
      const name = stringArg(args, "name");
      const text = stringArg(args, "text") ?? stringArg(args, "programText");
      return name != null && text != null
        ? saveProgram(store, CoachPrograms_create(data, snapshot, { name, text }, now))
        : fail("Missing required parameters 'name' and 'text'");
    }
    case "update_program": {
      const id = stringArg(args, "id");
      const text = stringArg(args, "text") ?? stringArg(args, "programText");
      return id != null && text != null
        ? saveProgram(store, CoachPrograms_update(data, snapshot, { id, name: stringArg(args, "name"), text }, now))
        : fail("Missing required parameters 'id' and 'text'");
    }
    case "get_sync_status":
      return getSyncStatus(data);
    case "cancel_program_change": {
      const cancelled = CoachPrograms_cancel(data, stringArg(args, "programId") ?? "");
      if (cancelled == null) {
        return fail("No change is waiting for this program");
      }
      store.write(cancelled);
      return ok({ cancelled: true });
    }
    default:
      return fail(`Unknown tool: ${toolName}`);
  }
}
