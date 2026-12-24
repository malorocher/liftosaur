import { ICoachSnapshot } from "../../src/models/coachExchange";
import {
  IProgramChange,
  ProgramChange_error,
  ProgramChange_normalizeText,
  ProgramChange_textOf,
} from "../../src/models/programChange";
import { IEither } from "../../src/utils/types";
import { UidFactory_generateUid } from "../../src/utils/generator";
import { ICoachData } from "./coachStore";

export interface ICoachProgram {
  id: string;
  name: string;
  text: string;
  isCurrent: boolean;
  isWaitingForApp: boolean;
}

type IResult<T> = IEither<T, string>;

export function CoachPrograms_list(data: ICoachData, snapshot: ICoachSnapshot): ICoachProgram[] {
  const saved = snapshot.programs.map((program) => {
    const change = data.changes.find((c) => c.programId === program.id);
    return {
      id: program.id,
      name: change?.name ?? program.name,
      text: change?.text ?? ProgramChange_textOf(program),
      isCurrent: program.id === snapshot.currentProgramId,
      isWaitingForApp: change != null,
    };
  });
  const created = data.changes
    .filter((c) => !snapshot.programs.some((p) => p.id === c.programId))
    .map((c) => ({ id: c.programId, name: c.name, text: c.text, isCurrent: false, isWaitingForApp: true }));
  return [...saved, ...created];
}

export function CoachPrograms_find(data: ICoachData, snapshot: ICoachSnapshot, id: string): ICoachProgram | undefined {
  const resolvedId = id === "current" ? snapshot.currentProgramId : id;
  return CoachPrograms_list(data, snapshot).find((p) => p.id === resolvedId);
}

function saveChange(data: ICoachData, change: IProgramChange): ICoachData {
  return { ...data, changes: [...data.changes.filter((c) => c.programId !== change.programId), change] };
}

export function CoachPrograms_create(
  data: ICoachData,
  snapshot: ICoachSnapshot,
  args: { name: string; text: string },
  now: number
): IResult<{ data: ICoachData; change: IProgramChange }> {
  const error = ProgramChange_error(args.text, snapshot.settings);
  if (error != null) {
    return { success: false, error };
  }
  const change: IProgramChange = {
    id: UidFactory_generateUid(8),
    programId: UidFactory_generateUid(8),
    name: args.name,
    text: ProgramChange_normalizeText(args.text),
    isNew: true,
    baseTexts: [],
    createdAt: now,
  };
  return { success: true, data: { data: saveChange(data, change), change } };
}

export function CoachPrograms_update(
  data: ICoachData,
  snapshot: ICoachSnapshot,
  args: { id: string; name?: string; text: string },
  now: number
): IResult<{ data: ICoachData; change: IProgramChange }> {
  const program = CoachPrograms_find(data, snapshot, args.id);
  if (program == null) {
    return { success: false, error: `Program not found: ${args.id}. Call list_programs for the ids.` };
  }
  const error = ProgramChange_error(args.text, snapshot.settings);
  if (error != null) {
    return { success: false, error };
  }
  const previous = data.changes.find((c) => c.programId === program.id);
  const change: IProgramChange = {
    // A new id on every edit: the app may already hold the previous version and is about to confirm that id.
    id: UidFactory_generateUid(8),
    programId: program.id,
    name: args.name || program.name,
    text: ProgramChange_normalizeText(args.text),
    isNew: previous?.isNew ?? false,
    baseTexts: [...(previous?.baseTexts ?? []), program.text],
    createdAt: now,
  };
  return { success: true, data: { data: saveChange(data, change), change } };
}

export function CoachPrograms_cancel(data: ICoachData, programId: string): ICoachData | undefined {
  const changes = data.changes.filter((c) => c.programId !== programId);
  return changes.length === data.changes.length ? undefined : { ...data, changes };
}
