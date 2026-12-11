/**
 * The deterministic plate evidence and food identity the swap route reads (Phase 20 2a R6, D11;
 * Sol review BLOCK 1, WARN 5). Never Jev: no facet is read here.
 *
 * Evidence. A catalog food (a recipe line's pinned revision, a pilot line's reviewed SR Legacy row
 * or an admitted catalog ref) reads the revision's description, brand, packaging, ingredient text,
 * allergen tags and stored dairy evidence, through `plateFoodEvidence`. A recipe line reads it the way
 * recipe eligibility does (`lib/recipes/eligibility.ts`): escalation on the line's wording joined
 * with the description, clearance only through `wholeFoodNameFor`, and the line's own stored
 * `allergenEvidence` only ever raising (a bare "absent" proves nothing). An account's own food reads
 * its name (`ownPlateEvidence`, the W8 standard). A line that names a catalog food the read cannot
 * find is `unknown` on both, so the kosher plate rule withholds the dish.
 *
 * Identity. One food is `catalog:<catalog_food_id>` when it resolves to the catalog, else
 * `ref:<food_ref id>`, else none. The substitute graph's key is the bundled food-db id: a pilot
 * line's own `foodDbId`, or the bundled row whose `fdcId` is the catalog food's SR Legacy source id.
 *
 * Any failed read throws; the caller offers nothing.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPackagedCatalogSource } from "@/lib/catalog/category-map";
import { FOOD_DB } from "@/lib/food-db";
import { catalogWarmFood, type CatalogWarmRow } from "@/lib/foods/catalog-ingredients";
import { ownPlateEvidence } from "@/lib/foods/world/plate-evidence";
import type { StoredAllergenEvidence } from "@/lib/policy/allergens";
import { plateFoodEvidence, type PlateFoodEvidence } from "@/lib/policy/plate-rules";
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";
import { readAllergenEvidence } from "@/lib/server/allergen-evidence";
import { wholeFoodNameFor } from "@/lib/recipes/eligibility";
import type { AdmittedFact } from "@/lib/server/candidate-foods";
import { resolvePilotCatalogRevisions } from "@/lib/server/recipe-pilot-identity";

export type SwapFood = { identity: string | null; graphKey: string | null; plate: PlateFoodEvidence };

const UNKNOWN: PlateFoodEvidence = { meat: "unknown", dairy: "unknown" };

type CatalogSource = { source: string | null; source_id?: string | null };
type RevisionRow = CatalogWarmRow & { catalog_food_id: number;
  catalog_foods?: CatalogSource | CatalogSource[] | null };
type RefRow = { id: string; kind: string; catalog_food_id: number | null };

const BUNDLED_BY_FDC = new Map(FOOD_DB.filter((food) => Number.isInteger(food.fdcId))
  .map((food) => [String(food.fdcId), food.id]));

function sourceOf(row: RevisionRow): CatalogSource | null {
  const value = row.catalog_foods;
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

/** One catalog revision's own evidence, before any recipe line's wording joins it. */
type CatalogRead = { identity: string; graphKey: string | null; description: string; brand: string | null;
  ingredientsText: string | null; allergenTags: string[]; dairy?: StoredAllergenEvidence; packaged: boolean };

function catalogPlate(read: CatalogRead): PlateFoodEvidence {
  return plateFoodEvidence({ foodName: read.description, ingredientsText: read.ingredientsText,
    allergenTags: read.allergenTags, dairyEvidence: read.dairy, brand: read.brand, packaged: read.packaged });
}

/** A recipe line over its catalog read (or none), as recipe eligibility reads it. */
function linePlate(line: RecipeIngredient, read: CatalogRead | null): PlateFoodEvidence {
  const present = Object.entries(line.allergenEvidence ?? {}).filter(([, state]) => state === "present")
    .map(([key]) => key);
  const lineDairy: StoredAllergenEvidence | undefined = line.allergenEvidence?.dairy === "present"
    ? { level: "listed", labelComplete: false } : undefined;
  return plateFoodEvidence({
    foodName: [line.name, read?.description].filter(Boolean).join(" "),
    wholeFoodName: wholeFoodNameFor(line, read?.description),
    ingredientsText: read?.ingredientsText ?? null,
    allergenTags: [...new Set([...(read?.allergenTags ?? []), ...present])],
    dairyEvidence: lineDairy ?? read?.dairy, brand: read?.brand ?? null, packaged: read?.packaged ?? false,
  });
}

