import type { SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, userClient, type TestUser } from "../helpers/supabase";
import { seedPilotCatalog } from "@/lib/server/recipe-catalog-seed";
import { acceptPreview, previewRecipe } from "@/lib/server/recipe-plan";

const local = (raw?: string) => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(raw ?? "").hostname); } catch { return false; }
};
export const LOCAL_HTTP = HAS_BRANCH && local(process.env.SUPABASE_TEST_URL);
export const LOCAL_DB = HAS_DB && local(process.env.SUPABASE_TEST_DB_URL);
export const CONSUMED = { baseMealId: "recipe:revision-1", title: "Stew", components: [{
  name: "Stew", qty: 0.25, unit: "whole", role: "free", macros: { kcal: 83.2, protein: 5.5, carbs: 9, fat: 2 } }] };
export async function mkUser(admin: SupabaseClient, prefix: string): Promise<TestUser> {
  const [email, password] = [`${prefix}-${crypto.randomUUID()}@meal-companion.test`, `Local-${crypto.randomUUID()}-1`];
  const r = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (r.error || !r.data.user) throw r.error ?? new Error("Test user failed");
  return { id: r.data.user.id, email, password };
}
export async function setupStack(prefix: string, effectiveFrom: string, second = false) {
  const admin = adminClient();
  const [a, b] = [await mkUser(admin, prefix), second ? await mkUser(admin, prefix) : null];
  const [aClient, other] = [await userClient(a), await userClient(b ?? a)];
  const m = { kcal: 2000, protein: 120, fat: 70, carbs: 200 };
  const tp = await admin.from("target_profiles").insert({ user_id: a.id, effective_from: effectiveFrom, rev: 1,
    kcal_train: 2000, kcal_rest: 2000, authored_by: "user", mode: "grams", protein_g: 120, fat_g: 70, carb_g: 200,
    protein_g_min: 120, training_macros: m, rest_macros: m }).select("id").single();
  expect(tp.error).toBeNull();
  await seedPilotCatalog(admin);
  return { admin, a, b, aClient, other, targetId: tp.data!.id as string };
}
export async function teardownStack(s: { admin?: SupabaseClient; a?: TestUser; b?: TestUser | null; targetId?: string }) {
  if (!s.admin || !s.a) return;
  await s.admin.from("recipe_plan_selections").delete().eq("user_id", s.a.id);
  if (s.targetId) await s.admin.from("target_profiles").delete().eq("id", s.targetId);
  expect((await s.admin.auth.admin.deleteUser(s.a.id)).error).toBeNull();
  if (s.b?.id) expect((await s.admin.auth.admin.deleteUser(s.b.id)).error).toBeNull();
}
export async function acceptStew(admin: SupabaseClient, client: SupabaseClient, userId: string, date: string) {
  const root = await admin.from("recipe_catalog").select("id").eq("slug", "beef-tomato-vegetable-stew").single();
  expect(root.error).toBeNull();
  const prev = await previewRecipe(client, userId, root.data!.id, { date, slotId: "meal-3", servingFraction: 0.5 });
  return (await acceptPreview(client, userId, prev.previewId, crypto.randomUUID(), true)).selections[0];
}
export const logRpc = (c: SupabaseClient, d: string, s: { id: string; planRevision: number }, reqId = crypto.randomUUID()) =>
  c.rpc("recipe_log_consumed", { p_request_id: reqId, p_local_date: d, p_slot_id: "meal-3",
    p_selection_id: s.id, p_plan_revision: s.planRevision, p_actual_servings: 0.5 });
export const dayOp = (d: string, baseRev: number | null, payload: Record<string, unknown>, kind = "update") =>
  ({ op_id: crypto.randomUUID(), entity: "plan_days", entity_id: d, kind, base_rev: baseRev, payload,
    client_ts: new Date().toISOString() });
