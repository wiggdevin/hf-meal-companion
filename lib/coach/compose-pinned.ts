import type { FoodHit } from "@/lib/coach/executors";
import type { ComposedItem, ComposedMeal, ComposePorts } from "@/lib/coach/compose";
import { emptyMeal, flaggedNames, hitToComposedItem, isEatsRow, POUCH, sumMacros, ZERO_MACROS } from "@/lib/coach/compose-item";
import { fitNote, fitsTarget, type MealMacros } from "@/lib/coach/compose-size";
import type { Verdict } from "@/lib/coach/policy";
import type { Food } from "@/lib/foods";
import { inferFoodRole } from "@/lib/foods/role";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { macroKcal } from "@/lib/scaling";
import { rankPinnedPlates, SMALL_SNACK_KCAL, type PlateInput } from "@/lib/meals/plate";
import { partsOf } from "@/lib/meals/parts";
import { shownReasonChips, type MealReasonChip } from "@/lib/meals/reason-chips";
import { isUntimed, occasionAt, type Occasion } from "@/lib/meals/occasion";
import type { parseOccasionPhrase } from "@/lib/meals/occasion-phrase";

function hitToFood(hit: FoodHit): Food {
  const perUnit = { protein: (hit.proteinPer100g ?? 0) / 100, carbs: (hit.carbsPer100g ?? 0) / 100, fat: (hit.fatPer100g ?? 0) / 100 };
  const unknown = hit.kcalPer100g == null && hit.proteinPer100g == null && hit.carbsPer100g == null && hit.fatPer100g == null;
  const id = hit.foodKey?.startsWith("catalog:") ? hit.foodKey : (hit.foodRefId as string);
  return {
    id, name: hit.name, role: inferFoodRole(hit.name, perUnit), unit: "g", perUnit,
    status: hit.prefStatus === "eats" ? "eats" : hit.prefStatus === "avoid" ? "avoid" : "neutral",
    updatedAt: "1970-01-01", ...(unknown ? { nutritionUnknown: true as const } : {}),
  };
}
export function per100gOf(food: Food): Pick<ComposedItem, "kcalPer100g" | "proteinPer100g" | "carbsPer100g" | "fatPer100g"> {
  const gramsPerUnit = food.nutritionUnknown ? null : accountUnitGrams(food);
  if (!gramsPerUnit) return { kcalPer100g: null, proteinPer100g: null, carbsPer100g: null, fatPer100g: null };
  const scale = 100 / gramsPerUnit;
  return { kcalPer100g: macroKcal(food.perUnit) * scale, proteinPer100g: food.perUnit.protein * scale, carbsPer100g: food.perUnit.carbs * scale, fatPer100g: food.perUnit.fat * scale };
}
async function defaultPool(userId: string, eats: readonly string[], ports: ComposePorts): Promise<Record<string, Food>> {
  const pool: Record<string, Food> = {};
  for (const name of eats) {
    const own = (await ports.searchFoods(userId, name, 1)).find((hit) => isEatsRow(hit, name) && !POUCH.test(hit.name));
    if (own) { const food = hitToFood(own); pool[food.id] = food; }
  }
  return pool;
}

