import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { IngredientIdentity, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { recipeServingFit, suggestedServingFraction } from "@/lib/recipes/adapt";
import { occasionFit } from "@/lib/recipes/occasion";
import type { Occasion } from "@/lib/meals/occasion";
import { recipeTasteTerm, type RecipeTaste } from "@/lib/recipes/taste-join";
import { aggregateShopping, identityKey, isPantryStockFresh, packageBuyGrams, pantryAsOfDate, type AggregateOptions, type RecipeUse, type ShoppingAggregation } from "@/lib/shopping/aggregate";
import { dinersForSlot, type MealPeopleKey } from "@/lib/shopping/diners";
import { PANTRY_BOX_DAYS } from "@/lib/shopping/focus";
import { isPlainTapWater } from "@/lib/shopping/purchase-form";
import { DAY_MS, round4 } from "./shared";

export type PlanSlot = { localDate: string; slotId: string; targetKcal: number | null; targetProtein?: number | null; occasion?: Occasion; people?: number; coverageKey?: MealPeopleKey };
export const OCCASION_WEIGHT = 20;
export type KeptSlot = { localDate: string; slotId: string; recipe: RecipeCandidate; servingFraction: number; selectionId: string; occasion?: Occasion; people?: number; coverageKey?: MealPeopleKey };
export type PlannerInput = {
  period: ShoppingPeriod; slots: readonly PlanSlot[]; kept?: readonly KeptSlot[]; candidates: readonly RecipeCandidate[];
  excludeRecipeIds?: readonly string[]; basket: readonly IngredientIdentity[]; pins: readonly IngredientIdentity[]; aggregate: AggregateOptions;
  requiredEquipmentByRevision?: Readonly<Record<string, readonly string[]>>; availableEquipment?: readonly string[];
  favoriteRecipeIds?: readonly string[]; existingPurchaseWindows?: readonly ShoppingPurchaseWindow[]; taste?: RecipeTaste;
};
export type PlanChoice = RecipeUse & { candidateRevisionId: string; servingFraction: number; preparedOn: string; reuseLimitDays: 3; storageGuidance: string; keptSelectionId?: string; dinerKey?: MealPeopleKey; proteinGapGrams?: number | null };
export type PlanWindow = { startDate: string; endDate: string; kind: "weekly" | "remainder" };
export type PlanPreview = {
  choices: PlanChoice[]; shopping: ShoppingAggregation; windows: PlanWindow[];
  replenishment: { window: PlanWindow; lines: { lineId: string; needGrams: number | null; confirmedStockGrams: number | null; buyGrams: number | null; checked: boolean; note: string | null; revision: number }[] }[];
  unmetPins: string[]; unfilledSlots: { localDate: string; slotId: string; reasons: string[] }[]; proposedAdditions: string[]; compromise: string[];
};

const HEAT = /\b(bake|boil|broil|fry|heat|microwave|roast|saut[eé]|simmer|steam|stovetop|toast|cook)\b/i;
const dayNum = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY_MS);
const dateAt = (d: number) => new Date(d * DAY_MS).toISOString().slice(0, 10);
const bySlot = (a: { localDate: string; slotId: string }, b: { localDate: string; slotId: string }) => a.localDate.localeCompare(b.localDate) || a.slotId.localeCompare(b.slotId);
const confirmStockReason = (names: readonly string[]) => `Confirm you still have ${[...new Set(names)].join(", ")}: last confirmed over ${PANTRY_BOX_DAYS} days ago.`;
const ingredientsOf = (c: RecipeCandidate, idFor: AggregateOptions["identityFor"]) => c.ingredients.map((i) => isPlainTapWater(i.name) ? null : idFor(i));

export function periodWindows(period: ShoppingPeriod): PlanWindow[] {
  const first = dayNum(period.startDate); const last = dayNum(period.endDate);
  if (!Number.isFinite(first) || !Number.isFinite(last) || dateAt(first) !== period.startDate || dateAt(last) !== period.endDate || last < first || last - first > 30) {
    throw new RangeError("Shopping period must be a valid 1 to 31 day date range");
  }
  const result: PlanWindow[] = [];
  for (let day = first; day <= last; day += 7) {
    result.push({ startDate: dateAt(day), endDate: dateAt(Math.min(day + 6, last)), kind: day + 6 <= last ? "weekly" : "remainder" });
  }
  return result;
}

