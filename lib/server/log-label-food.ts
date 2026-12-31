/** Label-food validation, repeat-scan deduplication, and placeholder-ref commit swap. */
import { statedTags } from "@/lib/foods/catalog-ingredients";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { per100gSchema } from "@/lib/ai/schemas";
import { LABEL_FOOD_PLACEHOLDER_REF } from "@/lib/capture/label-food";
import { namedAllergenHints } from "@/lib/policy/allergens";
import { labelFoodIdFor } from "@/lib/log/op-id";
import type { LogCommitFailure, LogCommitRequest } from "@/lib/log/contract";
import { errName, queryData } from "@/lib/server/log-shared";

export { LABEL_FOOD_PLACEHOLDER_REF };
export const labelFoodSchema = z.object({ name: z.string().min(1).max(160), brand: z.string().max(120).optional(),
  per100g: per100gSchema, ingredientsText: z.string().max(4000).optional(), allergenTags: z.array(z.string().max(40)).max(30) });
export type LabelFoodInput = z.infer<typeof labelFoodSchema>;
export type StoredLabelFood = { id: string; name: string; brand: string | null;
  per_100g: Record<string, number | null> | null; allergen_tags: string[] | null; ingredients_text?: string | null };

/** The tags a commit reads from a label's own text: full allergen vocabulary plus legacy "apple". */
export const textTags = (text: string | null | undefined): string[] =>
  [...namedAllergenHints(text, ["apple"]), ...statedTags({ text: text ?? null, verbatim: true })];
/** Photographed labels are always packaged. */
export const labelPolicyEvidence = (label: LabelFoodInput) => ({
  allergenTags: [...new Set([...label.allergenTags, ...textTags(label.ingredientsText)])],
  ingredientsText: label.ingredientsText ?? null, ingredientsTextIsLabel: true,
  foodName: label.name, foodBrand: label.brand ?? null, packaged: true,
});
const CORE_CODES = new Set(["energy_kcal", "protein", "carbohydrate", "fat_total"]);
export const labelKey = (text: string | null | undefined): string =>
  (text ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const closeEnough = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.5, 0.02 * Math.max(Math.abs(a), Math.abs(b)));
