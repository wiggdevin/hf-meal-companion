/** Privileged ingestion of original pilot content. Never imported by a user request route. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { FOOD_DB } from "@/lib/food-db";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { RECIPE_MACROS, type CatalogRecipe, type RecipeIngredient } from "@/lib/recipe-catalog/types";
import { pilotSrLegacySource } from "@/lib/recipe-catalog/pilot-sr-legacy";
import { resolvePilotCatalogRevisions, type PilotCatalogIdentity } from "@/lib/server/recipe-pilot-identity";

const FOOD_BY_ID = new Map(FOOD_DB.map((food) => [food.id, food]));
const PILOT_REVISION = "original-pilot-v1";
export type PilotManifest = { recipes: number; ingredientLines: number; foodDbIds: number; steps: number };
export type SeedPreflight = { manifest: PilotManifest; toCreate: number; skipped: number };

const failRetry = (what: string) => new Error(`Could not ${what}; rerun preflight before retrying`);
const sourceRow = (s: CatalogRecipe["source"]) => ({
  author: s.author, source_url: s.sourceUrl, rights_kind: s.rightsKind,
  rights_record: s.rightsRecord, source_revision: s.sourceRevision, kitchen_tested: s.kitchenTested,
});

function requireRow(res: { data: { id: string } | null; error: unknown }, what: string): { id: string } {
  if (res.error || !res.data) throw failRetry(what);
  return res.data;
}

/** Fail before any database request if the reviewed source bundle has drifted. */
export function pilotManifest(recipes: CatalogRecipe[] = pilotRecipes()): PilotManifest {
  const slugs = new Set<string>();
  const foodIds = new Set<string>();
  let ingredientLines = 0;
  let steps = 0;
  for (const recipe of recipes) {
    if (slugs.has(recipe.recipeId)) throw new Error("Pilot manifest has a duplicate slug");
    slugs.add(recipe.recipeId);
    const s = recipe.source;
    if (s.rightsKind !== "original" || s.author !== "Meal Companion" || s.sourceUrl !== null
      || s.sourceRevision !== PILOT_REVISION || s.kitchenTested !== false || !s.rightsRecord.includes("Not kitchen-tested")) {
      throw new Error(`Pilot provenance failed for ${recipe.recipeId}`);
    }
    if (!recipe.ingredients.length || !recipe.steps.length) throw new Error(`Pilot content incomplete for ${recipe.recipeId}`);
    ingredientLines += recipe.ingredients.length;
    steps += recipe.steps.length;
    for (const line of recipe.ingredients) {
      const id = line.foodDbId;
      const food = FOOD_BY_ID.get(id ?? "");
      if (!id || !food || food.sr.startsWith("label:") || !pilotSrLegacySource(id)) {
        throw new Error(`Pilot food provenance failed for ${recipe.recipeId}`);
      }
      foodIds.add(id);
      if (RECIPE_MACROS.some((k) => line.nutrition[k]?.status !== "estimated" || line.nutrition[k]?.sourceKey !== `food-db:${id}`)) {
        throw new Error(`Pilot ingredient nutrition provenance failed for ${recipe.recipeId}`);
      }
    }
    if (RECIPE_MACROS.some((k) => recipe.nutritionPerServing[k]?.status !== "estimated"
      || recipe.nutritionPerServing[k]?.sourceKey !== `${PILOT_REVISION}:food-db.json`)) {
      throw new Error(`Pilot serving nutrition provenance failed for ${recipe.recipeId}`);
    }
  }
  const manifest = { recipes: recipes.length, ingredientLines, foodDbIds: foodIds.size, steps };
  if (manifest.recipes !== 24 || manifest.ingredientLines !== 119 || manifest.foodDbIds !== 30) {
    throw new Error("Pilot source counts differ from docs/recipes/pilot-source-rights.md");
  }
  return manifest;
}

/** Read-only. Drafts stop for reviewed recovery because inserts are immutable. */
export async function preflightPilotCatalog(client: SupabaseClient): Promise<SeedPreflight> {
  const recipes = pilotRecipes();
  const manifest = pilotManifest(recipes);
  let toCreate = 0;
  let skipped = 0;
  for (const recipe of recipes) {
    const existing = await client.from("recipe_catalog")
      .select("id,publication_state,author,source_url,rights_kind,rights_record,source_revision,kitchen_tested,current_revision_id")
      .eq("slug", recipe.recipeId).maybeSingle();
    if (existing.error) throw new Error(`Preflight lookup failed for ${recipe.recipeId}`);
    const row = existing.data;
    if (!row) { toCreate += 1; continue; }
    if (row.publication_state === "draft") {
      const revs = await client.from("recipe_catalog_revisions").select("id,rev").eq("recipe_id", row.id);
      if (revs.error) throw new Error(`Draft revision lookup failed for ${recipe.recipeId}`);
      const first = (revs.data ?? []).find((r) => r.rev === 1);
      let [itemCount, stepCount] = [0, 0];
      if (first) {
        const [items, steps] = await Promise.all([
          client.from("recipe_catalog_items").select("seq").eq("recipe_revision_id", first.id),
          client.from("recipe_catalog_steps").select("seq").eq("recipe_revision_id", first.id),
        ]);
        if (items.error || steps.error) throw new Error(`Draft content lookup failed for ${recipe.recipeId}`);
        [itemCount, stepCount] = [items.data?.length ?? 0, steps.data?.length ?? 0];
      }
      const src = sourceRow(recipe.source);
      const matches = (Object.keys(src) as (keyof typeof src)[]).every((k) => row[k] === src[k]);
      throw new Error(`Unpublished pilot draft at ${recipe.recipeId}: provenance ${matches ? "matches" : "differs"}, `
        + `${revs.data?.length ?? 0} revisions, ${itemCount}/${recipe.ingredients.length} items, ${stepCount}/${recipe.steps.length} steps. `
        + "Stop for reviewed recovery; preflight made no writes.");
    }
    if (!["published", "withdrawn", "superseded"].includes(row.publication_state)) {
      throw new Error(`Unexpected pilot state at ${recipe.recipeId}; stop for review.`);
    }
    skipped += 1;
  }
  return { manifest, toCreate, skipped };
}

