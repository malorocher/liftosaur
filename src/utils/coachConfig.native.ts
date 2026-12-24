import type { ICoachConfig } from "./coachConfig";

declare const __COACH_URL__: string;
declare const __COACH_KEY__: string;

export function CoachConfig_get(): ICoachConfig | undefined {
  const url = __COACH_URL__;
  const key = __COACH_KEY__;
  return url && key ? { url, key } : undefined;
}
