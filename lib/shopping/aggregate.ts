import type { CatalogRecipe, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { IngredientIdentity, PantryItem, ShoppingLine, ShoppingPeriod, ShoppingSource } from "@/lib/shopping/types";
import { dateIn, PANTRY_BOX_DAYS } from "./focus";
import { isPlainTapWater, purchaseLineName } from "./purchase-form";
import { purchaseMassGrams } from "./purchase-mass";
import { round4, utcDay } from "./shared";

export type RecipeUse = { recipe: CatalogRecipe; localDate: string; slotId: string; servingsConsumed: number; batchId: string | null };
export type PackageOption = { identity: IngredientIdentity; grams: number };
export type PriceQuote = { identity: IngredientIdentity; packageGrams: number; amount: number; currency: string; locale: string; source: string; observedAt: string };
export type ShoppingDiff = { lineId: string; previousNeedGrams: number | null; nextNeedGrams: number | null; additionalNeedGrams: number | null };
export type ShoppingAggregation = {
  lines: ShoppingLine[]; diff: ShoppingDiff[]; issues: string[];
  price: { estimatedCheckoutAmount: number | null; currency: string | null; pricedLines: number; requiredLines: number; budgetMet: boolean | null; unknownReasons: string[] };
};
export type AggregateOptions = {
  pantry?: readonly PantryItem[]; existingLines?: readonly ShoppingLine[]; packages?: readonly PackageOption[];
  prices?: readonly PriceQuote[]; identityFor: (ingredient: RecipeIngredient) => IngredientIdentity | null;
  categoryFor?: (ingredient: RecipeIngredient) => ShoppingLine["category"]; asOf?: string;
};

// Unresolved identities (no foodRefId/foodDbId) key separately so they never offset recipe lines.
export const identityKey = (id: IngredientIdentity) =>
  !id.foodRefId && !id.foodDbId
    ? JSON.stringify(["text", id.purchaseState, id.variantKey])
    : JSON.stringify([id.foodRefId, id.foodDbId ?? null, id.catalogFoodRevisionId, id.purchaseState, id.variantKey]);
// Tolerate <1 mg rounding remainder before adding another package.
export const packageCount = (grams: number, packageGrams: number) => {
  const ratio = grams / packageGrams; const nearest = Math.round(ratio);
  return Math.abs(grams - nearest * packageGrams) < 0.001 ? nearest : Math.ceil(ratio);
};
export const packageBuyGrams = (net: number, packageGrams: number | null) =>
  net === 0 ? 0 : packageGrams ? round4(packageCount(net, packageGrams) * packageGrams) : null;

const QUOTE_STALE_DAYS = 30;
const conversionRank = { known: 0, estimated: 1, unknown: 2 } as const;
const calendarDateIn = (v: string, zone?: string | null) => {
  const t = v.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : Number.isFinite(Date.parse(t)) ? dateIn(t, zone) : null;
};
export function pantryAsOfDate(period: Pick<ShoppingPeriod, "startDate" | "endDate" | "timezone">, asOf?: string): string {
  const parsed = asOf ? calendarDateIn(asOf, period.timezone) : null;
  if (parsed) return parsed;
  const today = dateIn(new Date().toISOString(), period.timezone);
  return period.endDate < today ? period.startDate : today;
}
export const isPantryStockFresh = (item: Pick<PantryItem, "confirmedAt">, asOf: string, zone?: string | null) => {
  const d = calendarDateIn(item.confirmedAt, zone);
  return Boolean(d && asOf <= addDays(d, PANTRY_BOX_DAYS));
};

export function aggregateShopping(period: ShoppingPeriod, uses: readonly RecipeUse[], options: AggregateOptions): ShoppingAggregation {
  const issues: string[] = []; const groupedUses: RecipeUse[][] = [];
  const startDay = utcDay(period.startDate);
  for (const use of uses) {
    if (!(use.servingsConsumed > 0) || !Number.isFinite(use.servingsConsumed)) throw new RangeError("Servings consumed must be positive");
    if (use.localDate < period.startDate || use.localDate > period.endDate) throw new RangeError("Recipe use falls outside this shopping period");
    const group = groupedUses.find((r) => r[0].batchId !== null && r[0].batchId === use.batchId && r[0].recipe.revisionId === use.recipe.revisionId);
    if (group) {
      const firstDay = utcDay(group[0].localDate); const useDay = utcDay(use.localDate);
      if (Math.abs(useDay - firstDay) > 2 || Math.floor((useDay - startDay) / 7) !== Math.floor((firstDay - startDay) / 7)) {
        throw new RangeError("A prepared batch cannot cross its storage window");
      }
      group.push(use);
    } else groupedUses.push([use]);
  }
  const rows = new Map<string, ShoppingLine>();
  for (const group of groupedUses) {
    const { recipe } = group[0];
    if (!(recipe.servings > 0)) throw new RangeError("Recipe yield must be positive");
    for (const ing of recipe.ingredients) {
      if (isPlainTapWater(ing.name)) continue;
      const identity = options.identityFor(ing); const rawName = ing.name.trim(); const lineName = purchaseLineName(ing);
      const key = identity ? identityKey(identity) : `unresolved:${recipe.revisionId}:${ing.seq}`;
      const masses = group.map((u) => ing.purchaseGrams === null || ing.purchaseConversionStatus === "unknown" ? null : purchaseMassGrams(ing.purchaseGrams, u.servingsConsumed, recipe.servings));
      const need = masses.some((m) => m === null) ? null : round4(masses.reduce<number>((s, m) => s + m!, 0));
      if (need === null) issues.push(`Raw purchase amount for ${ing.name} is unknown.`);
      const sources: ShoppingSource[] = group.map((u, i) => ({
        localDate: u.localDate, slotId: u.slotId, recipeId: recipe.recipeId, recipeRevisionId: recipe.revisionId,
        ingredientSeq: ing.seq, batchId: u.batchId, requiredGrams: masses[i], ...(rawName ? { ingredientName: rawName } : {}),
      }));
      const ex = rows.get(key);
      if (ex) {
        if (lineName < ex.name) ex.name = lineName; // Match SQL min(name collate "C").
        ex.needGrams = ex.needGrams === null || need === null ? null : round4(ex.needGrams + need);
        ex.sources.push(...sources);
        if (ing.required) ex.category = "core";
        if (conversionRank[ing.purchaseConversionStatus] > conversionRank[ex.purchaseConversionStatus]) ex.purchaseConversionStatus = ing.purchaseConversionStatus;
      } else {
        rows.set(key, {
          id: `preview:${period.id}:${key}`, periodId: period.id, origin: "plan", name: lineName, identity,
          category: options.categoryFor?.(ing) ?? (ing.required ? "core" : "optional_extra"),
          needGrams: need, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
          purchaseConversionStatus: ing.purchaseConversionStatus, sources, pinned: false, checked: false, note: null, revision: 0,
        });
      }
    }
  }
  const existing = (options.existingLines ?? []).filter((l) => l.periodId === period.id);
  const prior = new Map(existing.map((l) => [l.id, l]));
  const priorById = new Map(existing.filter((l) => l.origin === "plan" && l.identity).map((l) => [identityKey(l.identity!), l]));
  const asOf = pantryAsOfDate(period, options.asOf);
  const pantry = new Map<string, number>();
  const stalePantry = new Map<string, { grams: number; confirmedAt: string }>();
  for (const item of options.pantry ?? []) {
    if (item.userId !== period.userId || item.confirmedGrams === null || item.confirmedGrams <= 0) continue;
    const key = identityKey(item.identity);
    if (isPantryStockFresh(item, asOf, period.timezone)) pantry.set(key, (pantry.get(key) ?? 0) + item.confirmedGrams);
    else {
      const prev = stalePantry.get(key);
      stalePantry.set(key, { grams: (prev?.grams ?? 0) + item.confirmedGrams, confirmedAt: prev && prev.confirmedAt > item.confirmedAt ? prev.confirmedAt : item.confirmedAt });
    }
  }
  const packageByKey = new Map((options.packages ?? []).filter((p) => p.grams > 0).map((p) => [identityKey(p.identity), p.grams]));
  const freshQuote = (key: string, requireSource = false) => (options.prices ?? []).find((q) => {
    const d = calendarDateIn(q.observedAt, period.timezone);
    return identityKey(q.identity) === key && q.packageGrams > 0 && q.amount > 0 && Number.isFinite(q.amount)
      && (!requireSource || (q.source.trim() && q.observedAt.trim()))
      && Boolean(d && utcDay(asOf) - utcDay(d) <= QUOTE_STALE_DAYS) && q.currency === period.currency && q.locale === period.locale;
  });

  const diff: ShoppingDiff[] = [];
  const lines = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const line of lines) {
    for (const s of line.sources) if (s.ingredientName === line.name) delete s.ingredientName;
    const key = line.identity ? identityKey(line.identity) : null;
    if (key && priorById.has(key)) line.id = priorById.get(key)!.id;
    const avail = key ? pantry.get(key) ?? 0 : 0;
    const used = line.needGrams === null ? 0 : Math.min(line.needGrams, avail);
    line.confirmedStockGrams = line.needGrams === null ? null : used;
    if (key) pantry.set(key, avail - used);
    const stale = key ? stalePantry.get(key) : undefined;
    if (stale) {
      const staleGrams = round4(stale.grams);
      const prompt = `Still have ${line.name}? Pantry stock (${Math.round(staleGrams)} g) is over ${PANTRY_BOX_DAYS} days old and was not subtracted.`;
      line.pantryCheck = { staleGrams, confirmedAt: stale.confirmedAt, prompt }; issues.push(prompt);
    }
    const net = line.needGrams === null ? null : Math.max(0, round4(line.needGrams - used));
    line.packageGrams = key ? packageByKey.get(key) ?? freshQuote(key)?.packageGrams ?? null : null;
    line.buyGrams = net === null ? null : packageBuyGrams(net, line.packageGrams);
    const old = prior.get(line.id);
    if (old) {
      const add = old.needGrams === null || line.needGrams === null ? null : Math.max(0, round4(line.needGrams - old.needGrams));
      diff.push({ lineId: line.id, previousNeedGrams: old.needGrams, nextNeedGrams: line.needGrams, additionalNeedGrams: add });
      line.pinned = old.pinned; line.note = old.note; line.revision = old.revision;
      if (old.storePlaceId !== undefined) line.storePlaceId = old.storePlaceId;
      const oldBuy = old.buyGrams ?? (old.needGrams === null ? null : Math.max(0, round4(old.needGrams - (old.confirmedStockGrams ?? 0))));
      const nextBuy = line.buyGrams ?? net;
      line.checked = old.checked && add === 0 && oldBuy !== null && nextBuy !== null && nextBuy <= oldBuy;
    }
  }
  for (const old of existing) if (old.origin === "manual") lines.push({ ...old, sources: [...old.sources] });
  const required = lines.filter((l) => l.origin === "plan" && (l.buyGrams ?? 1) > 0);
  const manual = lines.filter((l) => l.origin === "manual");
  const priceUnknown: string[] = []; let amount = 0; let pricedLines = 0;
  for (const line of required) {
    const q = line.identity && line.buyGrams !== null && line.purchaseConversionStatus === "known" ? freshQuote(identityKey(line.identity), true) : undefined;
    if (!q) {
      priceUnknown.push(!line.identity || line.buyGrams === null || line.purchaseConversionStatus !== "known"
        ? `Price or purchase quantity for ${line.name} is not reliable.` : `No sourced local price for ${line.name}.`);
      continue;
    }
    amount += packageCount(line.buyGrams!, q.packageGrams) * q.amount; pricedLines++;
  }
  if (!priceUnknown.length && manual.length) priceUnknown.push(manual.length === 1 ? `Manual item ${manual[0].name} is not priced.` : `${manual.length} manual items are not priced.`);
  const complete = !priceUnknown.length && period.currency !== null;
  return { lines, diff, issues, price: { estimatedCheckoutAmount: complete ? round4(amount) : null, currency: period.currency, pricedLines, requiredLines: required.length, budgetMet: complete && period.budgetAmount !== null ? amount <= period.budgetAmount : null, unknownReasons: priceUnknown } };
}
