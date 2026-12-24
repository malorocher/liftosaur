import { IProgram, ISettings } from "../types";
import {
  PlannerProgram_evaluateFull,
  PlannerProgram_evaluateText,
  PlannerProgram_generateFullText,
} from "../pages/planner/models/plannerProgram";

export interface IProgramChange {
  id: string;
  programId: string;
  name: string;
  text: string;
  isNew: boolean;
  // Every text this change may replace: the one Claude read, plus earlier versions of the same change.
  baseTexts: string[];
  createdAt: number;
}

export type IProgramChangeResult = "applied" | "copied" | "rejected";

export interface IProgramChangeOutcome {
  id: string;
  programId: string;
  name: string;
  result: IProgramChangeResult;
  message?: string;
}

export function ProgramChange_textOf(program: IProgram): string {
  return PlannerProgram_generateFullText(program.planner?.weeks ?? []);
}

export function ProgramChange_normalizeText(text: string): string {
  return PlannerProgram_generateFullText(PlannerProgram_evaluateText(text));
}

export function ProgramChange_error(text: string, settings: ISettings): string | undefined {
  const { evaluatedWeeks } = PlannerProgram_evaluateFull(text, settings);
  return evaluatedWeeks.success ? undefined : evaluatedWeeks.error.message;
}

function withText(program: IProgram, name: string, text: string): IProgram {
  const weeks = PlannerProgram_evaluateText(text);
  return { ...program, name, isMultiweek: weeks.length > 1, planner: { vtype: "planner", name, weeks } };
}

export function ProgramChange_build(id: string, name: string, text: string, clonedAt: number): IProgram {
  const program: IProgram = {
    vtype: "program",
    id,
    name,
    url: "",
    author: "",
    shortDescription: "",
    description: "",
    nextDay: 1,
    exercises: [],
    days: [],
    weeks: [],
    isMultiweek: false,
    tags: [],
    clonedAt,
  };
  return withText(program, name, text);
}

function isAlreadyApplied(program: IProgram, change: IProgramChange): boolean {
  return program.name === change.name && ProgramChange_textOf(program) === change.text;
}

function applyOne(
  programs: IProgram[],
  change: IProgramChange,
  settings: ISettings
): { programs: IProgram[]; result: IProgramChangeResult; message?: string } {
  const error = ProgramChange_error(change.text, settings);
  if (error != null) {
    return { programs, result: "rejected", message: error };
  }
  const existing = programs.find((p) => p.id === change.programId);
  if (existing != null) {
    if (isAlreadyApplied(existing, change)) {
      return { programs, result: "applied" };
    }
    if (change.baseTexts.includes(ProgramChange_textOf(existing))) {
      const updated = withText(existing, change.name, change.text);
      return { programs: programs.map((p) => (p.id === existing.id ? updated : p)), result: "applied" };
    }
  } else if (change.isNew) {
    const created = ProgramChange_build(change.programId, change.name, change.text, change.createdAt);
    return { programs: [...programs, created], result: "applied" };
  }
  if (programs.some((p) => p.id === change.id)) {
    return { programs, result: "copied" };
  }
  const copy = ProgramChange_build(change.id, `${change.name} (Claude)`, change.text, change.createdAt);
  return { programs: [...programs, copy], result: "copied" };
}

export function ProgramChange_applyAll(
  programs: IProgram[],
  changes: IProgramChange[],
  settings: ISettings
): { programs: IProgram[]; outcomes: IProgramChangeOutcome[] } {
  let current = programs;
  const outcomes = changes.map((change) => {
    const applied = applyOne(current, change, settings);
    current = applied.programs;
    return {
      id: change.id,
      programId: change.programId,
      name: change.name,
      result: applied.result,
      message: applied.message,
    };
  });
  return { programs: current, outcomes };
}
