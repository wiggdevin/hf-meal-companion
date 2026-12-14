/**
 * Saved workout routines for the local development prototype.
 *
 * Stored in `prototype_routines` (local-only SQL: `scripts/readiness/craft-routines.sql`). Every
 * read and write runs through the caller's RLS client with an explicit `user_id` filter — never
 * the admin client.
 *
 * Concurrency and retries:
 * - `baseRev === 0` inserts at `rev = 1`. An identical retry while still at `rev = 1` returns that
 *   row without bumping `rev`; any other existing row with the same id throws 409 `stale`.
 * - `baseRev >= 1` runs a conditional update on `(user_id, id, rev = baseRev)` advancing to
 *   `baseRev + 1`. An identical retry that sees `rev = baseRev + 1` with the same name and
 *   exercises returns that row unchanged; any other mismatch (or missing row) throws 409 `stale`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { exerciseKey } from "@/lib/training/shared";

const TABLE = "prototype_routines";
const COLUMNS = "id, rev, name, exercises";

export const MAX_ROUTINE_REQUEST_BYTES = 16 * 1024;
export const MAX_ROUTINE_NAME_LENGTH = 60;
export const MIN_ROUTINE_EXERCISES = 1;
export const MAX_ROUTINE_EXERCISES = 12;
export const MAX_EXERCISE_NAME_LENGTH = 120;
const MAX_BASE_REV = 2_147_483_646;

/** Postgres rejects NUL bytes and unpaired UTF-16 surrogates in text columns. */
const safeText = z.string().refine((v) => !/[\0\p{Cs}]/u.test(v), "unsupported character");

const routineIdSchema = z.uuid().transform((v) => v.toLowerCase());
const routineNameSchema = safeText.trim().min(1).max(MAX_ROUTINE_NAME_LENGTH);
const exerciseNameSchema = safeText.trim().min(1).max(MAX_EXERCISE_NAME_LENGTH);

function hasUniqueExercises(exercises: readonly string[]): boolean {
  const seen = new Set<string>();
  for (const exercise of exercises) {
    const key = exerciseKey(exercise);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

const exercisesSchema = z
  .array(exerciseNameSchema)
  .min(MIN_ROUTINE_EXERCISES)
  .max(MAX_ROUTINE_EXERCISES)
  .refine(hasUniqueExercises, "duplicate exercises are not allowed");

export const prototypeRoutineSaveSchema = z
  .object({
    id: routineIdSchema,
    baseRev: z.number().int().min(0).max(MAX_BASE_REV),
    name: routineNameSchema,
    exercises: exercisesSchema,
  })
  .strict();

export type PrototypeRoutineSaveInput = z.infer<typeof prototypeRoutineSaveSchema>;

const storedNameSchema = safeText
  .min(1)
  .max(MAX_ROUTINE_NAME_LENGTH)
  .refine((v) => v === v.trim(), "untrimmed routine name");

const storedExerciseSchema = safeText
  .min(1)
  .max(MAX_EXERCISE_NAME_LENGTH)
  .refine((v) => v === v.trim(), "untrimmed exercise name");

const storedRoutineSchema = z.object({
  id: routineIdSchema,
  rev: z.number().int().min(1),
  name: storedNameSchema,
  exercises: z
    .array(storedExerciseSchema)
    .min(MIN_ROUTINE_EXERCISES)
    .max(MAX_ROUTINE_EXERCISES)
    .refine(hasUniqueExercises, "duplicate stored exercises"),
});

export type PrototypeRoutine = z.infer<typeof storedRoutineSchema>;

type RoutineRow = {
  id: string;
  rev: number;
  name: string;
  exercises: unknown;
};

/** 503 until the local SQL is applied to this database; any other DB error becomes an internal 500. */
function failed(what: string, error: { message: string; code?: string }): never {
  if (["42P01", "PGRST205"].includes(error.code ?? "")) {
    throw new HttpError(503, "unavailable", "Saved routines are not available yet.");
  }
  throw new Error(`${what}: ${error.message}`);
}

const stale = () => new HttpError(409, "stale", "This routine changed since it was loaded.");

function fromRow(row: RoutineRow): PrototypeRoutine {
  const parsed = storedRoutineSchema.safeParse(row);
  if (parsed.success) return parsed.data;
  console.error(
    "prototype_routines row unreadable:",
    JSON.stringify({
      id: typeof row.id === "string" ? row.id : null,
      at: parsed.error.issues.slice(0, 5).map((issue) => issue.path.join(".")),
    }),
  );
  throw new HttpError(409, "routine_unreadable", "A saved routine could not be read.");
}

function sameContent(
  a: Pick<PrototypeRoutine, "name" | "exercises">,
  b: Pick<PrototypeRoutine, "name" | "exercises">,
): boolean {
  return (
    a.name === b.name
    && a.exercises.length === b.exercises.length
    && a.exercises.every((exercise, index) => exercise === b.exercises[index])
  );
}

async function readRoutineRow(
  client: SupabaseClient,
  userId: string,
  id: string,
): Promise<RoutineRow | null> {
  const { data, error } = await client
    .from(TABLE)
    .select(COLUMNS)
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) failed("prototype_routines read", error);
  return data as unknown as RoutineRow | null;
}

/** Lists every saved routine of `userId` in deterministic creation order (paged past 1,000 rows). */
export async function listPrototypeRoutines(
  client: SupabaseClient,
  userId: string,
): Promise<PrototypeRoutine[]> {
  const rows = await fetchAllRows<RoutineRow>(async (from, to) => {
    const { data, error } = await client
      .from(TABLE)
      .select(COLUMNS)
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) failed("prototype_routines list", error);
    return { data: data as unknown as RoutineRow[] | null, error: null };
  });
  return rows.map(fromRow);
}

/** Creates (`baseRev === 0`) or CAS-edits (`baseRev >= 1`) one account-scoped routine. */
export async function savePrototypeRoutine(
  client: SupabaseClient,
  userId: string,
  input: PrototypeRoutineSaveInput,
  now: Date = new Date(),
): Promise<PrototypeRoutine> {
  const parsed = prototypeRoutineSaveSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError(400, "bad_request", "Routine does not match the expected shape.");
  }
  const clean = parsed.data;
  const nowIso = now.toISOString();

  if (clean.baseRev === 0) {
    const { data, error } = await client
      .from(TABLE)
      .insert({
        user_id: userId,
        id: clean.id,
        name: clean.name,
        exercises: clean.exercises,
        rev: 1,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select(COLUMNS)
      .single();

    if (!error) return fromRow(data as unknown as RoutineRow);
    if (error.code !== "23505") failed("prototype_routines insert", error);

    const existingRow = await readRoutineRow(client, userId, clean.id);
    if (!existingRow) throw stale();
    const existing = fromRow(existingRow);
    if (existing.rev === 1 && sameContent(existing, clean)) return existing;
    throw stale();
  }

  const nextRev = clean.baseRev + 1;
  const { data, error } = await client
    .from(TABLE)
    .update({
      name: clean.name,
      exercises: clean.exercises,
      rev: nextRev,
      updated_at: nowIso,
    })
    .eq("user_id", userId)
    .eq("id", clean.id)
    .eq("rev", clean.baseRev)
    .select(COLUMNS)
    .maybeSingle();

  if (error) failed("prototype_routines update", error);
  if (data) return fromRow(data as unknown as RoutineRow);

  const existingRow = await readRoutineRow(client, userId, clean.id);
  if (!existingRow) throw stale();
  const existing = fromRow(existingRow);
  if (existing.rev === nextRev && sameContent(existing, clean)) return existing;
  throw stale();
}
