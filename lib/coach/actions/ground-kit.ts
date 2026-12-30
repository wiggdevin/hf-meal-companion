// Shared pure grounding helpers for coach actions; blocked foods stay and are marked.
import type { FoodHit } from "@/lib/coach/executors";
import { sanitizeText } from "@/lib/coach/envelope";
import { checkItemWithMarks, allergenFacts } from "@/lib/coach/policy";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { MAX_ITEM_GRAMS, type GroundedActionItem, type GroundedNamedFood } from "@/lib/coach/actions/fields";
import type { GroundActionPorts, GroundKit, GroundOutcome } from "@/lib/coach/actions/spec";
import { headOf, portionBand, sidePartOf } from "@/lib/coach/portion-bands";
import { catalogNutritionGaps } from "@/lib/plan/catalog-component";
import { macroKcal } from "@/lib/scaling";

export const clarify = <A>(...text: string[]): GroundOutcome<A> => ({ clarifications: text });
export const act = <A>(build: (actionId: string) => A): GroundOutcome<A> => ({ clarifications: [], action: build });
export const clarification = (name: string) => `I could not find "${sanitizeText(name)}" — what should I log it as?`;
export const flagged = (items: GroundedNamedFood[]) => items.filter((i) => i.verdict === "blocked").map((i) => i.name);
export const passThrough = <I extends object>(input: I) => act((actionId) => ({ ...input, actionId, flagged: [] as string[] }));

const NOT_FOUND = { notFound: true } as const;
const USUAL_SERVING_MAX_KCAL = 400;
const DISH_MAX_KCAL = 600;
const DISH_MAX_KCAL_PER_100G = 500;
const CONCENTRATE = /\b(powder|mix|dried|dry|concentrate|instant)\b/i;
const CONCENTRATE_PORTIONS = 5;
/** A cup of these is no usual serving, and neither is any other amount: only the person knows. */
const SWEETENER = /\b(?:sugars?|honey|syrups?)$/;
const RAW = /\b(?:raw|uncooked)\b/i;
/** "Dry roasted" nuts are no concentrate. */
const concentrated = (name: string) => CONCENTRATE.test(name.replace(/\bdry[- ]roasted\b/i, ""));

export async function groundNamedFood(
  userId: string, name: string, itemGrams: number | null, profile: ConstraintProfile,
  ports: GroundActionPorts, known?: FoodHit,
): Promise<GroundedNamedFood | null> {
  const hit = known ?? (await ports.searchFoods(userId, name, 1))[0];
  if (!hit || hit.foodRefId === null) return null;
  const verdict = checkItemWithMarks({
    foodRefId: hit.foodRefId, name, grams: itemGrams, allergenTags: hit.allergenTags ?? null,
    ...allergenFacts(hit), category: hit.category ?? null, rowRead: hit.rowRead,
    onEatsList: hit.prefStatus === "eats", onAvoidList: hit.prefStatus === "avoid",
  }, profile);
  // The search knows blocks that this check cannot see, such as a diet choice from the setup.
  const judged = hit.blocked ? { verdict: "blocked" as const } : verdict;
  return {
    name, foodRefId: hit.foodRefId, catalogFoodRevisionId: hit.catalogFoodRevisionId ?? null,
    kcalPer100g: hit.kcalPer100g, proteinPer100g: hit.proteinPer100g ?? null,
    carbsPer100g: hit.carbsPer100g ?? null, fatPer100g: hit.fatPer100g ?? null,
    verdict: judged.verdict, ...("marks" in judged ? { marks: judged.marks } : {}),
  };
}

type Energy = Pick<FoodHit, "kcalPer100g" | "proteinPer100g" | "carbsPer100g" | "fatPer100g">;
/** A label can name the macros without the energy. */
const kcalPer100g = (hit: Energy) => hit.kcalPer100g ?? macroKcal({ protein: hit.proteinPer100g ?? 0, carbs: hit.carbsPer100g ?? 0, fat: hit.fatPer100g ?? 0 });
export function usualServing(hit: Pick<FoodHit, "name"> & Energy): number {
  const band = portionBand(hit.name, sidePartOf(hit.name) ?? "anchor");
  const kcal = kcalPer100g(hit);
  const cap = kcal > 0 ? (USUAL_SERVING_MAX_KCAL * 100) / kcal : Infinity;
  const rounded = cap < band.typical ? Math.floor(cap / band.step) * band.step : Math.round(band.typical / band.step) * band.step;
  return Math.max(band.step, rounded);
}

/** A cup is a household portion of butter, of almonds and of cheese too, but nobody eats one. A slice of pecan pie is no handful of
 * pecans: only a food that is no side, such as a dish, may pass its usual range. */
const fitsServing = (hit: FoodHit, grams: number) => {
  const side = sidePartOf(hit.name);
  return grams > 0 && grams <= MAX_ITEM_GRAMS && (grams <= portionBand(hit.name, side ?? "anchor").max
    || (side === null && kcalPer100g(hit) <= DISH_MAX_KCAL_PER_100G && kcalPer100g(hit) * grams <= DISH_MAX_KCAL * 100));
};