function hardReason(input: PlannerInput, candidate: RecipeCandidate, identities: readonly (IngredientIdentity | null)[]): string | null {
  if (candidate.eligibility.status !== "eligible") return candidate.eligibility.reasons[0]?.message ?? "Recipe is not eligible.";
  if (input.period.effort === "none" && (candidate.effort !== "none" || candidate.steps.some((s) => HEAT.test(s.text)))) return "This plan allows no cooking.";
  if (input.period.effort === "minimal" && candidate.effort === "standard") return "This recipe exceeds the selected cooking effort.";
  if (input.period.maxActiveMinutes !== null && (candidate.activeMinutes === null || candidate.activeMinutes > input.period.maxActiveMinutes)) return "Active cooking time exceeds the limit or is unknown.";
  const equipment = new Set(input.availableEquipment ?? []);
  if ((input.requiredEquipmentByRevision?.[candidate.revisionId] ?? []).some((i) => !equipment.has(i))) return "Required cooking equipment is unavailable.";
  if (input.period.lockMode !== "none") {
    const asOf = pantryAsOfDate(input.period, input.aggregate.asOf);
    const allowed = new Set(input.basket.map(identityKey));
    const stale = new Set<string>();
    for (const s of input.aggregate.pantry ?? []) {
      if (s.userId === input.period.userId && s.confirmedGrams !== null && s.confirmedGrams > 0) (isPantryStockFresh(s, asOf, input.period.timezone) ? allowed : stale).add(identityKey(s.identity));
    }
    const missing = identities.flatMap((id, i) => isPlainTapWater(candidate.ingredients[i].name) || (id && allowed.has(identityKey(id))) ? [] : [{ id, name: candidate.ingredients[i].name }]);
    if (missing.length) return missing.every(({ id }) => id && stale.has(identityKey(id))) ? confirmStockReason(missing.map(({ name }) => name)) : "A required ingredient, including seasoning, is outside the locked basket and pantry.";
  }
  return null;
}

function scoreCandidate(input: PlannerInput, candidate: RecipeCandidate, slot: PlanSlot, identities: readonly (IngredientIdentity | null)[],
  chosen: readonly PlanChoice[], unfilledPins: ReadonlySet<string>, incrementalCheckout: number | null): number {
  const basket = new Set(input.basket.map(identityKey));
  const already = new Set(chosen.flatMap((u) => ingredientsOf(u.recipe as RecipeCandidate, input.aggregate.identityFor).filter((id): id is IngredientIdentity => id !== null).map(identityKey)));
  const keys = identities.filter((id): id is IngredientIdentity => id !== null).map(identityKey);
  const servingFit = recipeServingFit(candidate, suggestedServingFraction(candidate, slot.targetKcal), slot.targetKcal, slot.targetProtein);
  const repeat = chosen.filter((u) => u.recipe.revisionId === candidate.revisionId).length;
  const varietyPenalty = input.period.variety === "high" ? repeat * 8 : input.period.variety === "balanced" ? repeat * 3 : 0;
  const simplePenalty = input.period.mode === "simple" ? (candidate.activeMinutes ?? 60) / 15 : 0;
  const costPenalty = incrementalCheckout === null ? 0 : Math.min(5, (incrementalCheckout / Math.max(1, input.period.budgetAmount ?? 20)) * 5);
  return (slot.occasion ? occasionFit(candidate, slot.occasion) * OCCASION_WEIGHT : 0) + servingFit.kcalFit * servingFit.proteinFit * 10
    + keys.filter((k) => unfilledPins.has(k)).length * 20 + keys.filter((k) => basket.has(k)).length * 3
    + keys.filter((k) => already.has(k)).length * 2 - keys.filter((k) => !basket.has(k) && !already.has(k)).length * 2
    + (input.favoriteRecipeIds?.includes(candidate.recipeId) ? 1 : 0)
    + (input.taste ? recipeTasteTerm(candidate.ingredients, input.taste, slot.occasion ?? null).points : 0)
    + (input.period.variety === "repeat_friendly" ? repeat * 2 : 0) - varietyPenalty - simplePenalty - costPenalty;
}

