/** Open food-world plate pool built strictly from a v3 snapshot's explicit admitted sets. Pure. */
import { dbFood } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { baseFoodName } from "@/lib/foods/base-name";
import { universeFood, universeIdOf, universePoolId } from "@/lib/foods/universe/food";
import { universeEntry } from "@/lib/foods/universe/manifest";
import { universeAvoidNames } from "@/lib/foods/world/avoid-names";
import type { RulesToken } from "@/lib/foods/world/freshness";
import type { Occasion } from "@/lib/meals/occasion";
import { byCode, foodKey } from "@/lib/meals/parts";
import { OPEN_ANCHOR_LIMIT, type OpenRanking, type Plate } from "@/lib/meals/plate";
import { generationPool } from "@/lib/meals/pool";
import type { TasteEntry, TasteValues } from "@/lib/meals/preference";
import { REASON_CHIPS, type MealReasonChip } from "@/lib/meals/reason-chips";
import { findSnapshotEntry, indexByRef, type LocalRefs, type MealEvidence } from "@/lib/meals/snapshot";
import { snapshotToken, type MealSnapshotV3, type SnapshotFoodV3 } from "@/lib/meals/snapshot-v3";
import { checkPlateRules, type PlateFoodEvidence } from "@/lib/policy/plate-rules";

export { REASON_CHIPS, REASON_CHIP_COPY, type MealReasonChip } from "@/lib/meals/reason-chips";
export type OpenWorldInputs = {
  accountId: string; token: RulesToken; computedAt: string; foods: Record<string, Food>;
  evidence: MealEvidence; taste: TasteValues; ranking: OpenRanking;
  chips: Readonly<Record<string, MealReasonChip[]>>; key: string;
};
const UNKNOWN_PLATE: PlateFoodEvidence = { meat: "unknown", dairy: "unknown" };

function admittedOwn(food: Food, refs: LocalRefs, snapshot: MealSnapshotV3, admittedRefs: ReadonlySet<string>): boolean {
  if (food.status !== "eats") return false;
  const mapped = [refs[food.id]?.userRefId, refs[food.id]?.catalogRefId].filter((r): r is string => !!r);
  if (mapped.length) return mapped.every((r) => admittedRefs.has(r));
  // Without local refs, a catalog-derived food cannot prove both identities are admitted.
  const entry = snapshot.foods[food.id];
  return food.catalogFoodId === undefined && entry?.source === "favored" && entry.userRefId !== null && admittedRefs.has(entry.userRefId);
}

const localAvoidFamilies = (foods: Readonly<Record<string, Food>> | readonly Food[]) =>
  new Set(((Array.isArray(foods) ? foods : Object.values(foods)) as Food[]).filter((f) => f.status === "avoid").map((f) => baseFoodName(f.name)).filter(Boolean));

/** The bundled id of a food in the pool. Null for a food of the account. */
export const bundledIdOf = (poolId: string): string | null => universeIdOf(poolId);

function avoided(id: string, food: Food, families: ReadonlySet<string>): boolean {
  if (!families.size) return false;
  const uid = universeIdOf(id);
  const row = uid ? dbFood(uid) : undefined;
  return [food.name, ...(row ? universeAvoidNames(row) : [])].some((n) => { const k = baseFoodName(n); return k.length > 0 && families.has(k); });
}

export function livePool(open: Pick<OpenWorldInputs, "foods">, foods: Readonly<Record<string, Food>>): Record<string, Food> {
  const families = localAvoidFamilies(foods);
  return Object.fromEntries(Object.entries(open.foods).filter(([id, food]) => (universeIdOf(id) !== null || foods[id]?.status === "eats") && !avoided(id, food, families)));
}

export function openWorldInputs(snapshot: MealSnapshotV3, foods: Readonly<Record<string, Food>> | readonly Food[], refs: LocalRefs = {}): OpenWorldInputs {
  const admittedRefs = new Set(snapshot.admittedRefIds);
  const byRef = indexByRef(snapshot.foods, (e) => e.source === "favored");
  const list = (Array.isArray(foods) ? [...foods] : Object.values(foods)) as Food[];
  const families = localAvoidFamilies(list);
  const pool: Record<string, Food> = {};
  const entryOf = new Map<string, SnapshotFoodV3 | undefined>();
  for (const food of [...list].sort((a, b) => byCode(a.id, b.id))) {
    if (!admittedOwn(food, refs, snapshot, admittedRefs) || avoided(food.id, food, families)) continue;
    pool[food.id] = { ...food, perUnit: { ...food.perUnit } };
    entryOf.set(food.id, findSnapshotEntry(food, refs, snapshot.foods, byRef));
  }
  for (const id of [...snapshot.admittedUniverseIds].sort(byCode)) {
    const row = universeEntry(id)?.countable ? dbFood(id) : undefined;
    if (!row) continue;
    const poolId = universePoolId(id);
    const food: Food = { ...universeFood(row), id: poolId, status: "eats" };
    if (!avoided(poolId, food, families)) { pool[poolId] = food; entryOf.set(poolId, snapshot.foods[poolId]); }
  }
  const taste: Record<string, TasteEntry> = {};
  const history: Record<string, Partial<Record<Occasion, number>>> = {};
  const facets: Record<string, Partial<Record<Occasion, number>>> = {};
  const chips: Record<string, MealReasonChip[]> = {};
  for (const food of generationPool(pool)) {
    const entry = entryOf.get(food.id);
    if (!entry) continue;
    const key = foodKey(food);
    if (entry.z.base !== 0 || (entry.z.occasion && Object.keys(entry.z.occasion).length)) taste[key] = entry.z.occasion ? { base: entry.z.base, occasion: { ...entry.z.occasion } } : { base: entry.z.base };
    if (entry.history && Object.keys(entry.history).length) history[key] = { ...entry.history };
    if (entry.facets && Object.keys(entry.facets).length) facets[key] = { ...entry.facets };
    const own: MealReasonChip[] = [...(entry.reasons.includes("eaten") ? ["eaten_often" as const] : []), ...(entry.reasons.includes("on_list") ? ["on_list" as const] : [])];
    if (own.length) chips[food.id] = own;
  }
  const plateOk = snapshot.plateRules.includes("kosher_meat_dairy") ? (rows: readonly Food[]) => checkPlateRules(["kosher"], rows.map((r) => entryOf.get(r.id)?.plate ?? UNKNOWN_PLATE)).ok : undefined;
  return {
    accountId: snapshot.accountId, token: snapshotToken(snapshot), computedAt: snapshot.computedAt, foods: pool,
    evidence: { accountId: snapshot.accountId, computedAt: snapshot.computedAt, history, ...(Object.keys(facets).length ? { facets } : {}) },
    taste, ranking: { anchorLimit: OPEN_ANCHOR_LIMIT, ...(plateOk ? { plateOk } : {}) }, chips,
    key: JSON.stringify(["open", snapshot.accountId, snapshot.inputsHash, snapshot.rulesVersion, snapshot.evidenceVersion, snapshot.computedAt]),
  };
}

export const plateChips = (plate: Pick<Plate, "rows">, chips: Readonly<Record<string, MealReasonChip[]>>) => {
  const held = new Set(plate.rows.flatMap((row) => chips[row.food.id] ?? []));
  return REASON_CHIPS.filter((chip) => held.has(chip));
};
