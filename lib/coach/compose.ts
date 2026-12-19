import type { FoodHit } from "@/lib/coach/executors";
import { pickComplement } from "@/lib/coach/compose-complement";
import { flaggedNames, hitToComposedItem, hitVerdict, isEatsRow, itemFoodKey, POUCH, sumMacros, usableHit } from "@/lib/coach/compose-item";
import { composeDirectPlate } from "@/lib/coach/compose-pinned";
import { cappedComplement, coveredMacros, fitNote, fitsTarget, missingMacro, sizeItems, type MealMacros } from "@/lib/coach/compose-size";
import { wishTerms, wishTermsOverCap } from "@/lib/coach/compose-terms";
import type { MealType } from "@/lib/coach/meal-type";
import type { Part } from "@/lib/coach/portion-bands";
import type { Food } from "@/lib/foods";
import { parseOccasionPhrase } from "@/lib/meals/occasion-phrase";
import type { OpenWorldInputs } from "@/lib/meals/open-world";
import type { FocusRanking } from "@/lib/meals/plate";
import type { MealReasonChip } from "@/lib/meals/reason-chips";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import type { Provenance } from "@/lib/types";

export { clampMealTarget, NOTHING_LEFT, snackTarget } from "@/lib/coach/compose-size";
export { MAX_TERMS, wishTerms, wishTermsOverCap } from "@/lib/coach/compose-terms";
export { COMPLEMENT_TRIES, complementOrder, fillsRole, pickComplement } from "@/lib/coach/compose-complement";
export { itemFoodKey, isEatsRow, POUCH, sumMacros as sum };

export type ComposedItem = {
  name: string; foodRefId: string; catalogFoodRevisionId: number | null; grams: number;
  kcalPer100g: number | null; proteinPer100g: number | null; carbsPer100g: number | null; fatPer100g: number | null;
  macros: MealMacros; verdict: "allowed" | "blocked" | "unverified";
  insteadOf?: string; addedFor?: "fat" | "carbs"; part?: Part; foodKey?: string;
};
export type ComposedMeal = {
  wish: string; slot: string | null; items: ComposedItem[]; totals: MealMacros; target: MealMacros;
  flagged: string[]; fitsTarget: boolean; fitNote?: string | null;
  incomplete?: { reason: string }; reasons?: MealReasonChip[];
  leftOut?: { term: string; why: "over_limit" | "not_found" }[];
  rankNote?: string | null; ideaId?: string; sourceNote?: string; prepMinutes?: number;
  shortfallNote?: string | null; anchorProtein?: string; allItemsOnEats?: boolean;
  pendingSlots?: { slot: string; label: string }[]; refusals?: string[];
  mealType?: MealType; mealClock?: string | null; pairing?: number; provenance?: Provenance;
};
export type ComposePorts = {
  searchFoods: (userId: string, query: string, limit: number, signal?: AbortSignal) => Promise<FoodHit[]>;
  eatsNames?: (userId: string) => Promise<string[]>;
  pool?: (userId: string) => Promise<Readonly<Record<string, Food>>>;
  openWorld?: (userId: string) => Promise<OpenWorldInputs | null>;
  poolRefs?: (userId: string) => Promise<Readonly<Record<string, string>>>;
  universeRefs?: (userId: string, poolIds: readonly string[]) => Promise<Readonly<Record<string, { foodRefId: string; catalogFoodRevisionId: number }>>>;
  focus?: (userId: string, date?: string) => Promise<FocusRanking | undefined>;
};
const EATS_ALIASES: Record<string, string[]> = {
  wrap: ["tortilla", "wrap", "flatbread"], tortilla: ["tortilla", "wrap"],
  jerky: ["jerky"], yogurt: ["yogurt", "yoghurt"], oil: ["oil"], rice: ["rice"],
};
export function eatsMatch(term: string, eats: string[]): string | null {
  const needles = EATS_ALIASES[term.toLowerCase()] ?? [term.toLowerCase()];
  const hits = eats.filter((name) => needles.some((needle) => name.toLowerCase().includes(needle)));
  return hits.length === 0 ? null : hits.sort((a, b) => b.length - a.length)[0];
}

