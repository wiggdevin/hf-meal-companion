// Training session wire/stored schemas shared by state machine, server store, and client.
import { z } from "zod";
import { MAX_DISTANCE_M, MAX_LOAD, MAX_SESSION_KCAL } from "@/lib/training/shared";

export const MAX_SETS = 300;
export const MAX_HISTORY = 1000;
export const MAX_OPS_PER_REQUEST = 1000;
export const MAX_REQUEST_BYTES = 1024 * 1024;
export const SESSION_KINDS = ["lift", "run", "ride"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];
const SESSION_STATUSES = ["active", "paused", "finished", "discarded"] as const;

const [YEAR_1, YEAR_10000] = [Date.parse("0001-01-01T00:00:00Z"), Date.parse("+010000-01-01T00:00:00Z")];
const iso = z.iso.datetime({ offset: true }).max(40).refine((v) => Date.parse(v) >= YEAR_1 && Date.parse(v) < YEAR_10000, "a year from 1 to 9999");
const text = z.string().refine((v) => !/[\0\p{Cs}]/u.test(v), "a character that cannot be stored"); // Postgres rejects NUL & lone surrogates
const id = z.uuid().transform((v) => v.toLowerCase());
const rev = z.number().int().min(1);
const timeZone = z.string().min(1).max(64).refine((zone) => {
  try { return new Intl.DateTimeFormat("en", { timeZone: zone }).format(0) !== ""; } catch { return false; }
}, "expected an IANA time zone");

const exercise = text.trim().min(1).max(120);
const load = z.number().min(-MAX_LOAD).max(MAX_LOAD).nullable();
const unit = z.enum(["kg", "lb"]).nullable(); // unit change relabels only, never converts
const reps = z.number().int().min(0).max(1000).nullable();
const setRpe = z.number().min(1).max(10).multipleOf(0.5).nullable();
const side = z.enum(["left", "right"]).nullable();
const group = text.trim().min(1).max(40).nullable();
const suggestion = z.object({ load, unit, reps }).nullable();
const restSeconds = z.number().int().min(1).max(3600);
const setFields = z.object({ load, unit, reps, rpe: setRpe, side, group, suggestion, bodyweight: z.boolean() });
export const setSchema = setFields.extend({ id, exercise, done: z.boolean(), doneAt: iso.nullable(), addedAt: iso, removedAt: iso.nullable(), rev });
export type TrainingSet = z.infer<typeof setSchema>;

const details = z.object({
  title: text.trim().min(1).max(120).nullable(),
  notes: text.trim().max(500).nullable(),
  rpe: z.number().int().min(1).max(10).nullable(),
  activeKcal: z.number().min(0).max(MAX_SESSION_KCAL).nullable(),
  distanceM: z.number().min(0).max(MAX_DISTANCE_M).nullable(),
});
export type SessionDetails = z.infer<typeof details>;

const op = { opId: id, at: iso, device: text.min(1).max(100).optional() };
const named = (o: Record<string, unknown>) => Object.values(o).some((v) => v !== undefined);

export const trainingOpSchema = z.discriminatedUnion("type", [
  z.object({ ...op, type: z.literal("pause") }),
  z.object({ ...op, type: z.literal("resume") }),
  z.object({ ...op, type: z.literal("finish"), baseRev: rev.optional(), details: details.partial().optional(), endGiven: z.literal(true).optional() })
    .refine((o) => o.details === undefined || o.baseRev !== undefined, "details need a baseRev"),
  z.object({ ...op, type: z.literal("discard") }),
  z.object({ ...op, type: z.literal("set_add"), setId: id, exercise, fields: setFields.partial().optional() }),
  z.object({ ...op, type: z.literal("set_update"), setId: id, baseRev: rev, patch: setFields.partial().extend({ exercise: exercise.optional(), done: z.boolean().optional() }).refine(named, "patch names nothing") }),
  z.object({ ...op, type: z.literal("set_complete"), setId: id, baseRev: rev, actual: z.object({ load, unit, reps, rpe: setRpe }).partial().optional(), restSeconds: restSeconds.optional() }),
  z.object({ ...op, type: z.literal("set_remove"), setId: id, baseRev: rev }),
  z.object({ ...op, type: z.literal("rest_start"), seconds: restSeconds }),
  z.object({ ...op, type: z.literal("rest_clear") }),
  z.object({ ...op, type: z.literal("details"), baseRev: rev, patch: details.partial().extend({ startedAt: iso.optional(), endedAt: iso.optional() }).refine(named, "patch names nothing") }),
]);
export type TrainingOp = z.infer<typeof trainingOpSchema>;