/** Raw and cooked, or powder and drink, differ in energy. A portion of one is no portion of the other. */
const samePreparation = (hit: FoodHit, other: FoodHit) => Math.abs(kcalPer100g(hit) - kcalPer100g(other)) <= kcalPer100g(hit) * 0.2;

function concentrateQuestion(hit: FoodHit, grams: number): string | null {
  const portion = hit.portionGrams ?? 0;
  if (portion <= 0 || !CONCENTRATE.test(hit.name) || grams <= portion * CONCENTRATE_PORTIONS) return null;
  const cleaned = hit.portionLabel ? sanitizeText(hit.portionLabel).replace(/\s+\d{3,}\s*$/, "").trim() : "";
  const label = cleaned && !/^\d+$/.test(cleaned) ? `${cleaned} (${portion} g)` : `${portion} g`;
  return `${grams} g of ${sanitizeText(hit.name)} is ${Math.round(grams / portion)} portions of ${label} — how much of it, or which ingredients make the shake?`;
}

async function groundItem(
  userId: string, item: { name: string; grams?: number }, profile: ConstraintProfile, ports: GroundActionPorts, logged: boolean,
): Promise<GroundedActionItem | { question: string } | typeof NOT_FOUND> {
  // A meal of a plan takes a match of the top 3 that has a household portion, and records and checks that one. The best hit is the
  // food, with its own allergens and marks, for a meal log, one food added to a slot or a recipe (`logged`), for the person's own
  // food, and when it is blocked: a blocked food is never swapped for another. Without grams it takes its household portion, or else
  // the one of another hit with the same preparation. A concentrate borrows none.
  const usable = (await ports.searchFoods(userId, item.name, item.grams === undefined ? 3 : 1)).filter((r) => r.foodRefId !== null);
  const first = usable[0], own = first?.catalogFoodRevisionId === null;
  const blocked = first && (await groundNamedFood(userId, item.name, null, profile, ports, first))?.verdict === "blocked";
  const keepsFirst = logged || own || blocked;
  const sized = item.grams === undefined && first ? usable.find((r) => !keepsFirst ? (r.portionGrams ?? 0) > 0
    : fitsServing(first, r.portionGrams ?? 0) && (r === first || (!concentrated(first.name) && samePreparation(first, r)))) : first;
  let hit = keepsFirst ? first && { ...first, portionGrams: sized?.portionGrams ?? null, portionLabel: sized?.portionLabel ?? null } : sized ?? first;
  if (!hit || hit.foodRefId === null) return NOT_FOUND;
  // The food stays the one that was picked. Only a portion that is far too much of it (a cup of butter) is dropped.
  if (item.grams === undefined && !keepsFirst && (hit.portionGrams ?? 0) > 0 && !fitsServing(hit, hit.portionGrams!)) {
    hit = { ...hit, portionGrams: null, portionLabel: null };
  }
  if (item.grams === undefined && own && catalogNutritionGaps({
    energy_kcal: hit.kcalPer100g, protein: hit.proteinPer100g, carbohydrate: hit.carbsPer100g, fat_total: hit.fatPer100g }).length > 0) {
    return { question: `Your saved "${sanitizeText(item.name)}" is missing some nutrition facts — what should I log it as?` };
  }
  const hasPortion = (hit.portionGrams ?? 0) > 0;
  // A raw food beside a portioned row of another preparation: a usual serving of the raw one could be twice what was eaten.
  const whichWasWeighed = !sized && RAW.test(hit.name) && usable.some((r) => (r.portionGrams ?? 0) > 0 && !samePreparation(first, r));
  const noServing = !hasPortion && (concentrated(hit.name) || usable.some((r) => (r.portionGrams ?? 0) > MAX_ITEM_GRAMS));
  if (item.grams === undefined && (whichWasWeighed || SWEETENER.test(headOf(hit.name.toLowerCase())) || noServing)) {
    return { question: `How much ${sanitizeText(hit.name)}?` };
  }
  const itemGrams = item.grams ?? (hasPortion ? hit.portionGrams! : usualServing(hit));
  const implausible = concentrateQuestion(hit, itemGrams);
  if (implausible) return { question: implausible };
  const grounded = await groundNamedFood(userId, item.name, itemGrams, profile, ports, hit);
  return grounded ? { ...grounded, grams: itemGrams } : NOT_FOUND;
}

export async function groundItems(
  kit: GroundKit, sourceItems: { name: string; grams?: number }[], logged = false,
): Promise<{ items: GroundedActionItem[] } | { missing: string[] }> {
  const grounded = (await Promise.allSettled(sourceItems.map((item) => groundItem(kit.userId, item, kit.profile, kit.ports, logged))))
    .map((r) => { if (r.status === "rejected") throw r.reason; return r.value; });
  const missing = grounded.flatMap((item, i) =>
    "notFound" in item ? [clarification(sourceItems[i].name)] : "question" in item ? [item.question] : []);
  return missing.length ? { missing } : { items: grounded as GroundedActionItem[] };
}

export async function knownEntry(kit: GroundKit, entryId: string): Promise<{ what: string } | { clarification: string }> {
  const entries = kit.knownEntries();
  if (entries === null) return { clarification: "I could not check your entries just now — try that again in a moment." };
  const what = (await entries).get(entryId);
  return what === undefined ? { clarification: "I could not find that entry — which one do you mean?" } : { what };
}
