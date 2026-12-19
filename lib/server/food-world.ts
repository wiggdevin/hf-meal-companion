/** Sole server writer of user_settings.food_world and condition confirmations. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { effectiveFoodWorld, openWorldHeld, openWorldListed, openWorldOpenableFor, openWorldReleased, type OpenWorldEnv } from "@/lib/foods/world/access";
import { planConfirmations, unconfirmedConditions } from "@/lib/foods/world/condition-gate";
import type { ConditionPacksEnv } from "@/lib/policy/profiles/condition-packs";
import { HttpError } from "@/lib/server/auth";
import { ONBOARDING_CUTOVER, openedAfterCutover } from "@/lib/profile/onboarding-cutover";
import { normalizeAllergens, putProfile } from "@/lib/server/constraints";

export const foodWorldRequest = z.object({
  world: z.enum(["open", "closed"]),
  confirmations: z.array(z.object({ condition: z.string().trim().min(1).max(200), choice: z.enum(["pack", "no_limit"]) })).max(20).optional(),
  intent: z.literal("onboarding_default").optional(),
}).strict();
export type FoodWorldRequest = z.infer<typeof foodWorldRequest>;
export type FoodWorldResult =
  | { status: 200; body: { world: "open" | "closed" } }
  | { status: 409; body: { error: "condition_review"; conditions: string[]; reason?: string } }
  | { status: 423; body: { error: "held" | "open_world_not_released" } };
export type FoodWorldState = { world: "open" | "closed"; openDefaultPending: boolean; starterSeed: boolean };
type Env = OpenWorldEnv & ConditionPacksEnv;
const failed = (cause: unknown): never => {
  throw new HttpError(503, "food_world_unavailable", "Your food settings could not be saved right now.", { cause });
};
async function readGate(admin: SupabaseClient, userId: string) {
  const [profile, confirmed] = await Promise.all([
    admin.from("constraint_profiles").select("rev,conditions,avoid_allergens,condition_review_required").eq("user_id", userId).maybeSingle(),
    admin.from("food_world_condition_confirmations").select("condition_key").eq("user_id", userId),
  ]);
  if (profile.error || confirmed.error) failed(profile.error ?? confirmed.error);
  const row = profile.data as { rev: number; conditions: string[] | null; avoid_allergens: string[] | null; condition_review_required: boolean } | null;
  return {
    rev: row?.rev ?? 0, conditions: row?.conditions ?? [], allergens: row?.avoid_allergens ?? [],
    review: row?.condition_review_required === true,
    confirmed: new Set(((confirmed.data ?? []) as { condition_key: string }[]).map((r) => r.condition_key)),
  };
}
async function applyConfirmations(
  admin: SupabaseClient, userId: string, gate: Awaited<ReturnType<typeof readGate>>,
  plan: { confirmations: { key: string; choice: string }[]; allergens: string[] },
) {
  const added = plan.allergens.filter((k) => !normalizeAllergens(gate.allergens).includes(k));
  if (added.length) {
    const saved = await putProfile(admin, userId, { baseRev: gate.rev, avoidAllergens: [...gate.allergens, ...added] });
    if (saved.status === "conflict") throw new HttpError(409, "conflict", "Your food rules just changed. Try again.");
  }
  if (plan.confirmations.length) {
    const { error } = await admin.from("food_world_condition_confirmations").upsert(
      plan.confirmations.map((e) => ({ user_id: userId, condition_key: e.key, choice: e.choice, confirmed_at: new Date().toISOString() })),
      { onConflict: "user_id,condition_key" },
    );
    if (error) failed(error);
    for (const e of plan.confirmations) gate.confirmed.add(e.key);
  }
}
export async function setFoodWorld(admin: SupabaseClient, userId: string, req: FoodWorldRequest, env: Env = process.env as Env): Promise<FoodWorldResult> {
  if (req.world === "open" && openWorldHeld(userId, env)) return { status: 423, body: { error: "held" } };
  if (req.world === "open" && (!openWorldReleased(env) || !openWorldListed(userId, env))) return { status: 423, body: { error: "open_world_not_released" } };
  const gate = await readGate(admin, userId);
  const plan = planConfirmations(gate.conditions, req.confirmations ?? [], env);
  if (!plan.ok) return { status: 409, body: { error: "condition_review", conditions: plan.conditions, reason: plan.reason } };
  await applyConfirmations(admin, userId, gate, plan);
  const open = unconfirmedConditions(gate.conditions, gate.confirmed);
  if (gate.review && open.length === 0) {
    const { error } = await admin.from("constraint_profiles").update({ condition_review_required: false }).eq("user_id", userId);
    if (error) failed(error);
  }
  if (req.world === "open" && open.length > 0) return { status: 409, body: { error: "condition_review", conditions: open } };
  // Conditional UPDATE prevents a retried onboarding default from overwriting explicit choices or grandfathered accounts.
  const isDefault = req.intent === "onboarding_default";
  let write = admin.from("user_settings").update({ food_world: req.world, food_world_set_at: new Date().toISOString() }).eq("user_id", userId);
  if (isDefault) write = write.is("food_world_set_at", null).gt("first_opened_at", ONBOARDING_CUTOVER);
  const { data, error } = await write.select("food_world").maybeSingle();
  if (error && /condition_review/.test(error.message ?? "")) {
    const fresh = await readGate(admin, userId);
    return { status: 409, body: { error: "condition_review", conditions: unconfirmedConditions(fresh.conditions, fresh.confirmed) } };
  }
  if (error) failed(error);
  if (!data && isDefault) {
    const cur = await admin.from("user_settings").select("food_world,food_world_set_at,first_opened_at").eq("user_id", userId).maybeSingle();
    if (cur.error) failed(cur.error);
    const row = cur.data as { food_world?: string; food_world_set_at?: string | null; first_opened_at?: string | null } | null;
    if (!row) throw new HttpError(409, "profile_required", "Finish your profile first.");
    if (openedAfterCutover(row.first_opened_at) && !row.food_world_set_at) failed(new Error("food_world default raced a new settings row"));
    return { status: 200, body: { world: effectiveFoodWorld(row.food_world, userId, env) } };
  }
  if (!data) throw new HttpError(409, "profile_required", "Finish your profile first.");
  return { status: 200, body: { world: req.world } };
}
export async function readFoodWorld(admin: SupabaseClient, userId: string, env: Env = process.env as Env): Promise<"open" | "closed"> {
  const { data, error } = await admin.from("user_settings").select("food_world").eq("user_id", userId).maybeSingle();
  if (error) failed(error);
  return effectiveFoodWorld((data as { food_world?: string } | null)?.food_world, userId, env);
}
export async function readFoodWorldState(admin: SupabaseClient, userId: string, env: Env = process.env as Env): Promise<FoodWorldState> {
  const { data, error } = await admin.from("user_settings")
    .select("food_world,food_world_set_at,food_world_default_due_at,onboarded_at,first_opened_at").eq("user_id", userId).maybeSingle();
  if (error) failed(error);
  const row = data as { food_world?: string; food_world_set_at?: string | null; food_world_default_due_at?: string | null;
    onboarded_at?: string | null; first_opened_at?: string | null } | null;
  const world = effectiveFoodWorld(row?.food_world, userId, env);
  if (!row || row.food_world === "open") return { world, openDefaultPending: false, starterSeed: false };
  let openDefaultPending = false;
  if (row.food_world_default_due_at && !row.food_world_set_at && openedAfterCutover(row.first_opened_at) && openWorldOpenableFor(userId, env)) {
    const gate = await readGate(admin, userId);
    openDefaultPending = unconfirmedConditions(gate.conditions, gate.confirmed).length === 0;
  }
  return { world, openDefaultPending, starterSeed: Boolean(row.onboarded_at) && !openDefaultPending };
}
export const invitationEligible = async (admin: SupabaseClient, userId: string, env: Env = process.env as Env) =>
  openWorldOpenableFor(userId, env) && (await readFoodWorld(admin, userId, env)) === "closed";
