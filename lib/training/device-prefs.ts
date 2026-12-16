/**
 * What the training screen remembers on this phone for one account: the last units and rest length,
 * and the next set as it stands on the screen. None of it is a record: a set exists only once it is in
 * the session (lib/training/sessions-client.ts). The next set is kept because a phone can drop the
 * app between two taps.
 */
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { WeightUnit } from "@/lib/health/units";

const PREFS_KEY = "training-prefs";
const DRAFT_KEY = "training-next-set";
const INTERVAL_KEY = "training-interval";
const HOWTO_KEY = "training-howto";

export type IntervalPhase = "ready" | "work" | "rest";
export type IntervalTimerState = {
  phase: IntervalPhase;
  round: number;
  totalRounds: number;
  workSeconds: number;
  restSeconds: number;
  phaseSeconds: number;
  endsAt: string;
  pausedLeftSeconds?: number;
};

export type DistanceUnit = "km" | "mi";
/** `restSeconds` 0 starts no timer. */
export type TrainingPrefs = { loadUnit?: WeightUnit; distanceUnit?: DistanceUnit; restSeconds?: number };

/** How the load of a set is meant: a weight, the body with or without added weight, or help. */
export type LoadKind = "weight" | "bodyweight" | "assisted";
export type SetDraft = {
  exercise: string; load: string; unit: WeightUnit; reps: string; rpe: string;
  side: "left" | "right" | null; kind: LoadKind;
};

function readRecord(h: AccountHandle, key: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(readAccountItem(h, key) ?? "null");
    return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  } catch { return {}; }
}
const oneOf = <T>(value: unknown, options: readonly T[]): T | undefined => options.find((o) => o === value);

export function readTrainingPrefs(h: AccountHandle): TrainingPrefs {
  const { loadUnit, distanceUnit, restSeconds } = readRecord(h, PREFS_KEY);
  return {
    loadUnit: oneOf(loadUnit, ["kg", "lb"] as const),
    distanceUnit: oneOf(distanceUnit, ["km", "mi"] as const),
    restSeconds: typeof restSeconds === "number" && Number.isInteger(restSeconds)
      && restSeconds >= 0 && restSeconds <= 3600 ? restSeconds : undefined,
  };
}

export function rememberTrainingPrefs(h: AccountHandle, patch: TrainingPrefs): void {
  if (isCurrent(h)) writeAccountItem(h, PREFS_KEY, JSON.stringify({ ...readTrainingPrefs(h), ...patch }));
}

/** The next set of this session as it was left, or null. */
export function readSetDraft(h: AccountHandle, sessionId: string): SetDraft | null {
  const { sessionId: of, draft } = readRecord(h, DRAFT_KEY);
  if (of !== sessionId || typeof draft !== "object" || draft === null) return null;
  const d = draft as Record<string, unknown>;
  const unit = oneOf(d.unit, ["kg", "lb"] as const);
  const kind = oneOf(d.kind, ["weight", "bodyweight", "assisted"] as const);
  const texts = [d.exercise, d.load, d.reps, d.rpe];
  if (!unit || !kind || !texts.every((t) => typeof t === "string")) return null;
  return { exercise: d.exercise as string, load: d.load as string, reps: d.reps as string, rpe: d.rpe as string,
    unit, kind, side: oneOf(d.side, ["left", "right"] as const) ?? null };
}

export function keepSetDraft(h: AccountHandle, sessionId: string, draft: SetDraft): void {
  if (isCurrent(h)) writeAccountItem(h, DRAFT_KEY, JSON.stringify({ sessionId, draft }));
}

export function readIntervalState(h: AccountHandle, sessionId: string): IntervalTimerState | null {
  const { sessionId: of, state } = readRecord(h, INTERVAL_KEY);
  if (of !== sessionId || typeof state !== "object" || state === null) return null;
  const s = state as Record<string, unknown>;
  const phase = oneOf(s.phase, ["ready", "work", "rest"] as const);
  if (
    !phase ||
    typeof s.round !== "number" ||
    typeof s.totalRounds !== "number" ||
    typeof s.workSeconds !== "number" ||
    typeof s.restSeconds !== "number" ||
    typeof s.phaseSeconds !== "number" ||
    typeof s.endsAt !== "string"
  ) {
    return null;
  }
  return {
    phase,
    round: s.round,
    totalRounds: s.totalRounds,
    workSeconds: s.workSeconds,
    restSeconds: s.restSeconds,
    phaseSeconds: s.phaseSeconds,
    endsAt: s.endsAt,
    ...(typeof s.pausedLeftSeconds === "number" ? { pausedLeftSeconds: s.pausedLeftSeconds } : {}),
  };
}

export function keepIntervalState(h: AccountHandle, sessionId: string, state: IntervalTimerState | null): void {
  if (!isCurrent(h)) return;
  writeAccountItem(h, INTERVAL_KEY, JSON.stringify(state ? { sessionId, state } : { sessionId: "", state: null }));
}

export function readHowToOpen(h: AccountHandle, exerciseKeyStr: string): boolean {
  const record = readRecord(h, HOWTO_KEY);
  return record[exerciseKeyStr] === true;
}

export function rememberHowToOpen(h: AccountHandle, exerciseKeyStr: string, open: boolean): void {
  if (!isCurrent(h)) return;
  const record = readRecord(h, HOWTO_KEY);
  writeAccountItem(h, HOWTO_KEY, JSON.stringify({ ...record, [exerciseKeyStr]: open }));
}
