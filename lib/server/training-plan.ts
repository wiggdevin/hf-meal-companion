/** The program and week an account trains by (`public.training_plans`, caller RLS + explicit user_id), one row per account. */
import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { failDb, logUnreadable, ok, safeText } from "@/lib/server/training-shared";
import { parseProgramDoc } from "@/lib/training/active-program";
import { parseSchedule } from "@/lib/training/schedule";

const TABLE = "training_plans", COLS = "rev, program, week", UNAVAILABLE = "Your training plan can't be saved to your account yet.";
export const MAX_PLAN_REQUEST_BYTES = 40 * 1024;

/** The phone wrote this and only the phone reads it: what counts is that it can be read there again, and that Postgres can hold it. */
const clean = (v: unknown): boolean => typeof v === "string" ? safeText().safeParse(v).success
  : typeof v !== "object" || v === null || Object.entries(v).every(([key, value]) => clean(key) && clean(value));
const contentShape = {
  program: z.record(z.string(), z.unknown()).refine((v) => parseProgramDoc(JSON.stringify(v)) !== null, "unreadable program")
    .refine(clean, "unsupported character").nullable(),
  week: z.object({ start: z.string(), count: z.number(), name: safeText() }).strict()
    .refine((v) => parseSchedule(JSON.stringify(v)) !== null, "unreadable week").nullable(),
};
export const trainingPlanSaveSchema = z.object({ baseRev: z.number().int().min(0).max(2_147_483_646), ...contentShape }).strict();
const storedPlanSchema = z.object({ rev: z.number().int().min(1), ...contentShape });
export type StoredTrainingPlan = z.infer<typeof storedPlanSchema>;

function fromRow(row: unknown): StoredTrainingPlan {
  const parsed = storedPlanSchema.safeParse(row);
  if (parsed.success) return parsed.data;
  logUnreadable(TABLE, "id", null, parsed.error.issues);
  throw new HttpError(409, "plan_unreadable", "Your saved training plan could not be read.");
}

/** Null: this account never saved one. A plan that was removed is a row with neither a program nor a week. */
export async function readTrainingPlan(client: SupabaseClient, userId: string): Promise<StoredTrainingPlan | null> {
  const row = ok(await client.from(TABLE).select(COLS).eq("user_id", userId).maybeSingle(), "training_plans read", UNAVAILABLE);
  return row ? fromRow(row) : null;
}

/** Creates (`baseRev === 0`) or CAS-updates it. A repeat whose first answer was lost gets that answer; anything else on an old revision is stale. */
export async function saveTrainingPlan(client: SupabaseClient, userId: string, input: z.infer<typeof trainingPlanSaveSchema>, now: Date = new Date()): Promise<StoredTrainingPlan> {
  const { baseRev, program, week } = input, at = now.toISOString();
  const next = { program, week, rev: baseRev + 1, updated_at: at };
  if (baseRev === 0) {
    const { data, error } = await client.from(TABLE).insert({ user_id: userId, ...next, created_at: at }).select(COLS).single();
    if (!error) return fromRow(data);
    if (error.code !== "23505") failDb("training_plans insert", error, UNAVAILABLE);
  } else {
    const row = ok(await client.from(TABLE).update(next).eq("user_id", userId).eq("rev", baseRev).select(COLS).maybeSingle(), "training_plans update", UNAVAILABLE);
    if (row) return fromRow(row);
  }
  const held = await readTrainingPlan(client, userId);
  if (held?.rev === next.rev && isDeepStrictEqual([held.program, held.week], [program, week])) return held;
  throw new HttpError(409, "stale", "Your training plan changed since it was loaded.");
}
