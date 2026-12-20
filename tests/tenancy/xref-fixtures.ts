import { adminClient, type TestUser } from "../helpers/supabase";
import { seedUserFood } from "../log/fixtures";

export type Owned = {
  userFood: string; foodRef: string; entry: string; recipe: string; revision: string;
  group: string; meal: string; thread: string; aiCall: string; source: string; event: string; estimate: string;
};
export const admin = () => adminClient();
export const hex = () => `\\x${Buffer.from(crypto.randomUUID()).toString("hex")}`;
export async function must<T>(p: PromiseLike<{ data: T; error: unknown }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${JSON.stringify(error)}`);
  return data;
}
export async function one<T>(p: PromiseLike<{ data: T; error: unknown }>, what: string): Promise<NonNullable<T>> {
  const data = await must(p, what);
  if (data === null || data === undefined) throw new Error(`${what}: no row`);
  return data;
}
const insId = async (table: string, row: Record<string, unknown>, what: string): Promise<string> =>
  (await one(admin().from(table).insert(row).select("id").single(), what)).id as string;
let day = 0;
export const nextDate = () => new Date(Date.UTC(2025, 0, (day += 1))).toISOString().slice(0, 10);
export async function seedSource(userId: string): Promise<{ source: string; event: string }> {
  const source = await insId("health_sources", { user_id: userId, kind: "health_auto_export" }, "source");
  const event = await insId("ingest_events", { user_id: userId, status: "applied", source_id: source, payload_hash: hex() }, "event");
  return { source, event };
}
export async function seedOwned(u: TestUser, tag: string): Promise<Owned> {
  const food = await seedUserFood(admin(), u.id, { name: `xref ${tag}`, per100g: { energy_kcal: 100 } });
  const { user_food_id } = await one(admin().from("food_refs").select("user_food_id").eq("id", food.foodRefId).single(), "user food");
  const entry = crypto.randomUUID();
  await must(admin().from("log_entries").insert({ id: entry, user_id: u.id, eaten_at: new Date().toISOString(),
    tz: "UTC", local_date: "2026-11-03", slot: "meal1", method: "search" }), "entry");
  const recipe = await insId("recipes", { user_id: u.id, name: `r ${tag}`, servings: 1 }, "recipe");
  const [revision, group, meal, thread, aiCall, { source, event }, estimate] = await Promise.all([
    insId("recipe_revisions", { recipe_id: recipe, rev: 1 }, "revision"),
    insId("duplicate_groups", { user_id: u.id, fingerprint: hex(), local_date: "2026-11-03", slot: "meal1" }, "group"),
    insId("favorites_meals", { user_id: u.id, name: `m ${tag}` }, "meal"), insId("coach_threads", { user_id: u.id }, "thread"),
    insId("ai_calls", { user_id: u.id, purpose: "coach", provider: "test", model_id: "test", sdk_version: "test" }, "ai call"),
    seedSource(u.id),
    insId("expenditure_estimates", { user_id: u.id, local_date: nextDate(), engine_version: "test", status: "held" }, "estimate"), ]);
  return { userFood: user_food_id as string, foodRef: food.foodRefId, entry, recipe, revision,
    group, meal, thread, aiCall, source, event, estimate };
}