function replenishmentByWindow(windows: readonly PlanWindow[], shopping: ShoppingAggregation, pantry: readonly NonNullable<AggregateOptions["pantry"]>[number][],
  existing: readonly ShoppingPurchaseWindow[], period: Pick<ShoppingPeriod, "userId" | "startDate" | "endDate" | "timezone">, asOf?: string): PlanPreview["replenishment"] {
  const pantryAsOf = pantryAsOfDate(period, asOf);
  const rows = windows.map((window) => ({ window, lines: [] as PlanPreview["replenishment"][number]["lines"] }));
  for (const line of shopping.lines.filter((i) => i.origin === "plan" && i.identity)) {
    const key = identityKey(line.identity!);
    let remaining = pantry.filter((i) => i.userId === period.userId && identityKey(i.identity) === key && i.confirmedGrams !== null && isPantryStockFresh(i, pantryAsOf, period.timezone))
      .reduce((sum, i) => sum + Math.max(0, i.confirmedGrams ?? 0), 0);
    for (const row of rows) {
      const sources = line.sources.filter((s) => s.localDate >= row.window.startDate && s.localDate <= row.window.endDate);
      if (!sources.length) continue;
      const needGrams = sources.some((s) => s.requiredGrams === null) ? null : round4(sources.reduce((s, x) => s + x.requiredGrams!, 0));
      const confirmedStockGrams = needGrams === null ? null : Math.min(needGrams, remaining);
      // The accept in the database subtracts exact decimals, so only float drift may go here.
      if (confirmedStockGrams !== null) remaining = Number((remaining - confirmedStockGrams).toFixed(9));
      const net = needGrams === null || confirmedStockGrams === null ? null : round4(Math.max(0, needGrams - confirmedStockGrams));
      const buyGrams = net === null ? null : packageBuyGrams(net, line.packageGrams);
      const prior = existing.find((i) => i.lineId === line.id && i.windowStartDate === row.window.startDate);
      const oldBuy = prior ? (prior.buyGrams ?? (prior.needGrams === null ? null : round4(Math.max(0, prior.needGrams - (prior.confirmedStockGrams ?? 0))))) : null;
      const nextBuy = buyGrams ?? net;
      const preserve = Boolean(prior && needGrams !== null && prior.needGrams !== null && needGrams <= prior.needGrams && oldBuy !== null && nextBuy !== null && nextBuy <= oldBuy);
      row.lines.push({ lineId: line.id, needGrams, confirmedStockGrams, buyGrams, checked: Boolean(preserve && prior?.checked), note: preserve ? prior?.note ?? null : null, revision: prior?.revision ?? 0 });
    }
  }
  return rows;
}

