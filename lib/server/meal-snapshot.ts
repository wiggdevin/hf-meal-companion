/** `GET /api/foods/eligible?v=2`: account-scoped snapshot of eligible foods, parts, family, and occasion scores. */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { UNIT_LABELS, type Food, type FoodRole } from "@/lib/foods";
import { MEAL_OCCASIONS, type MealOccasion } from "@/lib/foods/occasion-gate";
import { withPerUnitFallback } from "@/lib/foods/per-unit-columns";
import { inferFoodRole } from "@/lib/foods/role";
import { curatedAffinity } from "@/lib/meals/affinity";
import { withFacetPrior } from "@/lib/meals/facet-affinity";
import type { HistoryScores } from "@/lib/meals/history";
import { OCCASIONS, type Occasion } from "@/lib/meals/occasion";
import { mealFamily, partsOf } from "@/lib/meals/parts";
import { RANKING_VERSION, SNAPSHOT_SCHEMA_VERSION, type MealSnapshotV2, type OccasionScore, type SnapshotFood } from "@/lib/meals/snapshot";
import { eligibleFoods, type EligibleFoods } from "@/lib/server/eligible-foods";
import { historyAffinity, type HistoryFood } from "@/lib/server/history-affinity";
import { readMealSchedule } from "@/lib/server/log-occasion";
import { errMsg, queryData } from "@/lib/server/log-shared";
import { occasionFacetEvidence, type OccasionFacetDeps, type OccasionFacetEvidence, type OccasionFacetFood } from "@/lib/server/occasion-facets";
import { fetchByKeyChunks } from "@/lib/server/paged-read";
import { localDate } from "@/lib/server/target-recompute";

type OwnFood = { id: string; user_id: string; name: string; per_100g: Record<string, unknown> | null;
  catalog_food_id: number | null; unit?: unknown; per_unit?: unknown };
type RefRow = { id: string; kind: string; catalog_food_id: number | null; user_food_id: string | null; user_foods: OwnFood | OwnFood[] | null };
type Schedule = Awaited<ReturnType<typeof readMealSchedule>>;
export type SnapshotResponse = MealSnapshotV2 & { eligible: EligibleFoods };
export type MealSnapshotDeps = { facets?: OccasionFacetDeps; eligible?: EligibleFoods };
export type SnapshotRow = { id: string; food: Food; refs: HistoryFood };
export type SnapshotParts = { eligible: EligibleFoods; rows: SnapshotRow[]; schedule: Schedule; today: string;
  history: { scores: HistoryScores; watermark: string }; facets: OccasionFacetEvidence; foods: Record<string, SnapshotFood> };
const OWN_COLUMNS = "id,user_id,name,per_100g,catalog_food_id";
const ROLES = new Set<string>(["protein", "carb", "fat"]);
const MACRO_CODES = ["protein", "carbohydrate", "fat_total", "energy_kcal"] as const;
const ABSTAIN: OccasionFacetEvidence = { status: "abstain", hashPart: "abstain", scores: {}, errors: 0 };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const measures = (v: Record<string, unknown> | null | undefined): v is Record<string, unknown> =>
  !!v && MACRO_CODES.some((code) => typeof v[code] === "number" && Number.isFinite(v[code]));

