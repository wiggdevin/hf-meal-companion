/** Account-scoped saved workout routines (`public.training_routines`, caller RLS + explicit user_id). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { failDb, logUnreadable, lowerUuidSchema, ok, safeText } from "@/lib/server/training-shared";
import { exerciseKey } from "@/lib/training/shared";

const TABLE = "training_routines", COLS = "id, rev, name, exercises", UNAVAILABLE = "Saved routines are not available yet.";
export const MAX_ROUTINE_REQUEST_BYTES = 16 * 1024, MAX_ROUTINE_NAME_LENGTH = 60, MAX_ROUTINE_EXERCISES = 12, MAX_EXERCISE_NAME_LENGTH = 120;
const uniqueExercises = (xs: readonly string[]) => new Set(xs.map(exerciseKey)).size === xs.length;
const trimmed = (max: number) => safeText().trim().min(1).max(max);
const storedStr = (max: number, msg: string) => safeText().min(1).max(max).refine((v) => v === v.trim(), msg);
export const trainingRoutineSaveSchema = z.object({
  id: lowerUuidSchema, baseRev: z.number().int().min(0).max(2_147_483_646), name: trimmed(MAX_ROUTINE_NAME_LENGTH),
  exercises: z.array(trimmed(MAX_EXERCISE_NAME_LENGTH)).min(1).max(MAX_ROUTINE_EXERCISES).refine(uniqueExercises, "duplicate exercises are not allowed"),
}).strict();
const storedRoutineSchema = z.object({
  id: lowerUuidSchema, rev: z.number().int().min(1), name: storedStr(MAX_ROUTINE_NAME_LENGTH, "untrimmed routine name"),
  exercises: z.array(storedStr(MAX_EXERCISE_NAME_LENGTH, "untrimmed exercise name")).min(1).max(MAX_ROUTINE_EXERCISES).refine(uniqueExercises, "duplicate stored exercises"),
});
export type TrainingRoutine = z.infer<typeof storedRoutineSchema>;
type RoutineRow = { id: string; rev: number; name: string; exercises: unknown };
const q = <T,>(res: { data: T; error: { code?: string; message?: string } | null }, what: string) => ok(res, what, UNAVAILABLE);
const stale = () => new HttpError(409, "stale", "This routine changed since it was loaded.");
const sameContent = (a: Pick<TrainingRoutine, "name" | "exercises">, b: Pick<TrainingRoutine, "name" | "exercises">) =>
  a.name === b.name && a.exercises.length === b.exercises.length && a.exercises.every((ex, i) => ex === b.exercises[i]);
function fromRow(row: RoutineRow): TrainingRoutine {
  const parsed = storedRoutineSchema.safeParse(row);
  if (parsed.success) return parsed.data;
  logUnreadable(TABLE, "id", row.id, parsed.error.issues);
  throw new HttpError(409, "routine_unreadable", "A saved routine could not be read.");
}
const allRows = (client: SupabaseClient, userId: string) => fetchAllRows<RoutineRow>(async (from, to) => ({
  data: q(await client.from(TABLE).select(COLS).eq("user_id", userId)
    .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to), "training_routines list") as unknown as RoutineRow[] | null,
  error: null,
}));
export const listTrainingRoutines = async (client: SupabaseClient, userId: string): Promise<TrainingRoutine[]> => (await allRows(client, userId)).map(fromRow);
/** For a reader that can say "one could not be read" and still use the others. */
export async function readableRoutines(client: SupabaseClient, userId: string): Promise<{ routines: TrainingRoutine[]; unreadable: number }> {
  const rows = await allRows(client, userId), routines = rows.flatMap((row) => { try { return [fromRow(row)]; } catch { return []; } });
  return { routines, unreadable: rows.length - routines.length };
}
/** Creates (`baseRev === 0`) or CAS-updates (`baseRev >= 1`), treating identical retries as idempotent. */
export async function saveTrainingRoutine(client: SupabaseClient, userId: string, input: z.infer<typeof trainingRoutineSaveSchema>, now: Date = new Date()): Promise<TrainingRoutine> {
  const parsed = trainingRoutineSaveSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "bad_request", "Routine does not match the expected shape.");
  const clean = parsed.data, nowIso = now.toISOString(), nextRev = clean.baseRev === 0 ? 1 : clean.baseRev + 1;
  const base = { name: clean.name, exercises: clean.exercises, rev: nextRev, updated_at: nowIso };
  if (clean.baseRev === 0) {
    const { data, error } = await client.from(TABLE).insert({ user_id: userId, id: clean.id, ...base, created_at: nowIso }).select(COLS).single();
    if (!error) return fromRow(data as unknown as RoutineRow);
    if (error.code !== "23505") failDb("training_routines insert", error, UNAVAILABLE);
  } else {
    const data = q(await client.from(TABLE).update(base).eq("user_id", userId).eq("id", clean.id).eq("rev", clean.baseRev).select(COLS).maybeSingle(), "training_routines update");
    if (data) return fromRow(data as unknown as RoutineRow);
  }
  const existingRow = q(await client.from(TABLE).select(COLS).eq("user_id", userId).eq("id", clean.id).maybeSingle(), "training_routines read");
  if (!existingRow) throw stale();
  const existing = fromRow(existingRow as unknown as RoutineRow);
  if (existing.rev === nextRev && sameContent(existing, clean)) return existing;
  throw stale();
}
