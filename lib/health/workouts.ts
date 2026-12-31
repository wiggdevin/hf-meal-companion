// Pure wire shapes, deduplication, and quick-log helpers for workouts and manual sleep.
import { z } from "zod";
import { MAX_DISTANCE_M } from "@/lib/training/shared";
import { ianaTimeZoneSchema, MAX_WORKOUT_KCAL, WORKOUT_MODALITIES, type WorkoutModality } from "@/lib/health/contract";

export const WORKOUT_PRESET_MINUTES = [20, 30, 45, 60] as const;
export const SLEEP_QUALITIES = [1, 2, 3, 4, 5] as const;
export const MAX_WORKOUT_MINUTES = 24 * 60;
export const MAX_SLEEP_MINUTES = 24 * 60;
export const VENDOR_EDITABLE_FIELDS = ["rpe", "notes"] as const;
export const MODALITY_LABELS: Record<WorkoutModality, string> = { strength: "Strength", endurance: "Cardio", hiit: "Intervals", recovery: "Mobility", other: "Other" };

export type Workout = {
  id: string; modality: WorkoutModality; title: string | null; start: string; end: string; tz: string;
  activeKcal: number | null; distanceM: number | null; avgHrBpm: number | null; rpe: number | null;
  notes: string | null; source: string; rev: number; unlinkedWorkoutIds?: readonly string[];
  /** The training session behind it, only when the reader asks for it (`listWorkouts`). */
  sessionId?: string;
  /** Only in the answer to a repeated request: it was saved, and removed since. */
  removed?: true;
};
export type ManualSleep = { id: string; localDate: string; start: string; end: string; minutes: number; quality: number | null; notes: string | null; savedAt: string; rev: number;
  /** Only in the answer to a repeated request: it was saved, and removed since. */
  removed?: true };
/** `manual` is the night typed in for the evening of `date`, whichever side of midnight it began. `nap`: only a nap is on record, so the night itself is still open. */
export type SleepNight = { date: string; minutes: number | null; source: string | null; hrv: number | null; rhr: number | null; readiness: number | null; manual: ManualSleep | null; nap?: true };
type WorkoutWeek = { sessions: number; minutes: number; kcal: number | null; modalities: { modality: WorkoutModality; sessions: number; minutes: number }[] };

const iso = z.iso.datetime({ offset: true });
const rpe = z.number().int().min(1).max(10).nullable();
const notes = z.string().trim().max(500).nullable();
const title = z.string().trim().min(1).max(120).nullable().optional();
const windowWithin = (maxMin: number) => (w: { start: string; end: string }) =>
  Date.parse(w.end) > Date.parse(w.start) && Date.parse(w.end) - Date.parse(w.start) <= maxMin * 60_000;

export const workoutCreateSchema = z.object({
  requestId: z.string().min(1).max(100).refine((v) => !v.startsWith("training:"), "requestId cannot start with training:").optional(),
  modality: z.enum(WORKOUT_MODALITIES), title, start: iso, end: iso, tz: ianaTimeZoneSchema,
  activeKcal: z.number().min(0).max(MAX_WORKOUT_KCAL).nullable().optional(), distanceM: z.number().min(0).max(MAX_DISTANCE_M).nullable().optional(),
  rpe: rpe.optional(), notes: notes.optional(),
}).refine(windowWithin(MAX_WORKOUT_MINUTES), { message: "end must be after start, within a day", path: ["end"] });
export type WorkoutCreate = z.infer<typeof workoutCreateSchema>;

export const workoutPatchSchema = z.object({
  rev: z.number().int().min(1), modality: z.enum(WORKOUT_MODALITIES).optional(), title,
  start: iso.optional(), end: iso.optional(), activeKcal: z.number().min(0).max(MAX_WORKOUT_KCAL).nullable().optional(),
  rpe: rpe.optional(), notes: notes.optional(),
});
export type WorkoutPatch = z.infer<typeof workoutPatchSchema>;

