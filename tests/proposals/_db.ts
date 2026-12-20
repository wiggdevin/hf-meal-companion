import type { SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";
import { decideProposal } from "@/lib/server/proposals";

export const PROPOSED = { kcalTrain: 2250, kcalRest: 1800, proteinG: 135, fatG: 85, carbG: 236,
  deltaKcalTrain: 50, deltaKcalRest: 50, raisedToFloor: false };
export const approve = (client: SupabaseClient, userId: string, id: string) =>
  decideProposal(client, userId, id, { decision: "approve", expectedStatus: "pending" });
export const insertProposal = async (admin: SupabaseClient, userId: string, proposed: object,
  baseId: string | null, weekStart: string, extra: Record<string, unknown> = {}): Promise<string> => {
  const { data, error } = await admin.from("target_proposals").insert({
    user_id: userId, week_start: weekStart, status: "pending", proposed, base_target_profile_id: baseId, ...extra,
  }).select("id").single();
  expect(error).toBeNull();
  return (data as { id: string }).id;
};
export const statusOf = async (admin: SupabaseClient, id: string): Promise<string> =>
  ((await admin.from("target_proposals").select("status").eq("id", id).single()).data as { status: string }).status;
export const proposalOn = (base: Record<string, unknown> & { kcal_train: number; kcal_rest: number }, delta: number) => {
  const [proteinG, fatG, kcalTrain] = [Number(base.protein_g), Number(base.fat_g), base.kcal_train + delta];
  return { kcalTrain, kcalRest: base.kcal_rest + delta, proteinG, fatG,
    carbG: Math.round((kcalTrain - 4 * proteinG - 9 * fatG) / 4),
    deltaKcalTrain: delta, deltaKcalRest: delta, raisedToFloor: false };
};
