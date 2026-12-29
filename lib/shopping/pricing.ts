// Pure price-book arithmetic shared by server and phone.
import type { CatalogRecipe, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { dbFood } from "@/lib/food-db";
import { identityKey, packageCount } from "./aggregate";
import { formatMoney as fmtCurrency } from "./labels";
import { normalizedNameKey } from "./name-key";
import { money, netGrams, utcDay } from "./shared";
import { PRICE_MODES, type IngredientIdentity, type PriceMode, type ShoppingLine, type ShoppingPeriod, type ShoppingPurchaseWindow } from "./types";

export { PRICE_MODES, type PriceMode };
export const PRICE_MODE_OPTIONS: readonly { value: PriceMode; label: string; shortLabel: string; description: string }[] = [
  { value: "save_money", label: "Save money", shortLabel: "Save money", description: "Selects the lowest comparable total across priced stores without hiding missing prices." },
  { value: "balanced", label: "Balanced", shortLabel: "Balanced", description: "Prefers one convenient stop within your budget using recent prices." },
  { value: "premium", label: "Premium", shortLabel: "Premium", description: "Favors your chosen stores and preferred quality within budget; never invents prices." },
];
export const isPriceMode = (v: unknown): v is PriceMode => typeof v === "string" && (PRICE_MODES as readonly string[]).includes(v);
export const normalizePriceMode = (v: unknown): PriceMode => isPriceMode(v) ? v : "balanced";

export type PriceUnit = "g" | "kg" | "oz" | "lb" | "ml" | "l" | "fl_oz" | "each";
export type QuoteBasis = "package" | "per_weight" | "each";
export type PriceBookQuote = {
  id: string; key: string; storeId: string | null; storeName: string | null; basis: QuoteBasis; amount: number;
  quantity: number; unit: PriceUnit; gramsPerUnit: number | null; currency: string;
  source: "manual" | "receipt" | "api" | "crowd"; observedAt: string; createdAt: string;
};
export type PickOptions = {
  key: string; currency: string; storeId?: string | null; strictStore?: boolean; priceMode?: PriceMode;
  asOf: string; itemGrams: number | null; netGrams?: number | null; windowNets?: readonly number[]; gramless?: boolean;
};
export type PickResult = { quote: PriceBookQuote | null; staleOnly: boolean; incompatible: boolean };
export type LineCostEntry = {
  amount: number | null; knownAmount: number; quoteId: string | null; stale: boolean;
  windows?: Record<string, { amount: number | null; quoteId: string | null }>;
};
export type LineCostResult = LineCostEntry & { reason: string | null };
export type PriceSummary = {
  currency: string | null; requiredLines: number; pricedLines: number; unpricedLines: number; manualLines: number;
  knownSubtotal: number; estimatedCheckoutAmount: number | null; inCartAmount: number; budgetAmount: number | null;
  budgetMet: boolean | null; overBudgetAtLeast: number | null; staleLines: number; unknownReasons: string[];
  readComplete: boolean; lineCost: Record<string, LineCostEntry>;
};
export type RecipeCost = {
  status: "priced" | "partial" | "unknown"; perServing: number | null; wholePackages: number | null;
  pricedIngredients: number; requiredIngredients: number;
};

export const VALID_BASIS_UNITS: Record<QuoteBasis, readonly PriceUnit[]> = {
  package: ["g", "kg", "oz", "lb", "ml", "l", "fl_oz"], per_weight: ["g", "kg", "oz", "lb"], each: ["each"],
};
export const STALE_AFTER_DAYS = 30;
export const NO_CURRENCY_REASON = "Set a currency to price this list.";

const MASS_GRAMS: Partial<Record<PriceUnit, number>> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 };
const VOLUME_ML: Partial<Record<PriceUnit, number>> = { ml: 1, l: 1000, fl_oz: 29.5735295625 };
const PORTION_ML: Record<string, number> = { cup: 236.5882365, tbsp: 14.78676478125, tablespoon: 14.78676478125, tsp: 4.92892159375, teaspoon: 4.92892159375, "fl oz": 29.5735295625, ml: 1 };
const ONE_ITEM = /^1 (medium|large|small|whole|piece|fillet|fruit)(?:\s*\(.*\))?$/i;
// Single-item USDA SR Legacy weights for loose produce whose labels omit "1 medium".
const LOOSE_PRODUCE_ITEM_GRAMS: Readonly<Record<string, number>> = { avocado: 201, cucumber: 301, lemon: 58, lime: 67 };