export const sleepCreateSchema = z.object({
  requestId: z.string().min(1).max(100), start: iso, end: iso, tz: ianaTimeZoneSchema,
  quality: z.number().int().min(1).max(5).nullable().optional(), notes: notes.optional(),
}).refine(windowWithin(MAX_SLEEP_MINUTES), { message: "end must be after start, within a day", path: ["end"] });
export type SleepCreate = z.infer<typeof sleepCreateSchema>;
/** A typed night keeps the time it ended; the minutes say when it began. */
export type SleepPatch = { rev: number; minutes: number; quality: number | null; tz: string };

export const workoutMinutes = (w: Pick<Workout, "start" | "end">): number =>
  Math.max(0, Math.round((Date.parse(w.end) - Date.parse(w.start)) / 60_000));

/** Two records of one workout: they share half of the shorter one or more. */
export function sameSession(a: Pick<Workout, "start" | "end">, b: Pick<Workout, "start" | "end">): boolean {
  const [aS, aE, bS, bE] = [a.start, a.end, b.start, b.end].map(Date.parse);
  const shared = Math.min(aE, bE) - Math.max(aS, bS);
  return shared > 0 && shared >= Math.min(aE - aS, bE - bS) / 2;
}

type Copyable = Pick<Workout, "modality" | "start" | "end" | "activeKcal" | "rpe"> & Partial<Pick<Workout, "id" | "source" | "title" | "notes" | "distanceM" | "unlinkedWorkoutIds" | "sessionId">>;

/** Drops hand-logged copies of synced sessions of the same modality unless explicitly unlinked. A session keeps its own numbers and
 *  takes the ones it misses from its copy, and it carries the words of both.
 *  Two rows that name different zones match here too: they overlap in time, and both stay in the range that is read. To take a hand
 *  log off its own day because of a session on another one is for the person to say (JE-015), so `settledRange` does not. */
export function withoutManualCopies<T extends Copyable>(workouts: T[]): T[] {
  const copyOf = (manual: T, synced: T) =>
    manual.source === "manual" && synced.source !== undefined && synced.source !== "manual"
    && !(synced.id !== undefined && manual.unlinkedWorkoutIds?.includes(synced.id))
    && manual.modality === synced.modality && sameSession(manual, synced);
  const len = (w: T) => Date.parse(w.end) - Date.parse(w.start);
  return workouts.filter((w) => !workouts.some((other) => copyOf(w, other))).map((w) => {
    const copies = workouts.filter((other) => copyOf(other, w));
    if (copies.length === 0) return w;
    // Words that the row has already are not said again: `settledRange` can have handed them over before.
    const words = (key: "title" | "notes", by: string) => copies.reduce((all, c) =>
      !c[key] || `${by}${all ?? ""}${by}`.includes(`${by}${c[key]}${by}`) ? all : all ? `${all}${by}${c[key]}` : c[key], w[key]);
    // A copy of several synced parts: what the measured ones leave over goes to the others, by length. A second row for the time of a
    // measured one, from another app, is no other part and gets nothing.
    const shared = (key: "activeKcal" | "distanceM") => {
      const known = copies.find((c) => typeof c[key] === "number");
      if (!known) return w[key];
      const parts = workouts.filter((other) => copyOf(known, other)), measured = parts.filter((p) => typeof p[key] === "number");
      const open = parts.filter((p) => !measured.some((m) => sameSession(m, p)));
      if (!open.includes(w)) return w[key];
      return Math.max(0, measured.reduce((left, m) => left - m[key]!, known[key]!)) * (len(w) / open.reduce((sum, p) => sum + len(p), 0));
    };
    const sessionId = w.sessionId ?? copies.find((c) => c.sessionId)?.sessionId;
    return {
      ...w, ...(sessionId ? { sessionId } : {}), title: words("title", ", "), notes: words("notes", "\n"), rpe: w.rpe ?? copies.find((c) => c.rpe !== null)?.rpe ?? null,
      activeKcal: shared("activeKcal") ?? null, distanceM: shared("distanceM"),
    };
  });
}