export function planShoppingPeriod(input: PlannerInput): PlanPreview {
  if (!input.period.userId) throw new Error("Account identity is required");
  const windows = periodWindows(input.period);
  const startDay = dayNum(input.period.startDate);
  const slots = [...input.slots].sort(bySlot);
  const kept = [...(input.kept ?? [])].sort(bySlot);
  const keptKeys = new Set(kept.map((r) => `${r.localDate}:${r.slotId}`));
  if (slots.some((s) => keptKeys.has(`${s.localDate}:${s.slotId}`))) throw new RangeError("A kept slot cannot also be planned");
  const inPeriod = (date: string, label: string) => { if (date < input.period.startDate || date > input.period.endDate) throw new RangeError(`${label} is outside the shopping period`); };

  const chosen: PlanChoice[] = kept.map((row) => {
    inPeriod(row.localDate, "Kept slot");
    const { diners, dinerKey } = dinersForSlot(input.period, row);
    return {
      recipe: row.recipe, localDate: row.localDate, slotId: row.slotId, servingsConsumed: round4(diners * row.servingFraction),
      servingFraction: row.servingFraction, batchId: `kept:${row.selectionId}`, candidateRevisionId: row.recipe.revisionId,
      preparedOn: row.localDate, reuseLimitDays: 3 as const, keptSelectionId: row.selectionId, proteinGapGrams: null,
      ...(dinerKey ? { dinerKey } : {}), storageGuidance: "Your accepted recipe for this meal, kept as you chose it.",
    };
  });
  const pinKeys = new Set(input.pins.map(identityKey));
  const dropPins = (r: RecipeCandidate) => { for (const id of ingredientsOf(r, input.aggregate.identityFor)) if (id) pinKeys.delete(identityKey(id)); };
  chosen.forEach((u) => dropPins(u.recipe as RecipeCandidate));

  const unfilledSlots: PlanPreview["unfilledSlots"] = [];
  const reasons = new Set<string>(); const proteinShort: string[] = [];
  const excluded = new Set(input.excludeRecipeIds ?? []);
  const candidates = excluded.size ? input.candidates.filter((c) => !excluded.has(c.recipeId)) : input.candidates;
  for (const slot of slots) {
    inPeriod(slot.localDate, "Plan slot");
    const { diners, dinerKey } = dinersForSlot(input.period, slot);
    const ranked: { recipe: RecipeCandidate; score: number }[] = [];
    const slotReasons = new Set<string>();
    const baseline = aggregateShopping(input.period, chosen, input.aggregate).price.estimatedCheckoutAmount;
    for (const c of candidates) {
      const ids = ingredientsOf(c, input.aggregate.identityFor);
      const hard = hardReason(input, c, ids);
      if (hard) { slotReasons.add(hard); continue; }
      const preview = aggregateShopping(input.period, [...chosen, { recipe: c, localDate: slot.localDate, slotId: slot.slotId, servingsConsumed: round4(diners * suggestedServingFraction(c, slot.targetKcal)), batchId: null }], input.aggregate);
      if (input.period.lockMode === "available_quantities") {
        const short = preview.lines.filter((l) => l.origin === "plan" && (l.buyGrams === null || l.buyGrams > 0));
        if (short.length) { slotReasons.add(short.every((l) => l.pantryCheck) ? confirmStockReason(short.map((l) => l.name)) : "Confirmed pantry quantity is insufficient or unknown."); continue; }
      }
      const trial = preview.price.estimatedCheckoutAmount;
      ranked.push({ recipe: c, score: scoreCandidate(input, c, slot, ids, chosen, pinKeys, baseline === null || trial === null ? null : Math.max(0, trial - baseline)) });
    }
    ranked.sort((a, b) => b.score - a.score || a.recipe.revisionId.localeCompare(b.recipe.revisionId));
    const best = ranked[0]?.recipe;
    if (!best) {
      const listed = [...slotReasons];
      unfilledSlots.push({ localDate: slot.localDate, slotId: slot.slotId, reasons: listed.length ? listed : ["No eligible complete recipe is available."] });
      listed.forEach((e) => reasons.add(e)); continue;
    }
    const curDay = dayNum(slot.localDate); const curWin = Math.floor((curDay - startDay) / 7);
    const servingFraction = suggestedServingFraction(best, slot.targetKcal);
    const { proteinGapGrams, proteinFit } = recipeServingFit(best, servingFraction, slot.targetKcal, slot.targetProtein);
    if (slot.targetProtein && proteinGapGrams === null) proteinShort.push(`${best.name}'s protein is not measured, so ${slot.localDate} ${slot.slotId} may be short.`);
    else if (slot.targetProtein && proteinGapGrams !== null && proteinFit < 1) proteinShort.push(`${best.name} is ${Math.abs(proteinGapGrams)} g short of the protein for ${slot.localDate} ${slot.slotId}.`);
    const servingsConsumed = round4(diners * servingFraction);
    // Match reuse against each batch's first row so batches never exceed 3 calendar days / 1 week.
    const prior = chosen.find((u) => {
      if (u.recipe.revisionId !== best.revisionId || u.batchId === null || u.keptSelectionId) return false;
      const batch = chosen.filter((r) => r.batchId === u.batchId);
      const firstDay = dayNum(u.localDate);
      return batch[0] === u && curDay - firstDay <= 2 && Math.floor((firstDay - startDay) / 7) === curWin
        && batch.reduce((s, r) => s + r.servingsConsumed, 0) + servingsConsumed <= best.servings;
    });
    if (slot.occasion && slot.occasion !== "other" && !ranked.some((r) => occasionFit(r.recipe, slot.occasion!) >= 0.5)) {
      reasons.add(`No ${slot.occasion} recipe fit Meal ${slot.slotId.slice(5)} on ${slot.localDate}; it gets ${best.name} instead.`);
    }
    chosen.push({
      recipe: best, localDate: slot.localDate, slotId: slot.slotId, servingsConsumed, servingFraction, proteinGapGrams,
      batchId: prior?.batchId ?? `${input.period.id}:${slot.localDate}:${slot.slotId}:${best.revisionId}`,
      candidateRevisionId: best.revisionId, preparedOn: prior?.preparedOn ?? slot.localDate, reuseLimitDays: 3,
      ...(dinerKey ? { dinerKey } : {}), storageGuidance: "This plan reuses a prepared batch for at most three calendar days within one shopping week. Follow the recipe's storage instructions.",
    });
    dropPins(best);
  }
  const shopping = aggregateShopping(input.period, chosen, input.aggregate);
  const pantryAsOf = pantryAsOfDate(input.period, input.aggregate.asOf);
  const basket = new Set(input.basket.map(identityKey));
  const pantry = new Set((input.aggregate.pantry ?? []).filter((i) => i.userId === input.period.userId && (i.confirmedGrams ?? 0) > 0 && isPantryStockFresh(i, pantryAsOf, input.period.timezone)).map((i) => identityKey(i.identity)));
  const proposedAdditions = input.period.lockMode === "none" ? shopping.lines.filter((l) => l.identity && l.origin === "plan" && !basket.has(identityKey(l.identity)) && !pantry.has(identityKey(l.identity))).map((l) => l.name) : [];
  const compromise = [...reasons, ...proteinShort];
  if (pinKeys.size) compromise.push("Some pinned ingredients could not be used without changing the plan or rules.");
  if (input.period.budgetAmount !== null && shopping.price.budgetMet === null) compromise.push("Price coverage is incomplete; the budget cannot be confirmed.");
  else if (shopping.price.budgetMet === false) compromise.push("Estimated checkout cost exceeds the selected budget.");
  return {
    choices: chosen, shopping, windows,
    replenishment: replenishmentByWindow(windows, shopping, input.aggregate.pantry ?? [], input.existingPurchaseWindows ?? [], input.period, input.aggregate.asOf),
    unmetPins: [...pinKeys], unfilledSlots, proposedAdditions, compromise,
  };
}
