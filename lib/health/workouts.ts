/**
 * Workouts and hand-logged sleep (Lane 4): the wire shapes shared by the routes, the client cache
 * and the Body cards. Pure — no I/O.
 *
 * A HealthKit workout keeps its vendor numbers: the owner may add an effort (RPE) or a note, never
 * rewrite its time, modality or energy (the next sync would put them back). A hand-logged session
 * is the owner's own and every field is editable. Removal is a soft delete on both.
 */
import { z } from "zod";
import {
  ianaTimeZoneSchema, MAX_WORKOUT_KCAL, WORKOUT_MODALITIES, type WorkoutModality,
} from "@/lib/health/contract";

export const WORKOUT_PRESET_MINUTES = [20, 30, 45, 60] as const;
export const SLEEP_QUALITIES = [1, 2, 3, 4, 5] as const;
export const MAX_WORKOUT_MINUTES = 24 * 60;
export const MAX_SLEEP_MINUTES = 24 * 60;

export type Workout = {
  id: string;
  modality: WorkoutModality;
  title: string | null;
  start: string;
  end: string;
  tz: string;
  activeKcal: number | null;
  distanceM: number | null;
  avgHrBpm: number | null;
  rpe: number | null;
  notes: string | null;
  /** The source kind (`apple_healthkit`, …) or `manual` for a session logged here. */
  source: string;
  rev: number;
  /** Imported workout ids the person explicitly unlinked from this manual session's workout. */
  unlinkedWorkoutIds?: readonly string[];
};

export type ManualSleep = {
  id: string;
  localDate: string;
  start: string;
  end: string;
  minutes: number;
  quality: number | null;
  notes: string | null;
};

export type SleepNight = {
  date: string;
  minutes: number | null;
  source: string | null;
  hrv: number | null;
  rhr: number | null;
  readiness: number | null;
  manual: ManualSleep | null;
};

const iso = z.iso.datetime({ offset: true });
const zone = ianaTimeZoneSchema;
const rpe = z.number().int().min(1).max(10).nullable();
const notes = z.string().trim().max(500).nullable();

export const workoutCreateSchema = z.object({
  /** `training:` is the key of the workout a finished training session lands (lib/server/training-sessions.ts). */
  requestId: z.string().min(1).max(100)
    .refine((v) => !v.startsWith("training:"), "requestId cannot start with training:").optional(),
  modality: z.enum(WORKOUT_MODALITIES),
  title: z.string().trim().min(1).max(120).nullable().optional(),
  start: iso,
  end: iso,
  tz: zone,
  activeKcal: z.number().min(0).max(MAX_WORKOUT_KCAL).nullable().optional(),
  rpe: rpe.optional(),
  notes: notes.optional(),
}).refine((w) => Date.parse(w.end) > Date.parse(w.start)
  && Date.parse(w.end) - Date.parse(w.start) <= MAX_WORKOUT_MINUTES * 60_000,
{ message: "end must be after start, within a day", path: ["end"] });
export type WorkoutCreate = z.infer<typeof workoutCreateSchema>;

/** `rev` is the version the phone last saw: a stale edit answers 409 instead of overwriting. */
export const workoutPatchSchema = z.object({
  rev: z.number().int().min(1),
  modality: z.enum(WORKOUT_MODALITIES).optional(),
  title: z.string().trim().min(1).max(120).nullable().optional(),
  start: iso.optional(),
  end: iso.optional(),
  activeKcal: z.number().min(0).max(MAX_WORKOUT_KCAL).nullable().optional(),
  rpe: rpe.optional(),
  notes: notes.optional(),
});
export type WorkoutPatch = z.infer<typeof workoutPatchSchema>;
export const VENDOR_EDITABLE_FIELDS = ["rpe", "notes"] as const;

export const sleepCreateSchema = z.object({
  requestId: z.string().min(1).max(100),
  start: iso,
  end: iso,
  tz: zone,
  quality: z.number().int().min(1).max(5).nullable().optional(),
  notes: notes.optional(),
}).refine((s) => Date.parse(s.end) > Date.parse(s.start)
  && Date.parse(s.end) - Date.parse(s.start) <= MAX_SLEEP_MINUTES * 60_000,
{ message: "end must be after start, within a day", path: ["end"] });
export type SleepCreate = z.infer<typeof sleepCreateSchema>;

export function workoutMinutes(w: Pick<Workout, "start" | "end">): number {
  return Math.max(0, Math.round((Date.parse(w.end) - Date.parse(w.start)) / 60_000));
}

export type WorkoutWeek = {
  sessions: number;
  minutes: number;
  /** Sum of sessions that carry an energy figure, or null when none do (unknown, never 0). */
  kcal: number | null;
  modalities: { modality: WorkoutModality; sessions: number; minutes: number }[];
};

/** True when the two windows share at least half of the shorter one: a hand copy of one session,
 *  not two sessions whose edges touch because a quick log always ends "now". */
function sameSession(a: Pick<Workout, "start" | "end">, b: Pick<Workout, "start" | "end">): boolean {
  const [aStart, aEnd, bStart, bEnd] = [a.start, a.end, b.start, b.end].map((iso) => Date.parse(iso));
  const shared = Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
  return shared > 0 && shared >= Math.min(aEnd - aStart, bEnd - bStart) / 2;
}