const instant = (iso: string) => Date.parse(iso) || 0;
const newestFirst = (a: PriceBookQuote, b: PriceBookQuote) => instant(b.observedAt) - instant(a.observedAt) || instant(b.createdAt) - instant(a.createdAt) || a.id.localeCompare(b.id);
const matchingQuotes = (quotes: readonly PriceBookQuote[], key: string, currency: string, storeId?: string | null, strict?: boolean) =>
  quotes.filter((q) => q.key === key && q.currency === currency && q.amount > 0 && Number.isFinite(q.amount)
    && Boolean(q.source) && (!strict || (Boolean(storeId) && q.storeId === storeId)));

function gramsPerMl(foodDbId: string | null | undefined): number | null {
  for (const p of (foodDbId ? dbFood(foodDbId)?.portions : undefined) ?? []) {
    if (!(p.grams > 0)) continue;
    const m = /^(\d+(?:\.\d+)?)\s*(cup|tbsp|tablespoon|tsp|teaspoon|fl oz|ml)s?(?:\s*\(.*\))?$/i.exec(p.label.trim());
    if (m && Number(m[1]) > 0) return p.grams / (Number(m[1]) * PORTION_ML[m[2].toLowerCase()]);
  }
  return null;
}
export function quoteGramsPerUnit(input: { basis: QuoteBasis; quantity: number; unit: PriceUnit; foodDbId?: string | null }): number | null {
  const { basis, quantity, unit } = input;
  if (!(quantity > 0) || !Number.isFinite(quantity) || !VALID_BASIS_UNITS[basis].includes(unit) || unit === "each") return null;
  if (MASS_GRAMS[unit] !== undefined) return quantity * MASS_GRAMS[unit]!;
  const ml = VOLUME_ML[unit];
  const density = ml !== undefined ? gramsPerMl(input.foodDbId) : null;
  return ml !== undefined && density !== null ? quantity * ml * density : null;
}
export function foodItemGrams(foodDbId: string | null | undefined): number | null {
  const food = foodDbId ? dbFood(foodDbId) : undefined;
  if (!food) return null;
  const items = food.portions.filter((p) => p.grams > 0 && ONE_ITEM.test(p.label.trim()));
  return (items.find((p) => /^1 medium\b/i.test(p.label.trim())) ?? items[0])?.grams ?? LOOSE_PRODUCE_ITEM_GRAMS[food.id] ?? null;
}
export const quoteKeyForLine = (line: { identity: IngredientIdentity | null; name: string }) =>
  line.identity ? identityKey(line.identity) : `name:${normalizedNameKey(line.name)}`;
export { netGrams };
export function costOfNet(net: number, quote: PriceBookQuote, itemGrams: number | null): number | null {
  if (net === 0) return 0;
  const denom = quote.basis === "each" ? itemGrams : quote.gramsPerUnit;
  if (!denom || !(denom > 0)) return null;
  return (quote.basis === "per_weight" ? net / denom : packageCount(net, denom)) * quote.amount;
}

function comparableCostOf(q: PriceBookQuote, opts: Pick<PickOptions, "itemGrams" | "gramless" | "netGrams" | "windowNets">): number {
  if (opts.gramless) return q.amount;
  if (opts.windowNets?.length) {
    let total = 0;
    for (const wNet of opts.windowNets) {
      if (wNet <= 0) continue;
      const c = costOfNet(wNet, q, opts.itemGrams);
      if (c === null) return Infinity;
      total += money(c);
    }
    return total;
  }
  if (opts.netGrams != null && opts.netGrams > 0) {
    const c = costOfNet(opts.netGrams, q, opts.itemGrams);
    return c === null ? Infinity : money(c);
  }
  const denom = q.basis === "each" ? opts.itemGrams : q.gramsPerUnit;
  return denom && denom > 0 ? q.amount / denom : Infinity;
}

