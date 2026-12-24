import { ICoachExchangeRequest, ICoachExchangeResponse } from "../../src/models/coachExchange";
import { ICoachStore } from "./coachStore";

const maxOutcomes = 20;

export function CoachExchangeHandler_isRequest(value: unknown): value is ICoachExchangeRequest {
  if (typeof value !== "object" || value == null) {
    return false;
  }
  const request = value as Partial<ICoachExchangeRequest>;
  const { snapshot } = request;
  const isSnapshotValid =
    snapshot == null ||
    (Array.isArray(snapshot.programs) && Array.isArray(snapshot.history) && typeof snapshot.settings === "object");
  return typeof request.userId === "string" && Array.isArray(request.outcomes) && isSnapshotValid;
}

export function CoachExchangeHandler_handle(
  store: ICoachStore,
  request: ICoachExchangeRequest,
  now: number
): ICoachExchangeResponse {
  const old = store.read();
  // A change is written against one account's programs, so another account must never receive it.
  const isSameUser = old.userId === request.userId;
  if (!isSameUser && request.snapshot == null) {
    return { changes: [], needsSnapshot: true };
  }
  const pending = isSameUser ? old.changes : [];
  const settled = request.outcomes.filter((o) => pending.some((c) => c.id === o.id));
  const settledIds = new Set(settled.map((o) => o.id));
  const changes = pending.filter((c) => !settledIds.has(c.id));
  store.write({
    userId: request.userId,
    snapshotAt: now,
    snapshot: request.snapshot ?? old.snapshot,
    changes,
    outcomes: [...settled.map((o) => ({ ...o, at: now })), ...(isSameUser ? old.outcomes : [])].slice(0, maxOutcomes),
  });
  return { changes, needsSnapshot: false };
}
