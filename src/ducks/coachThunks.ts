import { lb } from "lens-shmens";
import { IDispatch, IThunk } from "./types";
import { IState, updateState } from "../models/state";
import { Toast_show } from "../models/toast";
import { Progress_getCurrentProgress } from "../models/progress";
import {
  CoachExchange_run,
  CoachSnapshot_fromStorage,
  CoachSnapshot_isSame,
  ICoachExchangeRequest,
  ICoachExchangeResponse,
  ICoachExchangeState,
} from "../models/coachExchange";
import { IProgramChange, IProgramChangeOutcome, ProgramChange_applyAll } from "../models/programChange";
import { CoachConfig_get, ICoachConfig } from "../utils/coachConfig";

const debounceMs = 1000;
const timeoutMs = 30000;

const exchangeState: ICoachExchangeState = {};
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;
let isQueued = false;

async function post(config: ICoachConfig, request: ICoachExchangeRequest): Promise<ICoachExchangeResponse> {
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${config.url}/exchange`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.key}` },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Coach server answered ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(abortTimer);
  }
}

function toastText(outcomes: IProgramChangeOutcome[]): string | undefined {
  const saved = outcomes.filter((o) => o.result !== "rejected");
  if (saved.length === 0) {
    return undefined;
  }
  const names = saved.map((o) => (o.result === "copied" ? `${o.name} (Claude)` : o.name));
  return `Claude updated ${Array.from(new Set(names)).join(", ")}`;
}

function applyChanges(dispatch: IDispatch, getState: () => IState, changes: IProgramChange[]): IProgramChangeOutcome[] {
  const { programs, settings } = getState().storage;
  const result = ProgramChange_applyAll(programs, changes, settings);
  if (result.programs !== programs) {
    const text = toastText(result.outcomes);
    updateState(
      dispatch,
      [lb<IState>().p("storage").p("programs").record(result.programs), ...(text != null ? [Toast_show(text)] : [])],
      "Apply program changes from Claude"
    );
  }
  return result.outcomes;
}

async function exchange(dispatch: IDispatch, getState: () => IState, config: ICoachConfig): Promise<void> {
  try {
    await CoachExchange_run(exchangeState, {
      source: () => {
        const state = getState();
        const canSend =
          state.user != null && state.errors.corruptedstorage == null && !state.nosync && !state.loginDecisionPending;
        return canSend && state.user != null ? { userId: state.user.id, storage: state.storage } : undefined;
      },
      isWorkoutOngoing: () => Progress_getCurrentProgress(getState()) != null,
      post: (request) => post(config, request),
      applyChanges: (changes) => applyChanges(dispatch, getState, changes),
    });
  } catch (e) {
    console.log("Coach exchange failed", e instanceof Error ? e.message : String(e));
  }
}

export function CoachThunks_isAffectedBy(oldState: IState, newState: IState): boolean {
  return !CoachSnapshot_isSame(
    CoachSnapshot_fromStorage(oldState.storage),
    CoachSnapshot_fromStorage(newState.storage)
  );
}

export function Thunk_coachExchange(): IThunk {
  return async (dispatch, getState) => {
    const config = CoachConfig_get();
    if (config == null) {
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (running != null) {
        isQueued = true;
        return;
      }
      running = exchange(dispatch, getState, config).finally(() => {
        running = undefined;
        if (isQueued) {
          isQueued = false;
          dispatch(Thunk_coachExchange());
        }
      });
    }, debounceMs);
  };
}