export function pickQuote(quotes: readonly PriceBookQuote[], opts: PickOptions): PickResult {
  const asOfDay = utcDay(opts.asOf);
  const mode = normalizePriceMode(opts.priceMode);
  const dated = matchingQuotes(quotes, opts.key, opts.currency, opts.storeId, opts.strictStore)
    .map((q) => ({ q, age: asOfDay - utcDay(q.observedAt) })).filter(({ age }) => !Number.isNaN(age));
  const fresh = dated.filter(({ age }) => age <= STALE_AFTER_DAYS).map(({ q }) => q);
  const old = dated.filter(({ age }) => age > STALE_AFTER_DAYS).map(({ q }) => q);
  const compat = (q: PriceBookQuote) => opts.gramless === true || (q.basis === "each" ? (opts.itemGrams ?? 0) > 0 : (q.gramsPerUnit ?? 0) > 0);
  const cmp = (a: PriceBookQuote, b: PriceBookQuote) => { const d = mode === "save_money" ? comparableCostOf(a, opts) - comparableCostOf(b, opts) : 0; return Math.abs(d) > 1e-9 ? d : newestFirst(a, b); };
  // A newer price for the same pack at the same store replaces the older one, also when the older one is lower.
  // A store name alone is not a location (two branches share it), so such quotes are all kept.
  const newestPerPack = (rows: PriceBookQuote[]) => [...new Map([...rows].sort(newestFirst).reverse()
    .map((q) => [JSON.stringify([q.storeId || q.id, q.basis, q.quantity, q.unit]), q])).values()];
  const choose = (pool: PriceBookQuote[]) => { const ok = newestPerPack(pool.filter(compat)); const same = opts.storeId ? ok.filter((q) => q.storeId === opts.storeId) : []; return [...(same.length ? same : ok)].sort(cmp)[0] ?? null; };
  const quote = choose(fresh);
  return quote ? { quote, staleOnly: false, incompatible: false } : { quote: null, staleOnly: choose(old) !== null, incompatible: fresh.length > 0 };
}

function noQuoteReason(pick: PickResult, quotes: readonly PriceBookQuote[], key: string, currency: string, storeId?: string | null, strict?: boolean): string {
  if (pick.staleOnly) return "Only an old price is on file.";
  if (pick.incompatible) {
    const fresh = matchingQuotes(quotes, key, currency, storeId, strict);
    if (fresh.some((q) => q.basis === "each")) return "Priced per item, item weight unknown.";
    if (fresh.some((q) => q.basis === "package")) return "Priced by volume, weight unknown.";
  }
  return "No price on file.";
}

