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

/** The phone wrote this and only phones read it: what counts is that each of them can read it, and that Postgres can hold it. */
const clean = (v: unknown, deep = 0): boolean => typeof v === "string" ? safeText().safeParse(v).success : typeof v === "number" ? Math.abs(v) < 1e9
  : typeof v !== "object" || v === null || (deep < 12 && Object.entries(v).every(([key, value]) => clean(key) && clean(value, deep + 1)));
const contentShape = {
  program: z.record(z.string(), z.unknown()).refine((v) => clean(v), { error: "unsupported content", abort: true })
    .refine((v) => parseProgramDoc(JSON.stringify(v)) !== null, { error: "unreadable program", abort: true })
    // The readers on the phone take these as given.
    .refine((v) => z.looseObject({ schedule: z.looseObject({ start: z.iso.date() }), days: z.array(z.looseObject({ weekday: z.int().min(0).max(6), exercises: z.array(z.string()) })) })
      .safeParse(v).success, "unreadable days").nullable(),
  // Moves that can't be read come back as none.
  week: z.object({ start: z.string(), count: z.number(), name: safeText(), moves: z.array(z.object({ from: z.string(), to: z.string() }).strict()).optional() }).strict()
    .refine((v) => { const read = parseSchedule(JSON.stringify(v)); return read !== null && (read.moves ?? []).length === (v.moves ?? []).length; }, "unreadable week").nullable(),
};
export const trainingPlanSaveSchema = z.object({ baseRev: z.number().int().min(0).max(2_147_483_646), ...contentShape }).strict();
const storedPlanSchema = z.object({ rev: z.number().int().min(1), ...contentShape });
/** `unreadable`: something is there that this release can't read. A phone that knows that revision can save over it. */
export type StoredTrainingPlan = z.infer<typeof storedPlanSchema> & { unreadable?: true };

function fromRow(row: unknown): StoredTrainingPlan {
  const parsed = storedPlanSchema.safeParse(row);
  if (parsed.success) return parsed.data;
  logUnreadable(TABLE, "id", null, parsed.error.issues);
  return { rev: storedPlanSchema.shape.rev.parse((row as { rev?: unknown }).rev), program: null, week: null, unreadable: true };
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
  if (held?.rev === next.rev && !held.unreadable && isDeepStrictEqual([held.program, held.week], [program, week])) return held;
  throw new HttpError(409, "stale", "Your training plan changed since it was loaded.");
}
