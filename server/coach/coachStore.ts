import * as fs from "fs";
import * as path from "path";
import { ICoachSnapshot } from "../../src/models/coachExchange";
import { IProgramChange, IProgramChangeOutcome } from "../../src/models/programChange";

export interface ICoachData {
  userId?: string;
  snapshotAt?: number;
  snapshot?: ICoachSnapshot;
  changes: IProgramChange[];
  outcomes: (IProgramChangeOutcome & { at: number })[];
}

export interface ICoachStore {
  read(): ICoachData;
  write(data: ICoachData): void;
}

export class CoachFileStore implements ICoachStore {
  private data: ICoachData | undefined;

  constructor(private readonly file: string) {}

  public read(): ICoachData {
    if (this.data == null) {
      this.data = fs.existsSync(this.file)
        ? (JSON.parse(fs.readFileSync(this.file, "utf8")) as ICoachData)
        : { changes: [], outcomes: [] };
    }
    return this.data;
  }

  public write(data: ICoachData): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(temporary, this.file);
    this.data = data;
  }
}
