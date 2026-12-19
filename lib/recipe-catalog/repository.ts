import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import type { CatalogRecipe, RecipeIngredient, RecipeSearch, RecipeSource } from "./types";
import { cuisineSearchPattern } from "./cuisine";

type Root = { id: string; slug: string; author: string; source_url: string | null; rights_kind: RecipeSource["rightsKind"]; rights_record: string; source_revision: string; kitchen_tested: boolean; current_revision_id: string | null; publication_state: CatalogRecipe["publicationState"]; withdrawal_reason: string | null };
type Revision = { id: string; recipe_id: string; name: string; cuisine: string | null; dish_tags: string[]; active_minutes: number | null; total_minutes: number | null; effort: CatalogRecipe["effort"]; servings: number; yield_grams: number | null; yield_status: CatalogRecipe["yieldStatus"]; min_serving_fraction: number; max_serving_fraction: number; nutrition_per_serving: CatalogRecipe["nutritionPerServing"] };
type Item = { recipe_revision_id: string; seq: number; name: string; food_ref_id: string | null; food_revision_id: number | null; food_db_id: string | null; quantity: number; unit: string; grams: number | null; state: RecipeIngredient["state"]; required: boolean; purchase_grams: number | null; purchase_conversion_status: RecipeIngredient["purchaseConversionStatus"]; nutrition: RecipeIngredient["nutrition"]; allergen_evidence: RecipeIngredient["allergenEvidence"] };
type Step = { recipe_revision_id: string; seq: number; instruction: string };

const REV_COLS = "id,recipe_id,name,cuisine,dish_tags,active_minutes,total_minutes,effort,servings,yield_grams,yield_status,min_serving_fraction,max_serving_fraction,nutrition_per_serving";
const ROOT_COLS = "id,slug,author,source_url,rights_kind,rights_record,source_revision,kitchen_tested,current_revision_id,publication_state,withdrawal_reason";
const PILOT_CAP = 64; const PAGE = 25;
const num = (v: number | null) => v === null ? null : Number(v);
const failed = (error: unknown): never => { throw new HttpError(503, "recipe_catalog_unavailable", "Recipes are unavailable. Try again shortly.", { cause: error }); };

async function hydrate(client: SupabaseClient, revisions: Revision[], opts: { pinned?: boolean } = {}): Promise<CatalogRecipe[]> {
  if (!revisions.length) return [];
  const ids = revisions.map((r) => r.id);
  const [rootsRes, itemsRes, stepsRes] = await Promise.all([
    client.from("recipe_catalog").select(ROOT_COLS).in("id", revisions.map((r) => r.recipe_id)),
    client.from("recipe_catalog_items").select("*").in("recipe_revision_id", ids).order("seq"),
    client.from("recipe_catalog_steps").select("*").in("recipe_revision_id", ids).order("seq"),
  ]);
  if (rootsRes.error || itemsRes.error || stepsRes.error) failed(rootsRes.error ?? itemsRes.error ?? stepsRes.error);
  const roots = new Map(((rootsRes.data ?? []) as Root[]).map((r) => [r.id, r]));
  const items = (itemsRes.data ?? []) as Item[]; const steps = (stepsRes.data ?? []) as Step[];
  return revisions.flatMap((rev) => {
    const root = roots.get(rev.recipe_id);
    if (!root || (!opts.pinned && (root.publication_state !== "published" || root.current_revision_id !== rev.id))) return [];
    const ingredients = items.filter((r) => r.recipe_revision_id === rev.id).sort((a, b) => a.seq - b.seq).map((r): RecipeIngredient => ({
      seq: r.seq, name: r.name, foodRefId: r.food_ref_id, catalogFoodRevisionId: r.food_revision_id, foodDbId: r.food_db_id,
      quantity: Number(r.quantity), unit: r.unit, grams: num(r.grams), state: r.state, required: r.required,
      purchaseGrams: num(r.purchase_grams), purchaseConversionStatus: r.purchase_conversion_status, nutrition: r.nutrition, allergenEvidence: r.allergen_evidence,
    }));
    const method = steps.filter((r) => r.recipe_revision_id === rev.id).sort((a, b) => a.seq - b.seq).map((r) => ({ seq: r.seq, text: r.instruction }));
    if (!ingredients.length || (!method.length && !opts.pinned)) return [];
    return [{
      sourceKind: "shared" as const, recipeId: root.id, revisionId: rev.id, publicationState: root.publication_state,
      withdrawalReason: root.withdrawal_reason, name: rev.name, cuisine: rev.cuisine, dishTags: rev.dish_tags,
      activeMinutes: rev.active_minutes, totalMinutes: rev.total_minutes, effort: rev.effort, servings: Number(rev.servings),
      yieldGrams: num(rev.yield_grams), yieldStatus: rev.yield_status, minServingFraction: Number(rev.min_serving_fraction),
      maxServingFraction: Number(rev.max_serving_fraction), ingredients, steps: method, nutritionPerServing: rev.nutrition_per_serving,
      source: { author: root.author, sourceUrl: root.source_url, rightsKind: root.rights_kind, rightsRecord: root.rights_record, sourceRevision: root.source_revision, kitchenTested: root.kitchen_tested },
    }];
  });
}

