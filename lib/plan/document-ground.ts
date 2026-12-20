/** Grounds matched document-meal foods and enforces full account plan policy. Port-driven, pure. */
import type { GroundedActionItem } from "@/lib/coach/actions/fields";
import { groundNamedFood } from "@/lib/coach/actions/ground-kit";
import type { FoodHit } from "@/lib/coach/executors";
import { judgePlanFood, type PlanEvidencePort } from "@/lib/coach/plan-item-policy";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { isWeightUnit, labelHasMeasure, leadingNumber, parseAmount, type ParsedAmount } from "@/lib/plan/document-clean";
import type { DocumentFood, DocumentMeal, LeftOutFood } from "@/lib/plan/document-types";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import type { Macros } from "@/lib/types";

const CONCENTRATE = /\b(powder|mix|dried|dry|concentrate|instant)\b/i;
const AMOUNT_UNITS = /^(ml|millilitres?|milliliters?|l|litres?|liters?)$/;
export type DocumentGroundPorts = { searchFoods: (userId: string, query: string, limit: number) => Promise<FoodHit[]>; evidence?: PlanEvidencePort };

export function labelQuantity(label: string, measured: boolean): number {
  const text = label.trim().toLowerCase().replace(/(\d)([a-z])/g, "$1 $2");
  const read = leadingNumber(text);
  if (!read) return 1;
  const unit = text.slice(read.length).trim().match(/^[a-z]*/)?.[0] ?? "";
  return isWeightUnit(unit) || (!measured && AMOUNT_UNITS.test(unit)) ? 1 : read.value > 0 ? read.value : 1;
}

function sized(hits: FoodHit[], amount: ParsedAmount): { hit: FoodHit; grams: number } | { reason: string } {
  const usable = hits.filter((r) => r.foodRefId !== null);
  if (!usable.length) return { reason: "Not found in the food list" };
  if ("grams" in amount) return { hit: usable[0], grams: amount.grams };
  const hit = usable.find((r) => (r.portionGrams ?? 0) > 0 && (!("measure" in amount) || labelHasMeasure(r.portionLabel ?? "", amount.measure)));
  if (!hit) return { reason: "measure" in amount ? "No gram weight for that amount" : "No amount given and no usual portion" };
  return { hit, grams: Math.round((hit.portionGrams ?? 0) * amount.count / labelQuantity(hit.portionLabel ?? "", "measure" in amount)) };
}

async function groundFood(userId: string, food: DocumentFood, profile: ConstraintProfile, ports: DocumentGroundPorts): Promise<GroundedActionItem | LeftOutFood> {
  const leave = (reason: string): LeftOutFood => ({ name: food.name, amount: food.amount, reason });
  const amount = food.amountUnreadable ? null : parseAmount(food.amount);
  if (!amount) return leave("Couldn’t read the amount");
  const pick = sized(await ports.searchFoods(userId, food.name, "grams" in amount ? 1 : 3), amount);
  if ("reason" in pick) return leave(pick.reason);
  if (pick.grams <= 0 || pick.grams > 2000) return leave("The amount is out of range");
  if ((pick.hit.portionGrams ?? 0) > 0 && CONCENTRATE.test(pick.hit.name) && pick.grams > pick.hit.portionGrams! * 5) return leave("That amount looks like a drink, not the powder");
  const grounded = await groundNamedFood(userId, food.name, pick.grams, profile, { searchFoods: ports.searchFoods, newActionId: () => "" }, pick.hit);
  return grounded ? { ...grounded, grams: pick.grams } : leave("Not found in the food list");
}

export function itemTotals(items: readonly GroundedActionItem[]): Macros {
  const sum = (pick: (i: GroundedActionItem) => number | null) => Math.round(items.reduce((t, i) => t + ((pick(i) ?? 0) * i.grams) / 100, 0));
  return { kcal: sum((i) => i.kcalPer100g), protein: sum((i) => i.proteinPer100g), carbs: sum((i) => i.carbsPer100g), fat: sum((i) => i.fatPer100g) };
}

export async function groundDocumentMeal(userId: string, meal: DocumentMeal, profile: ConstraintProfile, ports: DocumentGroundPorts) {
  const grounded = await Promise.all(meal.foods.map((f) => groundFood(userId, f, profile, ports)));
  const found = grounded.filter((r): r is GroundedActionItem => !("reason" in r));
  const evidence = !found.length ? null : await (ports.evidence ?? loadSuggestionEvidence)(userId, found, { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) });
  const items: GroundedActionItem[] = [];
  const left: LeftOutFood[] = [];
  for (const [index, result] of grounded.entries()) {
    if ("reason" in result) { left.push(result); continue; }
    const verdict = evidence ? judgePlanFood(result, evidence, profile).verdict : "allowed";
    const reason = verdict === "blocked" ? "Off your food rules" : verdict === "allowed" ? null : "Couldn’t confirm it against your food rules";
    if (reason !== null) left.push({ ...meal.foods[index], reason });
    else if (items.length < 8) items.push(result);
    else left.push({ ...meal.foods[index], reason: "Only 8 foods fit one meal" });
  }
  return { items, left };
}