export const trainingStartSchema = z.object({
  id, kind: z.enum(SESSION_KINDS), origin: z.enum(["web", "ios"]), tz: timeZone, startedAt: iso, title: details.shape.title.optional(),
});
export type TrainingStart = z.infer<typeof trainingStartSchema>;

const ops = z.array(trainingOpSchema).max(MAX_OPS_PER_REQUEST);
export const trainingCreateSchema = z.object({ start: trainingStartSchema, ops: ops.default([]) });
export const trainingOpsSchema = z.object({ ops: ops.min(1) });

const restSchema = z.object({ endsAt: iso, seconds: restSeconds, setId: id.nullable() });
export const pauseSchema = z.object({ startedAt: iso, endedAt: iso.nullable() });
const historySchema = z.object({ op: trainingOpSchema, receivedAt: iso, before: z.record(z.string(), z.unknown()).nullable(), refused: z.literal("stale").optional() });

export function setTimestampsWithinEnd(session: { endedAt: string | null; sets: Pick<TrainingSet, "addedAt" | "doneAt" | "removedAt">[] }): boolean {
  if (session.endedAt === null) return true;
  const endMs = Date.parse(session.endedAt);
  return session.sets.every((s) => Date.parse(s.addedAt) <= endMs && (s.doneAt === null || Date.parse(s.doneAt) <= endMs) && (s.removedAt === null || Date.parse(s.removedAt) <= endMs));
}

export function clampSetTimestamps<T extends { endedAt: string | null; sets: TrainingSet[] }>(session: T): T {
  if (session.endedAt === null) return session;
  const endedAt = session.endedAt;
  const endMs = Date.parse(endedAt);
  const cap = (t: string) => (Date.parse(t) > endMs ? endedAt : t);
  let changed = false;
  const sets = session.sets.map((set) => {
    const [addedAt, doneAt, removedAt] = [cap(set.addedAt), set.doneAt === null ? null : cap(set.doneAt), set.removedAt === null ? null : cap(set.removedAt)];
    if (addedAt === set.addedAt && doneAt === set.doneAt && removedAt === set.removedAt) return set;
    changed = true;
    return { ...set, addedAt, doneAt, removedAt };
  });
  return changed ? { ...session, sets } : session;
}

export const trainingSessionSchema = z.object({
  id, kind: z.enum(SESSION_KINDS), origin: z.enum(["web", "ios"]), tz: timeZone, status: z.enum(SESSION_STATUSES),
  startedAt: iso, endedAt: iso.nullable(), pauses: z.array(pauseSchema), details, detailsRev: rev,
  sets: z.array(setSchema), rest: restSchema.nullable(), history: z.array(historySchema), rev,
}).transform(clampSetTimestamps);
export type TrainingSession = z.infer<typeof trainingSessionSchema>;
/** The completed sets of one exercise, in the order they were done. */
export type LiftedExercise = { exercise: string; sets: Pick<TrainingSet, "load" | "unit" | "reps" | "rpe" | "side" | "bodyweight">[] };
/** Null: the account holds it in a form that cannot be read. Missing: the list was asked for without it, or the server is a version behind. */
export type SessionDetail = { minutes?: number | null; distanceM?: number | null; lifts?: LiftedExercise[] | null };
export type TrainingSummary = Pick<TrainingSession, "id" | "kind" | "startedAt" | "endedAt" | "tz"> & { title: string | null; rev?: number } & SessionDetail;
export type PriorPerformance = { sessionId: string; startedAt: string; sets: Pick<TrainingSet, "load" | "unit" | "reps" | "rpe" | "side" | "bodyweight">[] };