export async function readSwapFoods(client: SupabaseClient, lines: readonly RecipeIngredient[],
  facts: readonly AdmittedFact[]): Promise<{ lines: Map<number, SwapFood>; refs: Map<string, SwapFood> }> {
  const lineRefIds = [...new Set(lines.flatMap((line) => line.foodRefId ? [line.foodRefId] : []))];
  const refRows = lineRefIds.length === 0 ? [] : await (async () => {
    const result = await client.from("food_refs").select("id,kind,catalog_food_id").in("id", lineRefIds);
    if (result.error) throw result.error;
    return (result.data ?? []) as RefRow[];
  })();
  const refById = new Map(refRows.map((row) => [row.id, row]));
  const pilot = await resolvePilotCatalogRevisions(client, lines
    .filter((line) => line.catalogFoodRevisionId === null && line.foodDbId).map((line) => line.foodDbId as string));
  const revisionIds = [...new Set([
    ...lines.flatMap((line) => line.catalogFoodRevisionId !== null ? [line.catalogFoodRevisionId] : []),
    ...[...pilot.values()].map((identity) => identity.revisionId),
    ...facts.flatMap((fact) => fact.catalogRevisionId !== null ? [fact.catalogRevisionId] : []),
  ])];
  const catalogRefIds = [...new Set(refRows.filter((row) => row.kind === "catalog" && row.catalog_food_id !== null)
    .map((row) => row.catalog_food_id as number))];
  const [rows, active, stored] = await Promise.all([
    revisionIds.length === 0 ? { data: [], error: null } : client.from("catalog_food_revisions")
      .select("id,catalog_food_id,description,brand,category,prep_state,catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default),catalog_foods(source,source_id)")
      .in("id", revisionIds),
    // A line pinned to a catalog ref reads that food's active revision, like an admitted ref.
    catalogRefIds.length === 0 ? { data: [], error: null } : client.from("catalog_food_revisions")
      .select("id,catalog_food_id,description,brand,category,prep_state,catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default),catalog_foods(source,source_id)")
      .eq("is_active", true).in("catalog_food_id", catalogRefIds),
    readAllergenEvidence(client, [...revisionIds.map((id) => `catalog_revision:${id}`)]),
  ]);
  if (rows.error) throw rows.error;
  if (active.error) throw active.error;
  const activeRows = (active.data ?? []) as unknown as RevisionRow[];
  const activeStored = activeRows.length === 0 ? new Map() as typeof stored
    : await readAllergenEvidence(client, activeRows.map((row) => `catalog_revision:${row.id}`));
  const catalogRead = (row: RevisionRow, evidence: typeof stored): CatalogRead => {
    const warm = catalogWarmFood(row);
    const source = sourceOf(row);
    return {
      identity: `catalog:${row.catalog_food_id}`,
      graphKey: source?.source === "fdc_sr_legacy" && source.source_id ? BUNDLED_BY_FDC.get(source.source_id) ?? null : null,
      description: row.description, brand: row.brand ?? null, ingredientsText: warm.ingredientsText ?? null,
      allergenTags: [...(warm.allergenTags ?? [])], dairy: evidence.get(`catalog_revision:${row.id}`)?.dairy,
      packaged: isPackagedCatalogSource(source?.source ?? null),
    };
  };
  const byRevision = new Map(((rows.data ?? []) as unknown as RevisionRow[]).map((row) => [row.id, catalogRead(row, stored)]));
  const byCatalogFood = new Map(activeRows.map((row) => [row.catalog_food_id, catalogRead(row, activeStored)]));

  const lineFoods = new Map<number, SwapFood>();
  for (const line of lines) {
    const ref = line.foodRefId ? refById.get(line.foodRefId) : undefined;
    const revisionId = line.catalogFoodRevisionId ?? (line.foodDbId ? pilot.get(line.foodDbId)?.revisionId : undefined);
    const catalogFoodId = ref?.kind === "catalog" ? ref.catalog_food_id : null;
    const read = revisionId !== undefined && revisionId !== null ? byRevision.get(revisionId)
      : catalogFoodId !== null ? byCatalogFood.get(catalogFoodId) : undefined;
    const named = revisionId !== undefined && revisionId !== null || catalogFoodId !== null || !!line.foodDbId;
    if (named && !read) {
      // The line names a catalog food the read could not find: nothing proves it either way.
      lineFoods.set(line.seq, { identity: catalogFoodId !== null ? `catalog:${catalogFoodId}` : null,
        graphKey: line.foodDbId ?? null, plate: UNKNOWN });
      continue;
    }
    lineFoods.set(line.seq, { identity: read?.identity ?? (line.foodRefId ? `ref:${line.foodRefId}` : null),
      graphKey: line.foodDbId ?? read?.graphKey ?? null, plate: linePlate(line, read ?? null) });
  }
  const refFoods = new Map<string, SwapFood>();
  for (const fact of facts) {
    if (fact.kind === "user") {
      refFoods.set(fact.refId, { identity: `ref:${fact.refId}`, graphKey: null,
        plate: fact.name ? ownPlateEvidence(fact.name) : UNKNOWN });
      continue;
    }
    const read = fact.catalogRevisionId !== null ? byRevision.get(fact.catalogRevisionId) : undefined;
    refFoods.set(fact.refId, read ? { identity: read.identity, graphKey: read.graphKey, plate: catalogPlate(read) }
      : { identity: fact.catalogFoodId !== null ? `catalog:${fact.catalogFoodId}` : `ref:${fact.refId}`, graphKey: null, plate: UNKNOWN });
  }
  return { lines: lineFoods, refs: refFoods };
}