export function lineCost(input: {
  line: ShoppingLine; windows?: readonly ShoppingPurchaseWindow[]; quotes: readonly PriceBookQuote[];
  currency: string; storeId?: string | null; strictStore?: boolean; priceMode?: PriceMode; asOf: string;
}): LineCostResult {
  const { line, quotes, currency, strictStore: strict = false } = input;
  const windows = input.windows ?? [];
  const itemGrams = foodItemGrams(line.identity?.foodDbId);
  const net = netGrams(line);
  const gramless = line.origin === "manual" && net === null;
  const key = quoteKeyForLine(line);
  const storeId = strict ? (input.storeId ?? null) : (input.storeId ?? line.storePlaceId ?? null);
  const windowNets = windows.length ? windows.map(netGrams).filter((n): n is number => n !== null && n > 0) : undefined;
  const pick = pickQuote(quotes, { key, currency, storeId, strictStore: strict, priceMode: input.priceMode, asOf: input.asOf, itemGrams, netGrams: net, windowNets, gramless });
  const { quote } = pick;
  const unpriced = (reason: string): LineCostResult => ({ amount: null, knownAmount: 0, quoteId: null, stale: pick.staleOnly, reason });
  const why = (p = pick) => noQuoteReason(p, quotes, key, currency, storeId, strict);
  if (gramless) return quote ? { amount: money(quote.amount), knownAmount: money(quote.amount), quoteId: quote.id, stale: false, reason: null } : unpriced(why());
  if (line.purchaseConversionStatus !== "known") return unpriced("Purchase quantity is not reliable.");
  if (!windows.length) {
    if (net === null) return unpriced("Quantity is unknown.");
    if (!quote) return unpriced(why());
    const cost = costOfNet(net, quote, itemGrams);
    return cost === null ? unpriced(why({ ...pick, incompatible: true })) : { amount: money(cost), knownAmount: money(cost), quoteId: quote.id, stale: false, reason: null };
  }
  const perWindow: Record<string, { amount: number | null; quoteId: string | null }> = {};
  let known = 0; let missing = 0;
  for (const w of windows) {
    const wNet = netGrams(w);
    if (wNet === 0) { perWindow[w.id] = { amount: 0, quoteId: null }; continue; }
    const cost = wNet !== null && quote ? costOfNet(wNet, quote, itemGrams) : null;
    if (cost === null) { missing++; perWindow[w.id] = { amount: null, quoteId: null }; continue; }
    perWindow[w.id] = { amount: money(cost), quoteId: quote!.id }; known += money(cost);
  }
  const knownAmount = money(known);
  return {
    amount: missing ? null : knownAmount, knownAmount, stale: pick.staleOnly, windows: perWindow,
    quoteId: quote && Object.values(perWindow).some((w) => w.quoteId) ? quote.id : null,
    reason: !missing ? null : quote ? `${missing} of ${windows.length} windows could not be priced.` : why(),
  };
}

export function priceList(input: {
  period: Pick<ShoppingPeriod, "currency" | "budgetAmount"> & { priceMode?: PriceMode };
  lines: readonly ShoppingLine[]; windows: readonly ShoppingPurchaseWindow[]; quotes: readonly PriceBookQuote[];
  storeId?: string | null; strictStore?: boolean; priceMode?: PriceMode; asOf: string; readComplete: boolean;
}): PriceSummary {
  const { period, readComplete } = input;
  const mode = normalizePriceMode(input.priceMode ?? period.priceMode);
  const { currency } = period;
  const windowsByLine = new Map<string, ShoppingPurchaseWindow[]>();
  for (const w of input.windows) windowsByLine.set(w.lineId, [...(windowsByLine.get(w.lineId) ?? []), w]);
  const s: PriceSummary = {
    currency, requiredLines: 0, pricedLines: 0, unpricedLines: 0, manualLines: 0, knownSubtotal: 0, estimatedCheckoutAmount: null, inCartAmount: 0,
    budgetAmount: period.budgetAmount, budgetMet: null, overBudgetAtLeast: null, staleLines: 0, unknownReasons: [], readComplete, lineCost: {},
  };
  let subtotal = 0; let inCart = 0;
  for (const line of input.lines) {
    const manual = line.origin === "manual";
    const windows = manual ? [] : windowsByLine.get(line.id) ?? [];
    if (!manual && !(windows.length ? windows.some((w) => netGrams(w) !== 0) : netGrams(line) !== 0)) continue;
    s.requiredLines++; if (manual) s.manualLines++;
    if (currency === null) { s.unpricedLines++; s.lineCost[line.id] = { amount: null, knownAmount: 0, quoteId: null, stale: false }; continue; }
    const { reason, ...cost } = lineCost({ line, windows, quotes: input.quotes, currency, storeId: input.storeId, strictStore: input.strictStore, priceMode: mode, asOf: input.asOf });
    s.lineCost[line.id] = cost; subtotal += cost.knownAmount; if (cost.stale) s.staleLines++;
    if (cost.amount === null) { s.unpricedLines++; s.unknownReasons.push(`${line.name}: ${reason ?? "Not priced."}`); } else s.pricedLines++;
    if (cost.windows) { for (const w of windows) if (w.checked && cost.windows[w.id]?.amount) inCart += cost.windows[w.id].amount!; }
    else if (line.checked && cost.amount !== null) inCart += cost.amount;
  }
  if (currency === null) s.unknownReasons.unshift(NO_CURRENCY_REASON);
  if (!readComplete) s.unknownReasons.push("The list was only partly read.");
  s.knownSubtotal = money(subtotal); s.inCartAmount = money(inCart);
  if (readComplete && currency !== null && !s.unpricedLines) {
    s.estimatedCheckoutAmount = s.knownSubtotal;
    if (period.budgetAmount !== null) s.budgetMet = s.knownSubtotal <= period.budgetAmount;
  } else if (period.budgetAmount !== null && s.knownSubtotal > period.budgetAmount) s.overBudgetAtLeast = money(s.knownSubtotal - period.budgetAmount);
  return s;
}

