import { expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { seedFloorProfile } from "@/tests/helpers/floor-profile";

export type DbDay = { kcal: number; protein: number; carbs: number; fat: number };
export const dbDay = (protein: number, carbs: number, fat: number): DbDay =>
  ({ kcal: 4 * protein + 4 * carbs + 9 * fat, protein, carbs, fat });
export const both = (p: number, c: number, f: number) => { const d = dbDay(p, c, f); return { training: d, rest: d }; };
export const AT_MINIMUM = both(145, 100, 50);
export const dbRow = (over: Record<string, unknown> = {}, days: { training: DbDay; rest: DbDay } = AT_MINIMUM) => ({
  effective_from: "2026-10-03", target_source: "derived", formula_name: "profile-energy-v1",
  training_macros: days.training, rest_macros: days.rest, pin_training_kcal: null, pin_rest_kcal: null, pin_protein_g: null,
  input_weight_kg: 72.575, input_weight_source: "onboarding", input_training_weekdays: [1, 3, 4, 5],
  input_activity_level: "moderate", input_goal: "recomp", goal_rate_bp_week: 0, ...over,
});
export const dbRows = async (client: SupabaseClient, userId: string) =>
  (await client.from("target_profiles").select("*").eq("user_id", userId).order("rev")).data ?? [];
export const seedDbProfile = (admin: SupabaseClient, userId: string, over: Record<string, unknown> = {}) =>
  seedFloorProfile(admin, userId, { first_opened_at: "2026-09-20T17:00:00Z", onboarded_at: "2026-09-22T11:12:00Z", ...over });
export const errorDetails = (error: { details?: string } | null): unknown => JSON.parse(error?.details ?? "{}");
export const checkFloor = (out: { error: { code?: string; details?: string } | null }, expected: object) => {
  expect(out.error?.code).toBe("SF001");
  expect(errorDetails(out.error)).toEqual(expected);
};