/** Direct wishes run on `rankPinnedPlates`; suggestion fillers keep the greedy complement path. */
export async function composeMeal(
  userId: string,
  args: { wish: string; slot?: string | null; target: MealMacros; anchorProtein?: string; exclude?: string[]; fillTarget?: boolean; date?: string; slotClock?: string | null },
  profile: ConstraintProfile, ports: ComposePorts,
): Promise<ComposedMeal> {
  const optioned = args.anchorProtein !== undefined || args.exclude !== undefined, isDirect = !optioned;
  const occasionPhrase = isDirect ? parseOccasionPhrase(args.wish) : { occasion: null, rest: args.wish };
  const leftOut: NonNullable<ComposedMeal["leftOut"]> = isDirect ? wishTermsOverCap(occasionPhrase.rest).map((term) => ({ term, why: "over_limit" as const })) : [];
  const eats = (await ports.eatsNames?.(userId)) ?? [], chosen: { hit: FoodHit; insteadOf?: string }[] = [];
  const excluded = new Set((args.exclude ?? []).map((n) => n.toLowerCase())), selected = new Set<string>();
  const verdictOf = (hit: FoodHit, grams: number | null = null) => hitVerdict(hit, profile, grams);
  // Direct wishes keep Avoid rows visible until the recipe gate names the refusal.
  const usable = (hit: FoodHit) => usableHit(hit, isDirect) && (!optioned || !excluded.has(hit.name.toLowerCase()));
  if (args.anchorProtein) {
    const hits = (await ports.searchFoods(userId, args.anchorProtein, 3)).filter(usable);
    const anchor = hits.find((h) => verdictOf(h) !== "blocked") ?? hits[0];
    if (anchor) { chosen.push({ hit: anchor }); selected.add(anchor.name.toLowerCase()); }
  }
  for (const term of wishTerms(occasionPhrase.rest)) {
    const own = eatsMatch(term, eats);
    const fromEats = own === null ? [] : (await ports.searchFoods(userId, own, 3)).filter(usable);
    const searched = fromEats.length > 0 ? fromEats : (await ports.searchFoods(userId, term, 3)).filter(usable);
    if (searched.length === 0) { if (isDirect) leftOut.push({ term, why: "not_found" }); continue; }
    const hits = own === null ? searched : [...searched].sort((a, b) => Number(isEatsRow(b, own)) - Number(isEatsRow(a, own)));
    const clean = hits.find((h) => verdictOf(h) !== "blocked"), hit = clean ?? hits[0];
    if (optioned && selected.has(hit.name.toLowerCase())) continue;
    chosen.push(clean && clean !== hits[0] ? { hit: clean, insteadOf: hits[0].name } : { hit });
    if (optioned) selected.add(hit.name.toLowerCase());
  }
  if (isDirect) {
    const direct = await composeDirectPlate(userId, args, occasionPhrase, chosen, eats, ports, verdictOf);
    return leftOut.length > 0 ? { ...direct, leftOut } : direct;
  }
  const grams = sizeItems(chosen, args.target);
  const items: ComposedItem[] = chosen.map(({ hit, insteadOf }, i) => hitToComposedItem(hit, grams[i], verdictOf(hit, grams[i]), insteadOf ? { insteadOf } : {}));
  for (let added = 0; added < (args.fillTarget ? 3 : 1); added += 1) {
    const carried = sumMacros(items), need = items.length > 0 ? missingMacro(carried, args.target) : null;
    if (need === null) break;
    const used = new Set([...items.map((item) => item.name.toLowerCase()), ...(optioned ? excluded : [])]);
    const complement = await pickComplement(userId, need, eats, used, coveredMacros(carried, args.target), profile, ports, args.fillTarget === true);
    if (!complement) break;
    const gap = need === "fat" ? args.target.fat - carried.fat : args.target.carbs - carried.carbs;
    const density = (need === "fat" ? complement.fatPer100g : complement.carbsPer100g) ?? 0;
    const g = cappedComplement(complement, density <= 0 ? 100 : (gap / density) * 100);
    items.push(hitToComposedItem(complement, g, verdictOf(complement, g), { addedFor: need }));
  }
  const totals = sumMacros(items), fits = items.length > 0 && fitsTarget(totals, args.target);
  return {
    wish: args.wish, slot: args.slot ?? null, items, totals, target: args.target,
    flagged: flaggedNames(items), fitsTarget: fits, fitNote: fits || items.length === 0 ? null : fitNote(totals, args.target),
    ...(args.anchorProtein ? { anchorProtein: args.anchorProtein } : {}),
  };
}