export function summarizeWorkouts(workouts: Workout[]): WorkoutWeek {
  const unique = withoutManualCopies(workouts);
  const modalities = WORKOUT_MODALITIES.map((modality) => {
    const of = unique.filter((w) => w.modality === modality);
    return { modality, sessions: of.length, minutes: of.reduce((a, w) => a + workoutMinutes(w), 0) };
  }).filter((m) => m.sessions > 0).sort((a, b) => b.minutes - a.minutes);
  const knownKcal = unique.filter((w) => w.activeKcal !== null).map((w) => w.activeKcal as number);
  return {
    sessions: unique.length, minutes: unique.reduce((a, w) => a + workoutMinutes(w), 0),
    kcal: knownKcal.length > 0 ? Math.round(knownKcal.reduce((a, v) => a + v, 0)) : null, modalities,
  };
}

const freshRequestId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `workout-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const presetWorkout = (modality: WorkoutModality, minutes: number, now: Date, tz: string, extra: { activeKcal?: number | null; rpe?: number | null; requestId?: string } = {}): WorkoutCreate => ({
  requestId: extra.requestId ?? freshRequestId(), modality,
  start: new Date(now.getTime() - minutes * 60_000).toISOString(), end: now.toISOString(), tz,
  activeKcal: extra.activeKcal ?? null, rpe: extra.rpe ?? null,
});

/** Reuses the failed quick-log body/requestId while inputs match and fewer than `minutes` have elapsed. */
export function quickLogBody(failed: WorkoutCreate | null, input: { modality: WorkoutModality; minutes: number; activeKcal: number | null; rpe: number | null }, now: Date, tz: string): WorkoutCreate {
  const fresh = presetWorkout(input.modality, input.minutes, now, tz, { activeKcal: input.activeKcal, rpe: input.rpe });
  if (!failed) return fresh;
  const same = failed.modality === fresh.modality && failed.activeKcal === fresh.activeKcal && failed.rpe === fresh.rpe && workoutMinutes(failed) === input.minutes;
  const age = now.getTime() - Date.parse(failed.end);
  return same && age >= 0 && age < input.minutes * 60_000 ? failed : fresh;
}

function localWallParts(instant: Date, tz: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(instant).map((p) => [p.type, p.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour) % 24, minute: Number(parts.minute) };
}

/** Anchors evening "Last night" logs to 07:00 local instead of treating them as daytime naps, and so the night of an earlier `evening`. */
export function lastNightWake(now: Date, tz: string, evening: string | null = null): Date {
  const p = localWallParts(now, tz);
  if (!evening && p.hour < 12) return now;
  const targetMs = evening ? Date.parse(`${evening}T07:00:00Z`) + 86_400_000 : Date.UTC(p.year, p.month - 1, p.day, 7, 0, 0);
  let guess = targetMs;
  for (let i = 0; i < 2; i += 1) {
    const s = localWallParts(new Date(guess), tz);
    guess += targetMs - Date.UTC(s.year, s.month - 1, s.day, s.hour, s.minute, 0);
  }
  return new Date(guess);
}

export const sleepFromHours = (hours: number, wake: Date, tz: string, quality: number | null, requestId: string): SleepCreate => ({
  requestId, start: new Date(wake.getTime() - Math.round(hours * 60) * 60_000).toISOString(), end: wake.toISOString(), tz, quality,
});

export type SentSleep = { at: number; evening?: string | null; body: SleepCreate };
/** Within three hours the same tap sends the same night again: `evening` is null for "last night", which would name another one after midnight. */
export function quickSleepBody(sent: SentSleep | null, hours: number, quality: number | null, now: Date, tz: string, evening: string | null = null): SentSleep {
  const at = now.getTime(), again = sent && at >= sent.at && at - sent.at < 10_800_000 && sent.body.quality === quality && (sent.evening ?? null) === evening
    && Date.parse(sent.body.end) - Date.parse(sent.body.start) === hours * 3_600_000;
  return again ? sent : { at, evening, body: sleepFromHours(hours, lastNightWake(now, tz, evening), tz, quality, freshRequestId()) };
}
