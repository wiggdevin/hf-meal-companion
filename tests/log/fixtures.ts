/** Shared catalog/user fixture helpers for branch suites (nutrient codes match lib/nutrients/codes.ts). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createChunks, stringToBase64URL } from "@supabase/ssr";

export type Fixture = {
  versionId: number; foodId: number; revisionId: number; foodRefId: string;
  per100g: Record<string, number | null>; description: string; versionLabel: string; source: string;
};
const NUTRIENTS = (
  [["energy_kcal", "Energy", "kcal"], ["protein", "Protein", "g"], ["carbohydrate", "Carbohydrate", "g"],
    ["fat_total", "Total fat", "g"], ["fiber_total", "Fiber", "g"], ["sugars_total", "Sugars", "g"],
    ["iron", "Iron", "mg"], ["calcium", "Calcium", "mg"], ["potassium", "Potassium", "mg"],
    ["sodium", "Sodium", "mg"], ["vitamin_d", "Vitamin D", "µg"]] as const
).map(([code, name, unit]) => ({ code, name, unit, derivation: "measured" }));
const must = <T>(r: { data: T; error: unknown }): NonNullable<T> => {
  if (r.error || r.data == null) throw r.error ?? new Error("missing row");
  return r.data;
};
const ok = (r: { error: unknown }): void => { if (r.error) throw r.error; };

export async function seedNutrients(admin: SupabaseClient): Promise<void> {
  ok(await admin.from("catalog_nutrients").upsert(NUTRIENTS, { onConflict: "code" }));
}

export async function seedCatalogFood(admin: SupabaseClient, userId: string, args: {
  sourceId: string; description: string; brand?: string | null; source?: string;
  versionLabel?: string; per100g: Record<string, number | null>;
  portions?: { description: string; gram_weight: number; is_default: boolean; seq: number }[];
  allergenTags?: string[];
}): Promise<Fixture> {
  await seedNutrients(admin);
  // Default fdc_branded avoids colliding with real active sources on reused p1-catalog branches.
  const source = args.source ?? "fdc_branded", versionLabel = args.versionLabel ?? "test-1", brand = args.brand ?? null;
  const v = must(await admin.from("catalog_versions").upsert(
    { source, version_label: versionLabel, is_active: true }, { onConflict: "source,version_label" }).select("id").single());
  const f = must(await admin.from("catalog_foods").upsert(
    { source, source_id: args.sourceId }, { onConflict: "source,source_id" }).select("id").single());
  const doc = must(await admin.rpc("catalog_search_doc", { p_description: args.description, p_brand: brand, p_category: null }));
  const rev = must(await admin.from("catalog_food_revisions").upsert({
    description: args.description, brand, catalog_food_id: f.id, catalog_version_id: v.id, quality_class: "analytical",
    search_doc: doc, content_hash: `h-${args.sourceId}`, is_active: true,
  }, { onConflict: "catalog_food_id,catalog_version_id" }).select("id").single());
  const rows = Object.entries(args.per100g).map(([nutrient_code, amount_per_100g]) => (
    { food_revision_id: rev.id, nutrient_code, amount_per_100g }));
  ok(await admin.from("catalog_food_nutrients").upsert(rows, { onConflict: "food_revision_id,nutrient_code" }));
  if (args.portions?.length) {
    ok(await admin.from("catalog_portions").insert(args.portions.map((x) => ({ ...x, food_revision_id: rev.id }))));
  }
  if (args.allergenTags?.length) {
    ok(await admin.from("catalog_ingredients").upsert(
      { food_revision_id: rev.id, seq: 0, name: args.description, allergen_tags: args.allergenTags },
      { onConflict: "food_revision_id,seq" }));
  }
  const ref = must(await admin.rpc("get_or_create_food_ref",
    { p_user_id: userId, p_kind: "catalog", p_catalog_food_id: f.id, p_user_food_id: null }));
  return { versionId: v.id, foodId: f.id, revisionId: rev.id, foodRefId: ref as string,
    per100g: args.per100g, description: args.description, versionLabel, source };
}

export async function dropCatalogFoods(admin: SupabaseClient, sourceIdPrefix: string, source = "fdc_branded"): Promise<void> {
  const foods = must(await admin.from("catalog_foods").select("id").eq("source", source).like("source_id", `${sourceIdPrefix}%`));
  const foodIds = (foods ?? []).map((f) => (f as { id: number }).id);
  if (!foodIds.length) return;
  const refs = must(await admin.from("food_refs").select("id").in("catalog_food_id", foodIds));
  const refIds = (refs ?? []).map((r) => (r as { id: string }).id);
  if (refIds.length) {
    for (const table of ["log_items", "user_food_prefs", "favorites_foods", "favorites_meal_items", "recipe_items"]) {
      ok(await admin.from(table).delete().in("food_ref_id", refIds));
    }
    ok(await admin.from("food_refs").delete().in("id", refIds));
  }
  ok(await admin.from("catalog_food_revisions").delete().in("catalog_food_id", foodIds));
  ok(await admin.from("catalog_foods").delete().in("id", foodIds));
}

export async function seedUserFood(admin: SupabaseClient, userId: string, args: {
  name: string; per100g: Record<string, number | null>;
}): Promise<Fixture> {
  await seedNutrients(admin);
  const food = must(await admin.from("user_foods").insert(
    { user_id: userId, name: args.name, kind: "custom", per_100g: args.per100g }).select("id, rev").single());
  const ref = must(await admin.rpc("get_or_create_food_ref",
    { p_user_id: userId, p_kind: "user", p_catalog_food_id: null, p_user_food_id: food.id }));
  return { versionId: 0, foodId: 0, revisionId: 0, foodRefId: ref as string,
    per100g: args.per100g, description: args.name, versionLabel: String(food.rev), source: "user" };
}

export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export async function sessionCookieFor(client: SupabaseClient): Promise<string> {
  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error("no session");
  const ref = new URL(process.env.SUPABASE_TEST_URL ?? "https://ref.supabase.co").hostname.split(".")[0];
  const value = `base64-${stringToBase64URL(JSON.stringify(data.session))}`;
  return createChunks(`sb-${ref}-auth-token`, value).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
}
export function pointRequestClientAtBranch(): void {
  process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_TEST_URL;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_TEST_ANON_KEY;
}
