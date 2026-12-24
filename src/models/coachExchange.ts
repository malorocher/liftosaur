import { IHistoryRecord, IProgram, ISettings, IStats, IStorage } from "../types";
import { IProgramChange, IProgramChangeOutcome } from "./programChange";

export interface ICoachSnapshot {
  currentProgramId?: string;
  programs: IProgram[];
  history: IHistoryRecord[];
  settings: ISettings;
  stats: IStats;
}

export interface ICoachExchangeRequest {
  userId: string;
  snapshot?: ICoachSnapshot;
  outcomes: IProgramChangeOutcome[];
}

export interface ICoachExchangeResponse {
  changes: IProgramChange[];
  needsSnapshot: boolean;
}

export function CoachSnapshot_fromStorage(storage: IStorage): ICoachSnapshot {
  return {
    currentProgramId: storage.currentProgramId,
    programs: storage.programs,
    history: storage.history,
    settings: storage.settings,
    stats: storage.stats,
  };
}

export function CoachSnapshot_isSame(a: ICoachSnapshot | undefined, b: ICoachSnapshot): boolean {
  return (
    a != null &&
    a.currentProgramId === b.currentProgramId &&
    a.programs === b.programs &&
    a.history === b.history &&
    a.settings === b.settings &&
    a.stats === b.stats
  );
}

export interface ICoachExchangeDeps {
  // Undefined when nothing may be sent: signed out, corrupted storage, account switch in progress.
  source: () => { userId: string; storage: IStorage } | undefined;
  isWorkoutOngoing: () => boolean;
  post: (request: ICoachExchangeRequest) => Promise<ICoachExchangeResponse>;
  applyChanges: (changes: IProgramChange[]) => IProgramChangeOutcome[];
}

export interface ICoachExchangeState {
  sent?: { userId: string; snapshot: ICoachSnapshot };
}

const maxRounds = 4;

// Runs rounds until the server has the current data, has every outcome, and has no change left to give.
export async function CoachExchange_run(state: ICoachExchangeState, deps: ICoachExchangeDeps): Promise<void> {
  let outcomes: IProgramChangeOutcome[] = [];
  let mustSend = false;
  for (let round = 0; round < maxRounds; round += 1) {
    const source = deps.source();
    if (source == null) {
      return;
    }
    const { userId } = source;
    const snapshot = CoachSnapshot_fromStorage(source.storage);
    const isKnown = state.sent?.userId === userId && CoachSnapshot_isSame(state.sent.snapshot, snapshot);
    const response = await deps.post({ userId, snapshot: isKnown && !mustSend ? undefined : snapshot, outcomes });
    mustSend = response.needsSnapshot;
    state.sent = mustSend ? undefined : { userId, snapshot };
    const acknowledged = new Set(outcomes.map((o) => o.id));
    outcomes = [];
    const changes = response.changes.filter((c) => !acknowledged.has(c.id));
    if (changes.length > 0 && !deps.isWorkoutOngoing() && deps.source()?.userId === userId) {
      outcomes = deps.applyChanges(changes);
    }
    if (outcomes.length === 0 && !mustSend) {
      return;
    }
  }
}