/** Allergen statements up to a period or an "Ingredients:" heading. A line break ends none: "contains tree" can go on with "nuts". */
const STATEMENT = /\b(?:contains?|allerg\w*|traces|trace amounts?|(?:un)?suitable|facility|factory|equipment|(?:(?:made|manufactured|produced|processed|prepared|pack(?:ed|aged)|baked|roasted|handled|and|or)[ /])+(?:in|on|at|by))\b(?:(?!\bingredients? ?:)(?:[^.]|\.(?=\d)))*/g;
/** Words around a statement that name no food. Only a text with nothing else left is no list, so "nut" is safe here. */
const FILLER = /\b(?:ingredients?|list|this|the|our|products?|food|nut|is|are|was|were|has|have|been|be|also|may|can|not|no|for|made|with|using|shared|please|note|warning|caution|important)\b/g;
const listsIngredients = (key: string): boolean => /\p{L}/u.test(key.replace(STATEMENT, " ").replace(FILLER, " "));
/** Match repeat scans only when identity, ingredients, core presence, numbers, and allergen tags agree. */
export function sameLabelFood(label: LabelFoodInput, allergenTags: string[], row: StoredLabelFood): boolean {
  const ingredients = labelKey(label.ingredientsText);
  // Without a list the recipe can differ under one brand and name, and a check of one would count for the other.
  if (labelKey(row.name) !== labelKey(label.name) || labelKey(row.brand) !== labelKey(label.brand)
    || labelKey(row.ingredients_text) !== ingredients || !listsIngredients(ingredients)) return false;
  const [stored, read] = [row.per_100g ?? {}, label.per100g as Record<string, number | null | undefined>];
  for (const code of new Set([...Object.keys(stored), ...Object.keys(read)])) {
    const [a, b] = [stored[code], read[code]];
    const [aSet, bSet] = [typeof a === "number" && Number.isFinite(a), typeof b === "number" && Number.isFinite(b)];
    if (aSet && bSet) { if (!closeEnough(a as number, b as number)) return false; }
    else if (aSet !== bSet && CORE_CODES.has(code)) return false;
  }
  const held = new Set(row.allergen_tags ?? []);
  return allergenTags.every((tag) => held.has(tag));
}
async function repeatLabelFood(client: SupabaseClient, userId: string, label: LabelFoodInput, allergenTags: string[]) {
  try {
    const found = await client.from("user_foods").select("id, name, brand, per_100g, allergen_tags, ingredients_text, created_at")
      .eq("user_id", userId).eq("kind", "label_scan").is("deleted_at", null).order("created_at", { ascending: false }).limit(500);
    if (found.error) { console.error("label food repeat lookup failed", { code: found.error.code }); return null; }
    // Newest 500 scanned; oldest matching row wins.
    return ((found.data ?? []) as StoredLabelFood[]).filter((r) => sameLabelFood(label, allergenTags, r)).at(-1)?.id ?? null;
  } catch (error) { console.error("label food repeat lookup failed", { error: errName(error) }); return null; }
}
async function labelFoodRef(client: SupabaseClient, userId: string, userFoodId: string): Promise<string> {
  const ref = await client.rpc("get_or_create_food_ref",
    { p_user_id: userId, p_kind: "user", p_catalog_food_id: null, p_user_food_id: userFoodId });
  if (ref.error || !ref.data) throw ref.error ?? new Error("could not register the label food");
  return ref.data as string;
}
async function saveLabelFood(client: SupabaseClient, userId: string, entryId: string, label: LabelFoodInput) {
  const { allergenTags } = labelPolicyEvidence(label);
  const repeat = await repeatLabelFood(client, userId, label, allergenTags);
  if (repeat !== null) return { foodRefId: await labelFoodRef(client, userId, repeat) };
  // Deterministic id makes retries after RPC failure reuse the first inserted row.
  const id = labelFoodIdFor(userId, entryId);
  const food = await client.from("user_foods").insert({
    id, user_id: userId, name: label.name, brand: label.brand ?? null, kind: "label_scan",
    per_100g: label.per100g, ingredients_text: label.ingredientsText ?? null, allergen_tags: allergenTags,
  }).select("id").single();
  const created = !food.error && Boolean(food.data);
  if (!created && (food.error as { code?: string } | null)?.code !== "23505") throw food.error ?? new Error("could not save the label food");
  if (!created && !await queryData<{ id: string } | null>(client.from("user_foods").select("id").eq("id", id).maybeSingle()))
    throw new Error("could not read the label food");
  return { userFoodId: created ? id : undefined, foodRefId: await labelFoodRef(client, userId, id) };
}
/** Pure validation so policy checks run against label_food before inserting any user_foods row. */
export function labelFoodOrFailure(req: LogCommitRequest, labelFood: unknown): { label: LabelFoodInput | null } | LogCommitFailure {
  if (!req.save_label_as_food) return { label: null };
  if (!req.items.some((i) => i.food_ref_id === LABEL_FOOD_PLACEHOLDER_REF)) {
    return { status: "invalid", issues: [{ path: "items", message: "save_label_as_food needs one item with the placeholder ref" }] };
  }
  const label = labelFoodSchema.safeParse(labelFood);
  return label.success ? { label: label.data } : { status: "invalid", issues: [{ path: "label_food", message: "save_label_as_food needs a label_food body" }] };
}
/** Persists a validated label food and replaces placeholder refs in place; reports userFoodId only when newly created. */
export async function commitLabelFood(
  client: SupabaseClient, userId: string, req: LogCommitRequest, label: LabelFoodInput | null,
): Promise<{ userFoodId?: string }> {
  if (!label) return {};
  const placeholder = req.items.find((i) => i.food_ref_id === LABEL_FOOD_PLACEHOLDER_REF);
  const existing = placeholder
    ? await client.from("log_items").select("food_ref_id").eq("entry_id", req.entry_id).eq("id", placeholder.id).maybeSingle() : null;
  if (existing?.error) console.error("existing label item lookup failed", { entry_id: req.entry_id, error: existing.error });
  const existingRef = (existing?.data as { food_ref_id: string } | null)?.food_ref_id ?? null;
  const saved = existingRef ? null : await saveLabelFood(client, userId, req.entry_id, label);
  const foodRefId = existingRef ?? saved!.foodRefId;
  for (const item of req.items) if (item.food_ref_id === LABEL_FOOD_PLACEHOLDER_REF) item.food_ref_id = foodRefId;
  return { userFoodId: saved?.userFoodId };
}
