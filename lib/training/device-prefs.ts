// Per-account device-only training UI state: units, rest length, sound, next-set draft, interval timer, how-to toggles.
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { WeightUnit } from "@/lib/health/units";
import { loadStore } from "@/lib/store";
import { PREFS_KEY } from "@/lib/training/distance-unit";

const [DRAFT_KEY, RUN_KEY, INTERVAL_KEY, HOWTO_KEY, PLAN_KEY, NO_SIDES_KEY] =
  ["training-next-set", "training-run-figures", "training-interval", "training-howto", "training-plan-date", "training-no-sides"];

export type IntervalPhase = "ready" | "work" | "rest";
export type IntervalTimerState = {
  phase: IntervalPhase; round: number; totalRounds: number; workSeconds: number;
  restSeconds: number; phaseSeconds: number; endsAt: string; pausedLeftSeconds?: number;
};
export type DistanceUnit = "km" | "mi";
/** `sound`: the tone when time is up, on unless turned off. `soundTab`: the tab that makes it. */
export type TrainingPrefs = { loadUnit?: WeightUnit; distanceUnit?: DistanceUnit; restSeconds?: number; sound?: boolean; soundTab?: string };
export type LoadKind = "weight" | "bodyweight" | "assisted";
export type SetDraft = { exercise: string; load: string; unit: WeightUnit; reps: string; rpe: string; side: "left" | "right" | null; kind: LoadKind };
/** What is typed on a live run or ride, with the revision it was typed over: a newer figure from another device is never replaced by it. */
export type RunDraft = {
  unit: DistanceUnit; distance: { text: string; baseRev: number; before: string; beforeUnit: DistanceUnit } | null; effort: { text: string; baseRev: number } | null;
  notes?: { text: string; baseRev: number } | null;
};

const readRecord = (h: AccountHandle, key: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(readAccountItem(h, key) ?? "null");
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch { return {}; }
};
const writeIfCurrent = (h: AccountHandle, key: string, value: unknown) => { if (isCurrent(h)) writeAccountItem(h, key, JSON.stringify(value)); };
const oneOf = <T>(v: unknown, options: readonly T[]): T | undefined => options.find((o) => o === v);
const readScoped = (h: AccountHandle, key: string, field: string, sessionId: string): Record<string, unknown> | null => {
  const rec = readRecord(h, key);
  const inner = rec[field];
  return rec.sessionId === sessionId && typeof inner === "object" && inner !== null ? (inner as Record<string, unknown>) : null;
};

export function readTrainingPrefs(h: AccountHandle): TrainingPrefs {
  const { loadUnit, distanceUnit, restSeconds, sound, soundTab } = readRecord(h, PREFS_KEY);
  return {
    loadUnit: oneOf(loadUnit, ["kg", "lb"] as const),
    distanceUnit: oneOf(distanceUnit, ["km", "mi"] as const),
    restSeconds: typeof restSeconds === "number" && Number.isInteger(restSeconds) && restSeconds >= 0 && restSeconds <= 3600 ? restSeconds : undefined,
    sound: oneOf(sound, [true, false] as const),
    soundTab: typeof soundTab === "string" ? soundTab : undefined,
  };
}
/** The unit picked last on this phone, else the one that goes with the weight unit. */
export const preferredDistance = (h: AccountHandle | null): DistanceUnit =>
  (h && readTrainingPrefs(h).distanceUnit) ?? (loadStore().settings.weightUnit === "kg" ? "km" : "mi");
export const rememberTrainingPrefs = (h: AccountHandle, patch: TrainingPrefs): void => writeIfCurrent(h, PREFS_KEY, { ...readTrainingPrefs(h), ...patch });

export function readSetDraft(h: AccountHandle, sessionId: string): SetDraft | null {
  const d = readScoped(h, DRAFT_KEY, "draft", sessionId);
  if (!d) return null;
  const [unit, kind] = [oneOf(d.unit, ["kg", "lb"] as const), oneOf(d.kind, ["weight", "bodyweight", "assisted"] as const)];
  if (!unit || !kind || ![d.exercise, d.load, d.reps, d.rpe].every((t) => typeof t === "string")) return null;
  return { exercise: d.exercise as string, load: d.load as string, reps: d.reps as string, rpe: d.rpe as string, unit, kind, side: oneOf(d.side, ["left", "right"] as const) ?? null };
}
export const keepSetDraft = (h: AccountHandle, sessionId: string, draft: SetDraft): void => writeIfCurrent(h, DRAFT_KEY, { sessionId, draft });

