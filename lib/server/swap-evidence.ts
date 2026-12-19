/** Deterministic plate evidence and food identity for swaps; never reads Jev facets. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPackagedCatalogSource } from "@/lib/catalog/category-map";
import { FOOD_DB } from "@/lib/food-db";
import { catalogWarmFood, type CatalogWarmRow } from "@/lib/foods/catalog-ingredients";
import { ownPlateEvidence } from "@/lib/foods/world/plate-evidence";
import type { StoredAllergenEvidence } from "@/lib/policy/allergens";
import { plateFoodEvidence, type PlateFoodEvidence } from "@/lib/policy/plate-rules";
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";
import { readAllergenEvidence, type EvidenceByFood } from "@/lib/server/allergen-evidence";
import { wholeFoodNameFor } from "@/lib/recipes/eligibility";
import type { AdmittedFact } from "@/lib/server/candidate-foods";
import { resolvePilotCatalogRevisions } from "@/lib/server/recipe-pilot-identity";

export type SwapFood = { identity: string | null; graphKey: string | null; plate: PlateFoodEvidence };
type CatalogSource = { source: string | null; source_id?: string | null };
type RevisionRow = CatalogWarmRow & { catalog_food_id: number; catalog_foods?: CatalogSource | CatalogSource[] | null };
type RefRow = { id: string; kind: string; catalog_food_id: number | null };
type CatalogRead = {
  identity: string; graphKey: string | null; description: string; brand: string | null;
  ingredientsText: string | null; allergenTags: string[]; dairy?: StoredAllergenEvidence; packaged: boolean;
};

const UNKNOWN: PlateFoodEvidence = { meat: "unknown", dairy: "unknown" };
const REV_SELECT = "id,catalog_food_id,description,brand,category,prep_state,catalog_ingredients(seq,name,raw_text,allergen_tags),catalog_portions(seq,description,is_default),catalog_foods(source,source_id)";
const BUNDLED_BY_FDC = new Map(FOOD_DB.filter((f) => Number.isInteger(f.fdcId)).map((f) => [String(f.fdcId), f.id]));

function toCatalogRead(row: RevisionRow, evidence: EvidenceByFood): CatalogRead {
  const warm = catalogWarmFood(row);
  const src = Array.isArray(row.catalog_foods) ? row.catalog_foods[0] ?? null : row.catalog_foods ?? null;
  return {
    identity: `catalog:${row.catalog_food_id}`,
    graphKey: src?.source === "fdc_sr_legacy" && src.source_id ? BUNDLED_BY_FDC.get(src.source_id) ?? null : null,
    description: row.description, brand: row.brand ?? null, ingredientsText: warm.ingredientsText ?? null,
    allergenTags: [...(warm.allergenTags ?? [])], dairy: evidence.get(`catalog_revision:${row.id}`)?.dairy,
    packaged: isPackagedCatalogSource(src?.source ?? null),
  };
}

function linePlate(line: RecipeIngredient, read: CatalogRead | null): PlateFoodEvidence {
  const present = Object.entries(line.allergenEvidence ?? {}).filter(([, state]) => state === "present").map(([k]) => k);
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

async function readRows<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const res = await query;
  if (res.error) throw res.error;
  return (res.data ?? []) as T[];
}

export async function readSwapFoods(
  client: SupabaseClient, lines: readonly RecipeIngredient[], facts: readonly AdmittedFact[],
): Promise<{ lines: Map<number, SwapFood>; refs: Map<string, SwapFood> }> {
  const lineRefIds = [...new Set(lines.flatMap((l) => l.foodRefId ? [l.foodRefId] : []))];
  const refRows = lineRefIds.length ? await readRows<RefRow>(client.from("food_refs").select("id,kind,catalog_food_id").in("id", lineRefIds)) : [];
  const refById = new Map(refRows.map((row) => [row.id, row]));
  const pilot = await resolvePilotCatalogRevisions(client, lines
    .filter((l) => l.catalogFoodRevisionId === null && l.foodDbId).map((l) => l.foodDbId as string));
  const revisionIds = [...new Set([
    ...lines.flatMap((l) => l.catalogFoodRevisionId !== null ? [l.catalogFoodRevisionId] : []),
    ...[...pilot.values()].map((i) => i.revisionId),
    ...facts.flatMap((f) => f.catalogRevisionId !== null ? [f.catalogRevisionId] : []),
  ])];
  const catalogRefIds = [...new Set(refRows.filter((r) => r.kind === "catalog" && r.catalog_food_id !== null)
    .map((r) => r.catalog_food_id as number))];
  const [rows, activeRows, stored] = await Promise.all([
    revisionIds.length ? readRows<RevisionRow>(client.from("catalog_food_revisions").select(REV_SELECT).in("id", revisionIds)) : [],
    catalogRefIds.length ? readRows<RevisionRow>(client.from("catalog_food_revisions").select(REV_SELECT)
      .eq("is_active", true).in("catalog_food_id", catalogRefIds)) : [],
    readAllergenEvidence(client, revisionIds.map((id) => `catalog_revision:${id}`)),
  ]);
  const activeStored: EvidenceByFood = activeRows.length ? await readAllergenEvidence(client, activeRows.map((r) => `catalog_revision:${r.id}`)) : new Map();
  const byRevision = new Map(rows.map((r) => [r.id, toCatalogRead(r, stored)]));
  const byCatalogFood = new Map(activeRows.map((r) => [r.catalog_food_id, toCatalogRead(r, activeStored)]));

  const lineFoods = new Map<number, SwapFood>();
  for (const line of lines) {
    const ref = line.foodRefId ? refById.get(line.foodRefId) : undefined;
    const revId = line.catalogFoodRevisionId ?? (line.foodDbId ? pilot.get(line.foodDbId)?.revisionId : undefined);
    const catalogId = ref?.kind === "catalog" ? ref.catalog_food_id : null;
    const read = revId != null ? byRevision.get(revId) : catalogId !== null ? byCatalogFood.get(catalogId) : undefined;
    const named = revId != null || catalogId !== null || !!line.foodDbId;
    lineFoods.set(line.seq, named && !read
      // Named catalog food missing from read stays unknown so kosher plate rules withhold the dish.
      ? { identity: catalogId !== null ? `catalog:${catalogId}` : null, graphKey: line.foodDbId ?? null, plate: UNKNOWN }
      : { identity: read?.identity ?? (line.foodRefId ? `ref:${line.foodRefId}` : null),
          graphKey: line.foodDbId ?? read?.graphKey ?? null, plate: linePlate(line, read ?? null) });
  }
  const refFoods = new Map<string, SwapFood>();
  for (const fact of facts) {
    if (fact.kind === "user") {
      refFoods.set(fact.refId, { identity: `ref:${fact.refId}`, graphKey: null, plate: fact.name ? ownPlateEvidence(fact.name) : UNKNOWN });
      continue;
    }
    const read = fact.catalogRevisionId !== null ? byRevision.get(fact.catalogRevisionId) : undefined;
    refFoods.set(fact.refId, read
      ? { identity: read.identity, graphKey: read.graphKey, plate: plateFoodEvidence({
          foodName: read.description, ingredientsText: read.ingredientsText, allergenTags: read.allergenTags,
          dairyEvidence: read.dairy, brand: read.brand, packaged: read.packaged }) }
      : { identity: fact.catalogFoodId !== null ? `catalog:${fact.catalogFoodId}` : `ref:${fact.refId}`, graphKey: null, plate: UNKNOWN });
  }
  return { lines: lineFoods, refs: refFoods };
}
