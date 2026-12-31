// Open-world / Plan-sheet pool suggestion candidates; rows are already admitted so no second evidence pass runs.
import { per100gOf } from "@/lib/coach/compose-pinned";
import { itemFoodKey, sum, type ComposedItem, type ComposedMeal } from "@/lib/coach/compose";
import { fitNote, fitsTarget, NOTHING_LEFT, snackTarget, type MealMacros } from "@/lib/coach/compose-size";
import { isUntimed, mealTypeAt, resolveMealClock, type MealClockPorts } from "@/lib/coach/meal-type";
import type { SuggestInput } from "@/lib/coach/executors";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import type { OpenWorldInputs } from "@/lib/meals/open-world";
import { bestPerAnchor, ownScore, rankPlates, type Plate } from "@/lib/meals/plate";
import type { Food } from "@/lib/foods";
import { filterPlates, isShaped, lightTarget, onHandPlates, placeableRef, weighPlates, type PlateFilter, type ShapedPlates } from "@/lib/coach/suggest-shape";
import { NO_QUICK_MESSAGE } from "@/lib/plan/chips";
import { fitScore, NO_TARGET, OUT_OF_PLACE, type CandidateBuild, type SuggestionCandidate } from "@/lib/coach/suggest-candidates";
import type { SuggestPorts } from "@/lib/coach/suggest";

const MAX_CANDIDATES = 12;
const UNIVERSE_REF_BATCH = 60;
const isUniverseRow = (id: string) => id.startsWith("universe:");
type UniverseRefs = Readonly<Record<string, { foodRefId: string; catalogFoodRevisionId: number }>>;

export type PoolInputs = Pick<OpenWorldInputs, "foods"> & {
  evidence?: OpenWorldInputs["evidence"]; taste?: OpenWorldInputs["taste"]; ranking?: OpenWorldInputs["ranking"];
};

function plateToComposedMeal(
  plate: Plate, poolRefs: Readonly<Record<string, string>>, universeRefs: UniverseRefs, target: MealMacros,
  wish: string, slot: string | null, mealType: ComposedMeal["mealType"], mealClock: string | null,
): ComposedMeal {
  const items: ComposedItem[] = plate.rows.map((row) => {
    const universe = universeRefs[row.food.id];
    return {
      name: row.food.name, foodRefId: universe?.foodRefId ?? poolRefs[row.food.id] ?? row.food.id,
      catalogFoodRevisionId: universe?.catalogFoodRevisionId ?? null,
      grams: row.qty * (accountUnitGrams(row.food) ?? 1), ...per100gOf(row.food),
      macros: row.component.macros, verdict: "allowed" as const, part: row.part,
      ...itemFoodKey({ foodKey: row.component.foodKey }),
    };
  });
  const totals = sum(items);
  const fits = fitsTarget(totals, target);
  return {
    wish, slot, items, totals, target, flagged: [], fitsTarget: fits, fitNote: fits ? null : fitNote(totals, target),
    mealType, mealClock,
    allItemsOnEats: plate.rows.every((row) => row.food.status === "eats" && !isUniverseRow(row.food.id)),
  };
}