/** Direct-wish branch: pins named foods into `rankPinnedPlates` instead of greedy filling. */
export async function composeDirectPlate(
  userId: string, args: { wish: string; slot?: string | null; target: MealMacros; date?: string; slotClock?: string | null },
  occasionPhrase: ReturnType<typeof parseOccasionPhrase>, chosen: { hit: FoodHit; insteadOf?: string }[],
  eats: readonly string[], ports: ComposePorts, verdictOf: (hit: FoodHit) => Verdict["verdict"],
): Promise<ComposedMeal> {
  if (chosen.length === 0) return emptyMeal(args.wish, args.slot, args.target);
  const pinnedById = new Map<string, { hit: FoodHit; insteadOf?: string }>();
  for (const entry of chosen) { const id = hitToFood(entry.hit).id; if (!pinnedById.has(id)) pinnedById.set(id, entry); }
  const pinned = [...pinnedById.values()].map(({ hit }) => hitToFood(hit));
  let occasion: Occasion = occasionPhrase.occasion ?? occasionAt(args.slotClock, { slot: args.slot ?? undefined });
  if (occasionPhrase.occasion === null && args.slotClock == null && !args.slot && args.target.kcal <= SMALL_SNACK_KCAL && pinned.length >= 2
    && pinned.every((f) => { const p = partsOf(f); return p.includes("fruit") || p.includes("fat"); })
    && pinned.some((f) => partsOf(f).includes("fruit")) && pinned.some((f) => partsOf(f).includes("fat"))) occasion = "snack";
  const pool = ports.pool ? await ports.pool(userId) : await defaultPool(userId, eats, ports);
  const open = (await ports.openWorld?.(userId)) ?? null, poolRefs = (await ports.poolRefs?.(userId)) ?? {};
  const date = args.date ?? new Date().toISOString().slice(0, 10), focus = await ports.focus?.(userId, date);
  const input: PlateInput = {
    date, slot: args.slot ?? "", occasion, untimed: isUntimed(occasion, args.slotClock), target: args.target,
    foods: open ? open.foods : pool, ...(open ? { evidence: open.evidence, taste: open.taste, open: open.ranking } : {}), ...(focus ? { focus } : {}),
  };
  const ranking = rankPinnedPlates(input, pinned);
  const reasonsOf = (ids: string[]): { reasons?: MealReasonChip[] } => {
    const reasons = open ? shownReasonChips(ids.flatMap((id) => open.chips[id] ?? [])) : [];
    return reasons.length ? { reasons } : {};
  };
  const best = ranking.plates[0];
  const universeRows = best ? best.rows.map((r) => r.food.id).filter((id) => !pinnedById.has(id) && id.startsWith("universe:")) : [];
  const universeRefs = universeRows.length > 0 && ports.universeRefs ? await ports.universeRefs(userId, universeRows) : {};
  const unresolved = universeRows.find((id) => !universeRefs[id]);
  if (!best || unresolved) {
    const items = [...pinnedById.values()].map(({ hit, insteadOf }) => hitToComposedItem(hit, 0, verdictOf(hit), insteadOf ? { insteadOf } : {}, ZERO_MACROS));
    return emptyMeal(args.wish, args.slot, args.target, {
      items, flagged: flaggedNames(items),
      incomplete: { reason: !best ? ranking.shortage?.reason ?? "No coherent plate holds every named food"
        : `I couldn't look up ${best.rows.find((r) => r.food.id === unresolved)?.food.name ?? "one of the foods"} right now. Try again in a moment` },
      ...reasonsOf(pinned.map((f) => f.id)),
    });
  }
  const items: ComposedItem[] = best.rows.map((row) => {
    const grams = row.qty * (accountUnitGrams(row.food) ?? 1), named = pinnedById.get(row.food.id);
    if (named) return hitToComposedItem(named.hit, grams, verdictOf(named.hit), { ...(named.insteadOf ? { insteadOf: named.insteadOf } : {}), part: row.part }, row.component.macros);
    const universe = universeRefs[row.food.id];
    return {
      name: row.food.name, foodRefId: universe?.foodRefId ?? poolRefs[row.food.id] ?? row.food.id,
      catalogFoodRevisionId: universe?.catalogFoodRevisionId ?? null, grams, ...per100gOf(row.food),
      macros: row.component.macros, verdict: "allowed" as const, part: row.part, ...(row.component.foodKey ? { foodKey: row.component.foodKey } : {}),
    };
  });
  const totals = sumMacros(items), fits = fitsTarget(totals, args.target);
  return {
    wish: args.wish, slot: args.slot ?? null, items, totals, target: args.target,
    flagged: flaggedNames(items), fitsTarget: fits, fitNote: fits ? null : fitNote(totals, args.target),
    mealType: occasion, mealClock: args.slotClock ?? null, ...reasonsOf(best.rows.map((r) => r.food.id)),
  };
}