export function readRunDraft(h: AccountHandle, sessionId: string): RunDraft | null {
  const d = readScoped(h, RUN_KEY, "draft", sessionId) as Partial<RunDraft> | null;
  const unit = oneOf(d?.unit, ["km", "mi"] as const); if (!d || !unit) return null;
  const typed = <T extends { text: string; baseRev: number }>(v: T | null | undefined): T | null =>
    typeof v?.text === "string" && Number.isInteger(v.baseRev) ? v : null;
  const distance = typed(d.distance);
  return { unit, effort: typed(d.effort), ...(d.notes && { notes: typed(d.notes) }),
    distance: typeof distance?.before === "string" && oneOf(distance.beforeUnit, ["km", "mi"] as const) ? distance : null };
}
export const keepRunDraft = (h: AccountHandle, sessionId: string, draft: RunDraft): void => writeIfCurrent(h, RUN_KEY, { sessionId, draft });

export function readIntervalState(h: AccountHandle, sessionId: string): IntervalTimerState | null {
  const s = readScoped(h, INTERVAL_KEY, "state", sessionId);
  if (!s) return null;
  const phase = oneOf(s.phase, ["ready", "work", "rest"] as const);
  if (!phase || ![s.round, s.totalRounds, s.workSeconds, s.restSeconds, s.phaseSeconds].every((n) => typeof n === "number") || typeof s.endsAt !== "string") return null;
  return {
    phase, round: s.round as number, totalRounds: s.totalRounds as number, workSeconds: s.workSeconds as number,
    restSeconds: s.restSeconds as number, phaseSeconds: s.phaseSeconds as number, endsAt: s.endsAt,
    ...(typeof s.pausedLeftSeconds === "number" ? { pausedLeftSeconds: s.pausedLeftSeconds } : {}),
  };
}
export const keepIntervalState = (h: AccountHandle, sessionId: string, state: IntervalTimerState | null): void =>
  writeIfCurrent(h, INTERVAL_KEY, state ? { sessionId, state } : { sessionId: "", state: null });

/** The date of the program whose workout a live lift is. A workout can be done early or made up, so it need not be the day the lift began. */
export function readPlanDate(h: AccountHandle, sessionId: string): string | null {
  const { sessionId: of, date } = readRecord(h, PLAN_KEY); return of === sessionId && typeof date === "string" ? date : null;
}
export const keepPlanDate = (h: AccountHandle, sessionId: string, date: string): void => writeIfCurrent(h, PLAN_KEY, { sessionId, date });

/** The person does this movement with both sides in one set, although the library has it one side at a time. */
export const readNoSides = (h: AccountHandle, key: string): boolean => readRecord(h, NO_SIDES_KEY)[key] === true;
export const rememberNoSides = (h: AccountHandle, key: string, off: boolean): void => writeIfCurrent(h, NO_SIDES_KEY, { ...readRecord(h, NO_SIDES_KEY), [key]: off });

export const readHowToOpen = (h: AccountHandle, key: string): boolean => readRecord(h, HOWTO_KEY)[key] === true;
export const rememberHowToOpen = (h: AccountHandle, key: string, open: boolean): void => writeIfCurrent(h, HOWTO_KEY, { ...readRecord(h, HOWTO_KEY), [key]: open });

// Session-local undo. A later workout must never inherit the choice, timer, or draft.
const EASY_KEY = "training-easy-session";
export type EasierSession = {
  exercise:string; side:SetDraft["side"]; before:string; after:string; completed:number;
  timer: { original:string; extended:string } | null;
};
export function readEasierSession(h:AccountHandle,id:string):EasierSession|null {
  const entry=readScoped(h,EASY_KEY,"choice",id);
  if (!entry || typeof entry.exercise!=="string" || typeof entry.before!=="string" || typeof entry.after!=="string" ||
    typeof entry.completed!=="number" || !Number.isSafeInteger(entry.completed)) return null;
  const { exercise,before,after,completed } = entry;
  const side=oneOf(entry.side,["left","right"] as const)??null;
  const timer=entry.timer as EasierSession["timer"];
  const valid=timer && typeof timer.original==="string" && typeof timer.extended==="string" &&
    Date.parse(timer.extended)>Date.parse(timer.original) && Date.parse(timer.extended)-Date.parse(timer.original)<32_000;
  return { exercise,side,before,after,completed,timer:valid?timer:null };
}
export const keepEasierSession = (h: AccountHandle, sessionId: string, choice: EasierSession|null) =>
  writeIfCurrent(h, EASY_KEY, { sessionId,choice });