type Copyable = Pick<Workout, "modality" | "start" | "end" | "activeKcal" | "rpe">
  & { id?: string; source?: string; unlinkedWorkoutIds?: readonly string[] };

/**
 * Drops a hand-logged copy of a synced session of the same modality (JE-002), for the week summary and
 * for Liquid. The synced record's figures win; the copy's energy and effort are kept only where the
 * synced record has none. A copy that spans several synced sessions shares its energy over their length.
 * An explicit unlink chosen by the person (`unlinkedWorkoutIds`) is never overridden here.
 */
export function withoutManualCopies<T extends Copyable>(workouts: T[]): T[] {
  const copyOf = (manual: T, synced: T) => manual.source === "manual" && synced.source !== undefined
    && synced.source !== "manual"
    && !(synced.id !== undefined && manual.unlinkedWorkoutIds?.includes(synced.id))
    && manual.modality === synced.modality && sameSession(manual, synced);
  const length = (w: T) => Date.parse(w.end) - Date.parse(w.start);
  return workouts.filter((w) => !workouts.some((other) => copyOf(w, other))).map((w) => {
    const copies = workouts.filter((other) => copyOf(other, w));
    if (copies.length === 0) return w;
    const known = copies.find((c) => c.activeKcal !== null);
    const whole = workouts.reduce((sum, other) => sum + (known && copyOf(known, other) ? length(other) : 0), 0);
    return { ...w, rpe: w.rpe ?? copies.find((c) => c.rpe !== null)?.rpe ?? null,
      activeKcal: w.activeKcal ?? (known ? (known.activeKcal as number) * (length(w) / whole) : null) };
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
    sessions: unique.length,
    minutes: unique.reduce((a, w) => a + workoutMinutes(w), 0),
    kcal: knownKcal.length > 0 ? Math.round(knownKcal.reduce((a, v) => a + v, 0)) : null,
    modalities,
  };
}

export const MODALITY_LABELS: Record<WorkoutModality, string> = {
  strength: "Strength", endurance: "Cardio", hiit: "Intervals", recovery: "Mobility", other: "Other",
};

function freshRequestId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `workout-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** A quick log: a session of `minutes` that ended at `now`, carrying a fresh requestId per tap. */
export function presetWorkout(modality: WorkoutModality, minutes: number, now: Date, tz: string,
  extra: { activeKcal?: number | null; rpe?: number | null; requestId?: string } = {}): WorkoutCreate {
  return {
    requestId: extra.requestId ?? freshRequestId(),
    modality,
    start: new Date(now.getTime() - minutes * 60_000).toISOString(),
    end: now.toISOString(),
    tz,
    activeKcal: extra.activeKcal ?? null,
    rpe: extra.rpe ?? null,
  };
}

/**
 * The body for a quick log, given the one whose save last failed. A tap after "Couldn't save" may
 * follow a save whose answer was lost, so the same session is sent again under its own requestId and
 * times and the server replays it (JE-003). It is the same session while the choices match and fewer
 * than `minutes` have passed: a second session of that length could not have ended yet.
 */
export function quickLogBody(failed: WorkoutCreate | null, input: { modality: WorkoutModality;
  minutes: number; activeKcal: number | null; rpe: number | null }, now: Date, tz: string): WorkoutCreate {
  const fresh = presetWorkout(input.modality, input.minutes, now, tz, { activeKcal: input.activeKcal, rpe: input.rpe });
  if (failed === null) return fresh;
  const same = failed.modality === fresh.modality && failed.activeKcal === fresh.activeKcal
    && failed.rpe === fresh.rpe && workoutMinutes(failed) === input.minutes;
  const age = now.getTime() - Date.parse(failed.end);
  return same && age >= 0 && age < input.minutes * 60_000 ? failed : fresh;
}

function localWallParts(instant: Date, tz: string): {
  year: number; month: number; day: number; hour: number; minute: number;
} {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(instant).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute),
  };
}

/**
 * Anchors a "Last night" sleep entry to morning wake time: `now` when logged before 12:00 local,
 * else 07:00 local on `now`'s calendar date so an evening submission records last night rather
 * than a daytime nap.
 */
export function lastNightWake(now: Date, tz: string): Date {
  const p = localWallParts(now, tz);
  if (p.hour < 12) return now;
  const targetMs = Date.UTC(p.year, p.month - 1, p.day, 7, 0, 0);
  let guess = targetMs;
  for (let i = 0; i < 2; i += 1) {
    const seen = localWallParts(new Date(guess), tz);
    const seenMs = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, 0);
    guess += targetMs - seenMs;
  }
  return new Date(guess);
}

/** A hand-logged night of `hours` that ended at `wake`. */
export function sleepFromHours(hours: number, wake: Date, tz: string, quality: number | null,
  requestId: string): SleepCreate {
  return { requestId, start: new Date(wake.getTime() - Math.round(hours * 60) * 60_000).toISOString(),
    end: wake.toISOString(), tz, quality };
}