async function currentRevisionIds(client: SupabaseClient): Promise<string[]> {
  const ids: string[] = [];
  for (let offset = 0; offset <= PILOT_CAP; offset += PAGE) {
    const size = Math.min(PAGE, PILOT_CAP + 1 - offset);
    const res = await client.from("recipe_catalog").select("id,current_revision_id").eq("publication_state", "published").not("current_revision_id", "is", null).order("id").range(offset, offset + size - 1);
    if (res.error) failed(res.error);
    const rows = (res.data ?? []) as { current_revision_id: string | null }[];
    ids.push(...rows.flatMap((r) => r.current_revision_id ? [r.current_revision_id] : []));
    if (rows.length < size) break;
  }
  if (ids.length > PILOT_CAP) throw new HttpError(503, "recipe_catalog_cap", "The recipe catalog exceeds the reviewed pilot limit.");
  return ids;
}

export async function searchCatalog(client: SupabaseClient, input: RecipeSearch): Promise<CatalogRecipe[]> {
  const currentIds = await currentRevisionIds(client);
  if (!currentIds.length) return [];
  const revisions: Revision[] = [];
  for (let offset = 0; offset < currentIds.length; offset += PAGE) {
    let q = client.from("recipe_catalog_revisions").select(REV_COLS).in("id", currentIds).order("name").order("id").range(offset, offset + PAGE - 1);
    if (input.cuisine) q = q.ilike("cuisine", cuisineSearchPattern(input.cuisine));
    if (input.maxMinutes !== undefined) q = q.lte("total_minutes", input.maxMinutes);
    if (input.effort === "none") q = q.eq("effort", "none");
    if (input.effort === "minimal") q = q.in("effort", ["none", "minimal"]);
    const res = await q;
    if (res.error) failed(res.error);
    revisions.push(...(res.data ?? []) as Revision[]);
    if ((res.data ?? []).length < PAGE) break;
  }
  const recipes: CatalogRecipe[] = [];
  for (let offset = 0; offset < revisions.length; offset += PAGE) recipes.push(...await hydrate(client, revisions.slice(offset, offset + PAGE)));
  return recipes;
}
export async function getPinnedRecipeRevisions(client: SupabaseClient, revisionIds: readonly string[]): Promise<CatalogRecipe[]> {
  const ids = [...new Set(revisionIds)];
  if (!ids.length) return [];
  const res = await client.from("recipe_catalog_revisions").select(REV_COLS).in("id", ids);
  if (res.error) failed(res.error);
  return hydrate(client, (res.data ?? []) as Revision[], { pinned: true });
}
export async function getCatalogRecipe(client: SupabaseClient, id: string): Promise<CatalogRecipe | null> {
  const rootRes = await client.from("recipe_catalog").select("id,publication_state,current_revision_id,withdrawal_reason").eq("id", id).maybeSingle();
  if (rootRes.error) failed(rootRes.error);
  if (!rootRes.data) return null;
  if (rootRes.data.publication_state === "withdrawn") throw new HttpError(410, "recipe_withdrawn", "This recipe is no longer available for new plans.");
  if (rootRes.data.publication_state !== "published" || !rootRes.data.current_revision_id) return null;
  const res = await client.from("recipe_catalog_revisions").select(REV_COLS).eq("id", rootRes.data.current_revision_id).maybeSingle();
  if (res.error) failed(res.error);
  return (await hydrate(client, res.data ? [res.data as Revision] : []))[0] ?? null;
}
