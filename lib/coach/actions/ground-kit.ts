// Shared pure grounding helpers for coach actions; blocked foods stay and are marked.
import type { FoodHit } from "@/lib/coach/executors";
import { sanitizeText } from "@/lib/coach/envelope";
import { checkItemWithMarks, allergenFacts } from "@/lib/coach/policy";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import type { GroundedActionItem, GroundedNamedFood } from "@/lib/coach/actions/fields";
import type { GroundActionPorts, GroundKit, GroundOutcome } from "@/lib/coach/actions/spec";
import { portionBand, sidePartOf } from "@/lib/coach/portion-bands";
import { catalogNutritionGaps } from "@/lib/plan/catalog-component";

export const clarify = <A>(...text: string[]): GroundOutcome<A> => ({ clarifications: text });
export const act = <A>(build: (actionId: string) => A): GroundOutcome<A> => ({ clarifications: [], action: build });
export const clarification = (name: string) => `I could not find "${sanitizeText(name)}" — what should I log it as?`;
export const flagged = (items: GroundedNamedFood[]) => items.filter((i) => i.verdict === "blocked").map((i) => i.name);
export const passThrough = <I extends object>(input: I) => act((actionId) => ({ ...input, actionId, flagged: [] as string[] }));

const NOT_FOUND = { notFound: true } as const;
const USUAL_SERVING_MAX_KCAL = 400;
const CONCENTRATE = /\b(powder|mix|dried|dry|concentrate|instant)\b/i;
const CONCENTRATE_PORTIONS = 5;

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
  return {
    name, foodRefId: hit.foodRefId, catalogFoodRevisionId: hit.catalogFoodRevisionId ?? null,
    kcalPer100g: hit.kcalPer100g, proteinPer100g: hit.proteinPer100g ?? null,
    carbsPer100g: hit.carbsPer100g ?? null, fatPer100g: hit.fatPer100g ?? null,
    verdict: verdict.verdict, ...("marks" in verdict ? { marks: verdict.marks } : {}),
  };
}

export function usualServing(hit: Pick<FoodHit, "name" | "kcalPer100g">): number {
  const band = portionBand(hit.name, sidePartOf(hit.name) ?? "anchor");
  const kcal = hit.kcalPer100g ?? 0;
  const cap = kcal > 0 ? (USUAL_SERVING_MAX_KCAL * 100) / kcal : Infinity;
  const rounded = cap < band.typical ? Math.floor(cap / band.step) * band.step : Math.round(band.typical / band.step) * band.step;
  return Math.max(band.step, rounded);
}

function concentrateQuestion(hit: FoodHit, grams: number): string | null {
  const portion = hit.portionGrams ?? 0;
  if (portion <= 0 || !CONCENTRATE.test(hit.name) || grams <= portion * CONCENTRATE_PORTIONS) return null;
  const cleaned = hit.portionLabel ? sanitizeText(hit.portionLabel).replace(/\s+\d{3,}\s*$/, "").trim() : "";
  const label = cleaned && !/^\d+$/.test(cleaned) ? `${cleaned} (${portion} g)` : `${portion} g`;
  return `${grams} g of ${sanitizeText(hit.name)} is ${Math.round(grams / portion)} portions of ${label} — how much of it, or which ingredients make the shake?`;
}

async function groundItem(
  userId: string, item: { name: string; grams?: number }, profile: ConstraintProfile, ports: GroundActionPorts,
): Promise<GroundedActionItem | { question: string } | typeof NOT_FOUND> {
  // Without grams, scan top 3 hits so a row with a household portion wins over one without. The person's own food comes first
  // (no catalog revision) and always stays, because its allergens count. It has no portion, so it takes the one found here.
  const usable = (await ports.searchFoods(userId, item.name, item.grams === undefined ? 3 : 1)).filter((r) => r.foodRefId !== null);
  const sized = item.grams === undefined ? usable.find((r) => (r.portionGrams ?? 0) > 0) : undefined, own = usable[0]?.catalogFoodRevisionId === null;
  const hit = own ? { ...usable[0], portionGrams: sized?.portionGrams ?? null, portionLabel: sized?.portionLabel ?? null } : sized ?? usable[0];
  if (!hit || hit.foodRefId === null) return NOT_FOUND;
  if (item.grams === undefined && own && catalogNutritionGaps({
    energy_kcal: hit.kcalPer100g, protein: hit.proteinPer100g, carbohydrate: hit.carbsPer100g, fat_total: hit.fatPer100g }).length > 0) {
    return { question: `Your saved "${sanitizeText(item.name)}" is missing some nutrition facts — what should I log it as?` };
  }
  const hasPortion = (hit.portionGrams ?? 0) > 0;
  if (item.grams === undefined && !hasPortion && CONCENTRATE.test(hit.name)) {
    return { question: `How much ${sanitizeText(hit.name)}?` };
  }
  const itemGrams = item.grams ?? (hasPortion ? hit.portionGrams! : usualServing(hit));
  const implausible = concentrateQuestion(hit, itemGrams);
  if (implausible) return { question: implausible };
  const grounded = await groundNamedFood(userId, item.name, itemGrams, profile, ports, hit);
  return grounded ? { ...grounded, grams: itemGrams } : NOT_FOUND;
}

export async function groundItems(
  kit: GroundKit, sourceItems: { name: string; grams?: number }[],
): Promise<{ items: GroundedActionItem[] } | { missing: string[] }> {
  const grounded = (await Promise.allSettled(sourceItems.map((item) => groundItem(kit.userId, item, kit.profile, kit.ports))))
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