export function meterWords(s: PriceSummary, opts: { storeName?: string | null; shopMode?: boolean } = {}): string {
  if (s.currency === null) return "Set a currency to see prices.";
  const fmt = (n: number) => fmtCurrency(n, s.currency);
  const counts = `${s.pricedLines} of ${s.requiredLines} priced`;
  const where = opts.shopMode && opts.storeName ? `at ${opts.storeName}` : "any store";
  const complete = s.estimatedCheckoutAmount !== null;
  const head = s.budgetAmount === null
    ? (s.requiredLines === 0 && s.readComplete ? "Nothing to buy" : `${complete ? "Total" : "Known so far"} ${fmt(s.knownSubtotal)} · ${counts}`)
    : complete
      ? (s.budgetMet ? `${fmt(s.knownSubtotal)} of ${fmt(s.budgetAmount)} · Under budget` : `${fmt(s.knownSubtotal)} of ${fmt(s.budgetAmount)} · Over budget by ${fmt(s.knownSubtotal - s.budgetAmount)}`)
      : s.overBudgetAtLeast !== null ? `Over budget by at least ${fmt(s.overBudgetAtLeast)} · ${counts}`
        : `Known so far ${fmt(s.knownSubtotal)} of ${fmt(s.budgetAmount)} · ${s.unpricedLines > 0 ? `${s.unpricedLines} not priced` : "list not fully read"}`;
  const parts = [head];
  if (!s.readComplete && !head.endsWith("list not fully read")) parts.push("list not fully read");
  parts.push(where);
  if (opts.shopMode) parts.push(`In cart ${fmt(s.inCartAmount)}`);
  return parts.join(" · ");
}

export function recipeServingCost(recipe: CatalogRecipe, quotes: readonly PriceBookQuote[],
  opts: { identityFor: (ingredient: RecipeIngredient) => IngredientIdentity | null; currency: string; asOf: string }): RecipeCost {
  const required = recipe.ingredients.filter((i) => i.required);
  const groups = new Map<string, { grams: number; quote: PriceBookQuote; itemGrams: number | null }>();
  let priced = 0; let perServing = 0;
  for (const ing of required) {
    const id = opts.identityFor(ing);
    if (!id || ing.purchaseConversionStatus !== "known" || ing.purchaseGrams === null) continue;
    const itemGrams = foodItemGrams(id.foodDbId);
    const key = identityKey(id);
    const { quote } = pickQuote(quotes, { key, currency: opts.currency, storeId: null, asOf: opts.asOf, itemGrams });
    const gramsPer = quote ? (quote.basis === "each" ? itemGrams : quote.gramsPerUnit) : null;
    if (!quote || !gramsPer || !(gramsPer > 0)) continue;
    priced++;
    perServing += (ing.purchaseGrams / recipe.servings) * (quote.amount / gramsPer);
    const g = groups.get(key);
    if (g) g.grams += ing.purchaseGrams;
    else groups.set(key, { grams: ing.purchaseGrams, quote, itemGrams });
  }
  const status = required.length && priced === required.length ? "priced" : priced === 0 ? "unknown" : "partial";
  let whole = 0;
  if (status === "priced") for (const g of groups.values()) whole += money(costOfNet(g.grams, g.quote, g.itemGrams) ?? 0);
  return { status, perServing: status === "priced" ? money(perServing) : null, wholePackages: status === "priced" ? money(whole) : null, pricedIngredients: priced, requiredIngredients: required.length };
}
