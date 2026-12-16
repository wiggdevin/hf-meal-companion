/**
 * Training sessions (JADOS 05a): the wire and stored shapes of one live or finished session, shared
 * by the state machine (lib/training/session.ts), the server store and the phone's local copy.
 * Pure: no I/O.
 *
 * Every number a person did not give stays null. A set's actual figures (`load`, `reps`, `rpe`) and
 * its `suggestion` are separate fields, and nothing copies one into the other.
 */
import { z } from "zod";
import { MAX_DISTANCE_M, MAX_LOAD, MAX_SESSION_KCAL } from "@/lib/training/shared";

export const MAX_SETS = 300;
/** Accepted operations one session keeps. Only the one that ends a live session still fits past it. */
export const MAX_HISTORY = 1000;
export const MAX_OPS_PER_REQUEST = 1000;
/** The body limit of the routes; the phone splits what it sends by it. */
export const MAX_REQUEST_BYTES = 1024 * 1024;

export const SESSION_KINDS = ["lift", "run", "ride"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];
export const SESSION_STATUSES = ["active", "paused", "finished", "discarded"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

const [YEAR_1, YEAR_10000] = [Date.parse("0001-01-01T00:00:00Z"), Date.parse("+010000-01-01T00:00:00Z")];
/**
 * The length is bounded too: the format allows any number of fraction digits. The instant is one that
 * both Postgres and a four-digit year can hold, in UTC: the format also allows the year 0000.
 */
const iso = z.iso.datetime({ offset: true }).max(40)
  .refine((v) => Date.parse(v) >= YEAR_1 && Date.parse(v) < YEAR_10000, "a year from 1 to 9999");
/** Postgres stores neither a NUL nor half of a surrogate pair, in text or in jsonb. */
const text = z.string().refine((v) => !/[\0\p{Cs}]/u.test(v), "a character that cannot be stored");
const id = z.uuid().transform((v) => v.toLowerCase());
const rev = z.number().int().min(1);
/** A zone this runtime can count in: the check of `ianaTimeZoneSchema` in lib/health/contract.ts. */
const timeZone = z.string().min(1).max(64).refine((zone) => {
  try { return new Intl.DateTimeFormat("en", { timeZone: zone }).format(0) !== ""; } catch { return false; }
}, "expected an IANA time zone");

const exercise = text.trim().min(1).max(120);
/** Added weight, in `unit`. On a bodyweight set null means bodyweight alone; negative is assistance. */
const load = z.number().min(-MAX_LOAD).max(MAX_LOAD).nullable();
/**
 * Changing only the unit of a set corrects its label and converts nothing: 100 kg becomes 100 lb. A
 * screen that offers it must word it that way.
 */
const unit = z.enum(["kg", "lb"]).nullable();
const reps = z.number().int().min(0).max(1000).nullable();
const setRpe = z.number().min(1).max(10).multipleOf(0.5).nullable();
const side = z.enum(["left", "right"]).nullable();
/** Sets that share a `group` label are one superset. */
const group = text.trim().min(1).max(40).nullable();
const suggestion = z.object({ load, unit, reps }).nullable();
const restSeconds = z.number().int().min(1).max(3600);

const setFields = z.object({ load, unit, reps, rpe: setRpe, side, group, suggestion,
  bodyweight: z.boolean() });

const setSchema = setFields.extend({
  id,
  exercise,
  done: z.boolean(),
  doneAt: iso.nullable(),
  addedAt: iso,
  removedAt: iso.nullable(),
  rev,
});
export type TrainingSet = z.infer<typeof setSchema>;

const details = z.object({
  title: text.trim().min(1).max(120).nullable(),
  notes: text.trim().max(500).nullable(),
  rpe: z.number().int().min(1).max(10).nullable(),
  /** Only a figure the person gave. Null is never filled with an estimate. */
  activeKcal: z.number().min(0).max(MAX_SESSION_KCAL).nullable(),
  distanceM: z.number().min(0).max(MAX_DISTANCE_M).nullable(),
});
export type SessionDetails = z.infer<typeof details>;

/** `opId` makes a retry harmless; `at` is when it happened on the device that did it. */
const op = { opId: id, at: iso, device: text.min(1).max(100).optional() };
const named = (o: Record<string, unknown>) => Object.values(o).some((v) => v !== undefined);

export const trainingOpSchema = z.discriminatedUnion("type", [
  z.object({ ...op, type: z.literal("pause") }),
  z.object({ ...op, type: z.literal("resume") }),
  /**
   * `baseRev` is the `detailsRev` the details were written on. From an older copy they are left out
   * and the history entry says so (`refused`); the session ends either way. `endGiven`: the person said when
   * it really ended, so `at` is that time and wins over every pause after it, on the phone and the server alike.
   */
  z.object({ ...op, type: z.literal("finish"), baseRev: rev.optional(), details: details.partial().optional(),
    endGiven: z.literal(true).optional() })
    .refine((o) => o.details === undefined || o.baseRev !== undefined, "details need a baseRev"),
  z.object({ ...op, type: z.literal("discard") }),
  z.object({ ...op, type: z.literal("set_add"), setId: id, exercise, fields: setFields.partial().optional() }),
  z.object({ ...op, type: z.literal("set_update"), setId: id, baseRev: rev,
    patch: setFields.partial().extend({ exercise: exercise.optional(), done: z.boolean().optional() })
      .refine(named, "patch names nothing") }),
  /** The one-tap completion. The figures are the person's own; `restSeconds` starts the rest timer. */
  z.object({ ...op, type: z.literal("set_complete"), setId: id, baseRev: rev,
    actual: z.object({ load, unit, reps, rpe: setRpe }).partial().optional(),
    restSeconds: restSeconds.optional() }),
  z.object({ ...op, type: z.literal("set_remove"), setId: id, baseRev: rev }),
  z.object({ ...op, type: z.literal("rest_start"), seconds: restSeconds }),
  z.object({ ...op, type: z.literal("rest_clear") }),
  /** Corrects the session itself, live or finished. `endedAt` only once it is finished. */
  z.object({ ...op, type: z.literal("details"), baseRev: rev,
    patch: details.partial().extend({ startedAt: iso.optional(), endedAt: iso.optional() })
      .refine(named, "patch names nothing") }),
]);
export type TrainingOp = z.infer<typeof trainingOpSchema>;

export const trainingStartSchema = z.object({
  id,
  kind: z.enum(SESSION_KINDS),
  /** The client that started it. */
  origin: z.enum(["web", "ios"]),
  tz: timeZone,
  startedAt: iso,
  title: details.shape.title.optional(),
});
export type TrainingStart = z.infer<typeof trainingStartSchema>;

const ops = z.array(trainingOpSchema).max(MAX_OPS_PER_REQUEST);
export const trainingCreateSchema = z.object({ start: trainingStartSchema, ops: ops.default([]) });
export const trainingOpsSchema = z.object({ ops: ops.min(1) });

/** `endsAt` is stored, never a ticking count: any device reads the time left from its own clock. */
const restSchema = z.object({ endsAt: iso, seconds: restSeconds, setId: id.nullable() });
const pauseSchema = z.object({ startedAt: iso, endedAt: iso.nullable() });
const historySchema = z.object({
  op: trainingOpSchema,
  receivedAt: iso,
  /** The values the operation replaced; null when it replaced nothing. */
  before: z.record(z.string(), z.unknown()).nullable(),
  /** Set on a `finish` whose details came from an older copy: they were left out. */
  refused: z.literal("stale").optional(),
});
export type HistoryEntry = z.infer<typeof historySchema>;

/** True when every set timestamp is at or before `endedAt` (or the session has not ended). */
export function setTimestampsWithinEnd(session: { endedAt: string | null; sets: Pick<TrainingSet, "addedAt" | "doneAt" | "removedAt">[] }): boolean {
  if (session.endedAt === null) return true;
  const endMs = Date.parse(session.endedAt);
  return session.sets.every(
    (s) =>
      Date.parse(s.addedAt) <= endMs
      && (s.doneAt === null || Date.parse(s.doneAt) <= endMs)
      && (s.removedAt === null || Date.parse(s.removedAt) <= endMs),
  );
}

/**
 * Clamps any set timestamp later than `endedAt` back to `endedAt`. Used on read deserialization so
 * pre-existing finished rows saved before set-timestamp clamping never fail with `unreadable_ended`
 * or `malformed`, while still guaranteeing no parsed finished session carries post-end set times.
 */
export function clampSetTimestamps<T extends { endedAt: string | null; sets: TrainingSet[] }>(session: T): T {
  if (session.endedAt === null) return session;
  const endedAt = session.endedAt;
  const endMs = Date.parse(endedAt);
  const cap = (t: string) => (Date.parse(t) > endMs ? endedAt : t);
  let changed = false;
  const sets = session.sets.map((set) => {
    const addedAt = cap(set.addedAt);
    const doneAt = set.doneAt === null ? null : cap(set.doneAt);
    const removedAt = set.removedAt === null ? null : cap(set.removedAt);
    if (addedAt === set.addedAt && doneAt === set.doneAt && removedAt === set.removedAt) return set;
    changed = true;
    return { ...set, addedAt, doneAt, removedAt };
  });
  return changed ? { ...session, sets } : session;
}

const trainingSessionBaseSchema = z.object({
  id,
  kind: z.enum(SESSION_KINDS),
  origin: z.enum(["web", "ios"]),
  tz: timeZone,
  status: z.enum(SESSION_STATUSES),
  startedAt: iso,
  endedAt: iso.nullable(),
  pauses: z.array(pauseSchema),
  details,
  /** Moves on when the details change, and when a finish carried some that were left out. */
  detailsRev: rev,
  sets: z.array(setSchema),
  rest: restSchema.nullable(),
  history: z.array(historySchema),
  rev,
});

export const trainingSessionSchema = trainingSessionBaseSchema.transform(clampSetTimestamps);
export type TrainingSession = z.infer<typeof trainingSessionSchema>;

export type TrainingSummary = Pick<TrainingSession, "id" | "kind" | "startedAt" | "endedAt" | "tz">
  & { title: string | null };

/** What a person did last time on one exercise. Never mixed with a suggestion. */
export type PriorPerformance = {
  sessionId: string;
  startedAt: string;
  sets: Pick<TrainingSet, "load" | "unit" | "reps" | "rpe" | "side" | "bodyweight">[];
};