function foodFor(id: string, name: string, per100g: Record<string, unknown> | null, role: FoodRole | null,
  own?: Pick<OwnFood, "unit" | "per_unit">): Food {
  const perOne = !measures(per100g) && typeof own?.unit === "string" && Object.hasOwn(UNIT_LABELS, own.unit)
    && typeof own.per_unit === "object" && !Array.isArray(own.per_unit) && measures(own.per_unit as Record<string, unknown>)
    ? own.per_unit as Record<string, unknown> : null;
  const values = perOne ?? per100g;
  const perUnit = { protein: num(values?.protein), carbs: num(values?.carbohydrate), fat: num(values?.fat_total) };
  return { id, name, role: role ?? inferFoodRole(name, perUnit), unit: (perOne ? own?.unit : "g") as Food["unit"],
    perUnit, ...(measures(values) ? {} : { nutritionUnknown: true }), status: "eats", updatedAt: "" };
}
function occasionMap(food: Food, history?: Partial<Record<Occasion, number>>, facets?: Partial<Record<MealOccasion, number>>) {
  const out = {} as Record<Occasion, OccasionScore>;
  for (const occasion of OCCASIONS) {
    const own = history?.[occasion];
    const facet = (MEAL_OCCASIONS as readonly Occasion[]).includes(occasion) ? facets?.[occasion as MealOccasion] : undefined;
    // Raw history score only; phone merges against its own curated table.
    out[occasion] = own === undefined ? withFacetPrior(curatedAffinity(food, occasion), facet, occasion) : { score: own, source: "history" };
  }
  return out;
}
async function snapshotFoods(client: SupabaseClient, userId: string, eligible: EligibleFoods): Promise<SnapshotRow[]> {
  const refIds = [...eligible.eligibleRefIds].sort();
  if (!refIds.length) return [];
  const refRows = (own: string) => fetchByKeyChunks<string, RefRow>(refIds, (batch) =>
    client.from("food_refs").select<string, RefRow>(`id,kind,catalog_food_id,user_food_id,user_foods(${own})`).in("id", batch));
  const [refs, roleRows] = await Promise.all([
    withPerUnitFallback(() => refRows(`${OWN_COLUMNS},unit,per_unit`), () => refRows(OWN_COLUMNS)),
    fetchByKeyChunks<string, { food_ref_id: string; role: unknown }>(refIds, (batch) =>
      client.from("user_food_prefs").select("food_ref_id,role").eq("user_id", userId).in("food_ref_id", batch)),
  ]);
  const roles = new Map(roleRows.filter((r) => typeof r.role === "string" && ROLES.has(r.role)).map((r) => [r.food_ref_id, r.role as FoodRole]));
  const catalogRefs = new Map(refs.filter((r) => r.kind === "catalog" && r.catalog_food_id !== null).map((r) => [r.catalog_food_id as number, r.id]));
  const claimed = new Set<string>();
  const out: SnapshotRow[] = [];
  for (const ref of refs.filter((r) => r.kind === "user").sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const own = Array.isArray(ref.user_foods) ? ref.user_foods[0] : ref.user_foods;
    if (!own || own.user_id !== userId || own.id !== ref.user_food_id) continue;
    const catalogRefId = own.catalog_food_id !== null ? catalogRefs.get(own.catalog_food_id) ?? null : null;
    if (catalogRefId) claimed.add(catalogRefId);
    out.push({ id: own.id, food: foodFor(own.id, own.name, own.per_100g, roles.get(ref.id) ?? null, own),
      refs: { id: own.id, userRefId: ref.id, catalogRefId, userFoodId: own.id, catalogFoodId: own.catalog_food_id } });
  }
  const loose = refs.filter((r) => r.kind === "catalog" && r.catalog_food_id !== null && !claimed.has(r.id));
  if (loose.length) {
    const data = await fetchByKeyChunks<number, { catalog_food_id: number; description: string;
      catalog_food_nutrients?: { nutrient_code: string; amount_per_100g: number | null }[] | null }>(
      loose.map((r) => r.catalog_food_id as number), (batch) => client.from("catalog_food_revisions")
        .select("catalog_food_id,description,catalog_food_nutrients(nutrient_code,amount_per_100g)").in("catalog_food_id", batch).eq("is_active", true));
    const revisions = new Map(data.map((r) => [r.catalog_food_id, { name: r.description,
      per100g: Object.fromEntries((r.catalog_food_nutrients ?? []).map((n) => [n.nutrient_code, n.amount_per_100g])) }]));
    for (const ref of loose) {
      const rev = revisions.get(ref.catalog_food_id as number);
      if (!rev) continue;
      out.push({ id: `catalog:${ref.catalog_food_id}`, food: foodFor(`catalog:${ref.catalog_food_id}`, rev.name, rev.per100g, roles.get(ref.id) ?? null),
        refs: { id: `catalog:${ref.catalog_food_id}`, userRefId: null, catalogRefId: ref.id, userFoodId: null, catalogFoodId: ref.catalog_food_id } });
    }
  }
  return out;
}
/** Deterministic inputsHash shared by v2 and v3 snapshots. */
export const snapshotHash = (fields: Record<string, unknown>, foods: Record<string, unknown>, schedule: Schedule): string =>
  createHash("sha256").update(JSON.stringify({ ...fields, foods: Object.keys(foods).sort().map((id) => [id, foods[id]]),
    schedule: { ...schedule, slotTimes: Object.keys(schedule.slotTimes).sort().map((s) => [s, schedule.slotTimes[s]]) } })).digest("hex").slice(0, 32);
export async function mealSnapshotParts(client: SupabaseClient, userId: string, now: Date = new Date(),
  deps: MealSnapshotDeps = {}): Promise<SnapshotParts> {
  const eligible = deps.eligible ?? await eligibleFoods(client, userId);
  const [rows, schedule, zoneRow] = await Promise.all([
    snapshotFoods(client, userId, eligible), readMealSchedule(client, userId),
    queryData<{ time_zone?: string | null } | null>(client.from("user_settings").select("time_zone").eq("user_id", userId).maybeSingle()),
  ]);
  const today = localDate(zoneRow?.time_zone ?? null, now);
  // History and facet failures degrade gracefully so eligible reads still succeed.
  const history = await historyAffinity(client, userId, rows.map((r) => r.refs), today).catch((error: unknown) => {
    console.error("meal snapshot: history unavailable", { error: errMsg(error) });
    return { scores: {} as HistoryScores, watermark: "unavailable" };
  });
  const facets = await occasionFacetEvidence(null, userId, rows.flatMap((r): OccasionFacetFood[] => r.refs.userFoodId
    ? [{ id: r.id, kind: "user_food", userFoodId: r.refs.userFoodId }]
    : r.refs.catalogFoodId !== null ? [{ id: r.id, kind: "catalog", catalogFoodId: r.refs.catalogFoodId }] : []), deps.facets).catch(() => ABSTAIN);
  const foods: Record<string, SnapshotFood> = Object.fromEntries(rows.map((row) => [row.id, {
    userRefId: row.refs.userRefId, catalogRefId: row.refs.catalogRefId, parts: partsOf(row.food),
    occasion: occasionMap(row.food, history.scores[row.id], facets.scores[row.id]), family: mealFamily(row.food.name)?.key ?? null }]));
  return { eligible, rows, schedule, today, history, facets, foods };
}
export async function mealSnapshot(client: SupabaseClient, userId: string, now: Date = new Date(),
  deps: MealSnapshotDeps = {}): Promise<SnapshotResponse> {
  const { eligible, schedule, today, history, facets, foods } = await mealSnapshotParts(client, userId, now, deps);
  const inputsHash = snapshotHash({ ranking: RANKING_VERSION, rules: eligible.rulesRevision,
    flags: eligible.preferenceFlags ? [...eligible.preferenceFlags].sort() : null, eats: [...eligible.eligibleRefIds].sort(),
    excluded: eligible.excluded.map((r) => `${r.refId}:${r.verdict}`).sort(), facets: facets.hashPart, history: history.watermark, today }, foods, schedule);
  return { schemaVersion: SNAPSHOT_SCHEMA_VERSION, rankingVersion: RANKING_VERSION, accountId: userId, computedAt: now.toISOString(), inputsHash, foods, eligible };
}