export async function buildPoolCandidates<T extends SuggestPorts & MealClockPorts>(
  input: SuggestInput, ports: T, open: PoolInputs, requested: number, cap: number | null,
  signal: AbortSignal, abortable: <V>(promise: Promise<V>, signal: AbortSignal) => Promise<V>,
): Promise<CandidateBuild | typeof NOTHING_LEFT | typeof NO_TARGET> {
  const mealClock = await abortable(resolveMealClock(input.slot, ports, signal), signal);
  const mealType = mealTypeAt(mealClock, input.kind);
  const available = await abortable(ports.target(input), signal);
  if (available === null) return NO_TARGET;
  const snack = input.kind === "snack" ? snackTarget(available, cap) : null;
  if (snack === NOTHING_LEFT) return NOTHING_LEFT;
  const shaped = isShaped(input);
  const target = shaped ? lightTarget(snack ?? available, input.sizeScale) : snack ?? available;
  const poolRefs: Readonly<Record<string, string>> = await abortable(ports.poolRefs?.(ports.userId) ?? Promise.resolve({}), signal);
  const focus = await abortable(ports.focus?.(ports.userId) ?? Promise.resolve(undefined), signal);
  const untimed = isUntimed(mealType, mealClock);
  const rank = (foods: PoolInputs["foods"] | readonly Food[]) => rankPlates({
    date: input.date ?? new Date().toISOString().slice(0, 10), slot: input.slot ?? "", occasion: mealType, untimed, target,
    foods, evidence: open.evidence, taste: open.taste,
    ...(open.ranking ? { open: open.ranking, foodWorld: "open" as const } : {}), ...(focus ? { focus } : {}),
  }).plates;
  const wish = input.wish?.trim() || input.kind;
  const baseResult = { requested, pendingSlots: undefined, hiddenUnverified: 0, interrupted: signal.aborted, openWorld: true };

  const loadUniverseRefs = (plates: readonly Plate[], soft?: boolean): Promise<UniverseRefs> => {
    const ids = [...new Set(plates.flatMap((p) => p.rows.map((r) => r.food.id)).filter(isUniverseRow))];
    const batch = soft ? ids.slice(0, UNIVERSE_REF_BATCH) : ids;
    if (!batch.length || !ports.universeRefs) return Promise.resolve({});
    const work = abortable(ports.universeRefs(ports.userId, batch), signal);
    return soft ? work.catch((e: unknown) => {
      if (e instanceof Error && e.name === "AbortError") throw e;
      console.warn("[suggest] universe refs unavailable; universe cards dropped");
      return {};
    }) : work;
  };
  if (!shaped) {
    const ranked = bestPerAnchor(rank(open.foods)).slice(0, MAX_CANDIDATES);
    const universeRefs = await loadUniverseRefs(ranked);
    const place = placeIn(ranked);
    const candidates: SuggestionCandidate[] = ranked
      .filter((p) => p.rows.every((r) => !isUniverseRow(r.food.id) || universeRefs[r.food.id]))
      .map((plate, index) => ({
        meal: plateToComposedMeal(plate, poolRefs, universeRefs, target, wish, input.slot ?? null, mealType, mealClock),
        fit: tasteFit(plate, target), index, pairing: plate.pairing, place: place(plate), near: plate.fits, jevEligible: jevEligible(plate),
      }));
    return { candidates, ...baseResult };
  }
  const filter: PlateFilter = { excludedAnchors: new Set(), noneQuick: false };
  const universeRefs = await loadUniverseRefs(rank(open.foods), true);
  const refOf = (id: string) => (isUniverseRow(id) ? universeRefs[id]?.foodRefId : poolRefs[id]);
  const placeableFoods = Object.values(open.foods).filter((food) => placeableRef(refOf(food.id)));
  const ranked = (pool: readonly Food[]) =>
    bestPerAnchor(filterPlates(rank(pool.filter((f) => placeableRef(refOf(f.id)))), input, target, filter)
      .filter((p) => p.rows.every((r) => placeableRef(refOf(r.food.id)))));
  const base: ShapedPlates = input.onHandOnly
    ? onHandPlates(placeableFoods, await abortable(ports.onHand?.(ports.userId) ?? Promise.resolve([]), signal), ranked)
    : { plates: ranked(placeableFoods) };
  const weighed = weighPlates(base.plates, input, filter, { occasion: mealType, evidence: open.evidence, taste: open.taste });
  const place = placeIn(base.plates);
  const candidates: SuggestionCandidate[] = weighed.slice(0, MAX_CANDIDATES).flatMap(({ plate, weight }, index) => {
    const meal = plateToComposedMeal(plate, poolRefs, universeRefs, target, input.plateTitles ? plate.name : wish, input.slot ?? null, mealType, mealClock);
    if (!meal.items.every((item) => placeableRef(item.foodRefId))) return [];
    const source = base.sources?.get(plate.key);
    const minutes = filter.minutes?.get(plate.key);
    return [{
      meal: { ...meal, ideaId: plate.key, ...(source ? { sourceNote: source } : {}), ...(minutes !== undefined ? { prepMinutes: minutes } : {}) },
      fit: Math.min(1, tasteFit(plate, target) * weight), index, pairing: plate.pairing, place: place(plate), near: plate.fits, jevEligible: jevEligible(plate),
    }];
  });
  const notice = (filter.noneQuick && candidates.length === 0 ? NO_QUICK_MESSAGE : undefined) ?? base.notice;
  return { candidates, ...baseResult, ...(notice ? { notice } : {}), ...(base.offer ? { offer: base.offer } : {}) };
}

/** How well a plate suits the meal, against the best one. Taste has its own place in `fit`. A food that is only late in the turn of the date is
 * still in place: each meal but one that the food is known to be wrong for (0.5 is a food the table does not have). */
const placeIn = (plates: readonly Plate[]) => {
  const worth = (plate: Plate) => ownScore(plate) / (plate.taste ?? 1), best = Math.max(...plates.map(worth));
  return (plate: Plate) => Math.max(best > 0 ? worth(plate) / best : 1, plate.affinity.score >= 0.5 ? OUT_OF_PLACE : 0);
};
const tasteFit = (plate: Plate, target: MealMacros) =>
  Math.min(1, fitScore(plate.macros, target) * Math.min(1.2, Math.max(0.7, plate.taste ?? 1)));
// Only bundled universe foods may enter Jev ranking; user food names stay local.
const jevEligible = (plate: Plate) => plate.rows.every((row) => isUniverseRow(row.food.id));