async function resolveCatalogIdentity(
  client: SupabaseClient, ingredient: RecipeIngredient, identities: ReadonlyMap<string, PilotCatalogIdentity>,
): Promise<{ foodRefId: string | null; revisionId: number | null }> {
  const rev = identities.get(ingredient.foodDbId ?? "");
  if (!rev) return { foodRefId: null, revisionId: null };
  const refs = await client.from("food_refs").select("id").eq("kind", "catalog").eq("catalog_food_id", rev.catalogFoodId).limit(2);
  if (refs.error) throw new Error("Food reference lookup failed");
  return refs.data?.length === 1 ? { foodRefId: refs.data[0].id, revisionId: rev.revisionId } : { foodRefId: null, revisionId: null };
}

/** A replay skips published/withdrawn history and diagnoses partial drafts. */
export async function seedPilotCatalog(client: SupabaseClient): Promise<{ created: number; skipped: number }> {
  await preflightPilotCatalog(client);
  const recipes = pilotRecipes();
  const identities = await resolvePilotCatalogRevisions(
    client, recipes.flatMap((r) => r.ingredients.map((l) => l.foodDbId)).filter((id): id is string => id !== null),
  );
  let created = 0;
  let skipped = 0;
  for (const recipe of recipes) {
    const existing = await client.from("recipe_catalog").select("id,publication_state").eq("slug", recipe.recipeId).maybeSingle();
    if (existing.error) throw new Error(`Seed lookup failed for ${recipe.recipeId}`);
    if (existing.data) {
      if (existing.data.publication_state === "draft") {
        throw new Error(`Incomplete or unpublished pilot draft at ${recipe.recipeId}; stop for reviewed recovery.`);
      }
      skipped += 1;
      continue;
    }
    const root = requireRow(await client.from("recipe_catalog").insert({ slug: recipe.recipeId, ...sourceRow(recipe.source), publication_state: "draft" }).select("id").single(), `create pilot root for ${recipe.recipeId}`);
    const rev = requireRow(await client.from("recipe_catalog_revisions").insert({
      recipe_id: root.id, rev: 1, name: recipe.name, cuisine: recipe.cuisine, dish_tags: recipe.dishTags,
      active_minutes: recipe.activeMinutes, total_minutes: recipe.totalMinutes, effort: recipe.effort,
      servings: recipe.servings, yield_grams: recipe.yieldGrams, yield_status: recipe.yieldStatus,
      min_serving_fraction: recipe.minServingFraction, max_serving_fraction: recipe.maxServingFraction,
      nutrition_per_serving: recipe.nutritionPerServing,
    }).select("id").single(), `create pilot revision for ${recipe.recipeId}`);
    const items = await Promise.all(recipe.ingredients.map(async (line) => {
      const m = await resolveCatalogIdentity(client, line, identities);
      return {
        recipe_revision_id: rev.id, seq: line.seq, name: line.name, food_ref_id: m.foodRefId, food_revision_id: m.revisionId,
        food_db_id: line.foodDbId, quantity: line.quantity, unit: line.unit, grams: line.grams, state: line.state,
        required: line.required, purchase_grams: line.purchaseGrams, purchase_conversion_status: line.purchaseConversionStatus,
        nutrition: line.nutrition, allergen_evidence: line.allergenEvidence,
      };
    }));
    if ((await client.from("recipe_catalog_items").insert(items)).error) throw failRetry(`create pilot items for ${recipe.recipeId}`);
    if ((await client.from("recipe_catalog_steps").insert(recipe.steps.map((s) => ({ recipe_revision_id: rev.id, seq: s.seq, instruction: s.text })))).error) {
      throw failRetry(`create pilot steps for ${recipe.recipeId}`);
    }
    requireRow(await client.from("recipe_catalog").update({ current_revision_id: rev.id, publication_state: "published" })
      .eq("id", root.id).eq("publication_state", "draft").select("id").single(), `publish ${recipe.recipeId}`);
    created += 1;
  }
  return { created, skipped };
}
