/**
 * Price book arithmetic (Phase 20 1a, spec D3-D7). Pure and I/O free: the server and the phone
 * import it and must get the same numbers. It does not touch the planner or `aggregateShopping`.
 */
import type { CatalogRecipe, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { dbFood } from "@/lib/food-db";
import { identityKey, packageCount } from "./aggregate";
import { normalizedNameKey } from "./name-key";
import {
  PRICE_MODES,
  type IngredientIdentity, type PriceMode, type ShoppingLine, type ShoppingPeriod, type ShoppingPurchaseWindow,
} from "./types";

export { PRICE_MODES, type PriceMode };

export const PRICE_MODE_OPTIONS: readonly {
  value: PriceMode;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    value: "save_money",
    label: "Save money",
    shortLabel: "Save money",
    description: "Selects the lowest comparable total across priced stores without hiding missing prices.",
  },
  {
    value: "balanced",
    label: "Balanced",
    shortLabel: "Balanced",
    description: "Prefers one convenient stop within your budget using recent prices.",
  },
  {
    value: "premium",
    label: "Premium",
    shortLabel: "Premium",
    description: "Favors your chosen stores and preferred quality within budget; never invents prices.",
  },
];

export function isPriceMode(value: unknown): value is PriceMode {
  return typeof value === "string" && (PRICE_MODES as readonly string[]).includes(value);
}

export function normalizePriceMode(value: unknown): PriceMode {
  return isPriceMode(value) ? value : "balanced";
}

export function priceModeLabel(mode: PriceMode | undefined): string {
  const normalized = normalizePriceMode(mode);
  return PRICE_MODE_OPTIONS.find((option) => option.value === normalized)?.label ?? "Balanced";
}

export type PriceUnit = "g" | "kg" | "oz" | "lb" | "ml" | "l" | "fl_oz" | "each";
export type QuoteBasis = "package" | "per_weight" | "each";
export type PriceBookQuote = {
  id: string;
  /** `identityKey(identity)`, or "name:" + normalized full name (D4). */
  key: string;
  storeId: string | null;
  storeName: string | null;
  basis: QuoteBasis;
  /** > 0, in `currency`. */
  amount: number;
  /** As typed, for the prefill. */
  quantity: number;
  unit: PriceUnit;
  /** Grams of the whole typed quantity (package: package grams; per_weight: grams the price covers). */
  gramsPerUnit: number | null;
  currency: string;
  source: "manual" | "receipt" | "api" | "crowd";
  observedAt: string;
  createdAt: string;
};

export const VALID_BASIS_UNITS: Record<QuoteBasis, readonly PriceUnit[]> = {
  package: ["g", "kg", "oz", "lb", "ml", "l", "fl_oz"],
  per_weight: ["g", "kg", "oz", "lb"],
  each: ["each"],
};

export const STALE_AFTER_DAYS = 30;

const MASS_GRAMS: Partial<Record<PriceUnit, number>> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 };
const VOLUME_ML: Partial<Record<PriceUnit, number>> = { ml: 1, l: 1000, fl_oz: 29.5735295625 };
const PORTION_ML: Record<string, number> = {
  cup: 236.5882365, tbsp: 14.78676478125, tablespoon: 14.78676478125,
  tsp: 4.92892159375, teaspoon: 4.92892159375, "fl oz": 29.5735295625, ml: 1,
};

const money = (value: number) => Math.round(value * 100) / 100;

/** Grams per ml from the food's own FOOD_DB volume portion, or null when it has none. */
function gramsPerMl(foodDbId: string | null | undefined): number | null {
  const food = foodDbId ? dbFood(foodDbId) : undefined;
  if (!food) return null;
  for (const portion of food.portions) {
    if (!(portion.grams > 0)) continue;
    const match = /^(\d+(?:\.\d+)?)\s*(cup|tbsp|tablespoon|tsp|teaspoon|fl oz|ml)s?(?:\s*\(.*\))?$/i.exec(portion.label.trim());
    if (!match) continue;
    const count = Number(match[1]);
    if (!(count > 0)) continue;
    return portion.grams / (count * PORTION_ML[match[2].toLowerCase()]);
  }
  return null;
}

/**
 * Grams of the whole typed quantity, or null. Mass units convert exactly; a volume unit converts
 * only through that food's own volume portion; "each" has no grams here (D5 takes item grams from
 * the food). The price route stores this as `grams_per_unit`.
 */
export function quoteGramsPerUnit(input: {
  basis: QuoteBasis; quantity: number; unit: PriceUnit; foodDbId?: string | null;
}): number | null {
  const { basis, quantity, unit } = input;
  if (!(quantity > 0) || !Number.isFinite(quantity)) return null;
  if (!VALID_BASIS_UNITS[basis].includes(unit) || unit === "each") return null;
  const massFactor = MASS_GRAMS[unit];
  if (massFactor !== undefined) return quantity * massFactor;
  const mlFactor = VOLUME_ML[unit];
  if (mlFactor === undefined) return null;
  const density = gramsPerMl(input.foodDbId);
  return density === null ? null : quantity * mlFactor * density;
}

const ONE_ITEM = /^1 (medium|large|small|whole|piece|fillet|fruit)(?:\s*\(.*\))?$/i;

/**
 * Single-item gram weights for loose produce whose USDA FoodData Central SR Legacy entries in
 * `lib/food-db.json` carry named-item or fruit labels rather than `1 medium` (JD-008):
 * - avocado: 201 g — USDA FoodData Central SR Legacy FDC ID 171705
 *   ("Avocados, raw, all commercial varieties", "1 avocado, NS as to Florida or California")
 * - cucumber: 301 g — USDA FoodData Central SR Legacy FDC ID 168409
 *   ("Cucumber, with peel, raw", "1 cucumber (8-1/4\")")
 * - lemon: 58 g — USDA FoodData Central SR Legacy FDC ID 167746
 *   ("Lemons, raw, without peel", "1 fruit (2-1/8\" dia)")
 * - lime: 67 g — USDA FoodData Central SR Legacy FDC ID 168155
 *   ("Limes, raw", "1 fruit (2\" dia)")
 */
const LOOSE_PRODUCE_ITEM_GRAMS: Readonly<Record<string, number>> = {
  avocado: 201,
  cucumber: 301,
  lemon: 58,
  lime: 67,
};

/**
 * Grams of one item from a portion whose label counts exactly one item. "1 medium" wins, then the
 * listed order, then the documented USDA loose-produce single-item table. The `isDefault` flag is
 * never used. Null when the food has none.
 */
export function foodItemGrams(foodDbId: string | null | undefined): number | null {
  const food = foodDbId ? dbFood(foodDbId) : undefined;
  if (!food) return null;
  const items = food.portions.filter((p) => p.grams > 0 && ONE_ITEM.test(p.label.trim()));
  const pick = items.find((p) => /^1 medium\b/i.test(p.label.trim())) ?? items[0];
  if (pick) return pick.grams;
  return LOOSE_PRODUCE_ITEM_GRAMS[food.id] ?? null;
}

/** The key a quote for this line is stored under (D4). */
export function quoteKeyForLine(line: { identity: IngredientIdentity | null; name: string }): string {
  return line.identity ? identityKey(line.identity) : `name:${normalizedNameKey(line.name)}`;
}

export type PickOptions = {
  key: string;
  currency: string;
  storeId?: string | null;
  /** When true (JD-007), only quotes for `storeId` count — never fall back to other stores. */
  strictStore?: boolean;
  /** JADOS 04a price strategy. Ignored when `strictStore` is true with a single store's quotes. */
  priceMode?: PriceMode;
  asOf: string;
  itemGrams: number | null;
  /** Net grams needed for this line so `save_money` compares actual payable checkout cost (whole packages). */
  netGrams?: number | null;
  /** Per-window positive net grams for windowed lines so `save_money` compares summed checkout cost. */
  windowNets?: readonly number[];
  /** A manual line without grams: any quote is compatible and costs its amount. */
  gramless?: boolean;
};
export type PickResult = {
  quote: PriceBookQuote | null;
  /** No fresh quote fits, but a stale one does. Display only, never a total. */
  staleOnly: boolean;
  /** Fresh quotes match the key but none can price this line (no item weight, no grams). */
  incompatible: boolean;
};

const dayNumber = (iso: string): number => {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(iso)?.[0];
  return day ? Date.parse(`${day}T00:00:00Z`) / 86_400_000 : NaN;
};
const instant = (iso: string): number => {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? 0 : value;
};
function newestFirst(a: PriceBookQuote, b: PriceBookQuote): number {
  return instant(b.observedAt) - instant(a.observedAt)
    || instant(b.createdAt) - instant(a.createdAt)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function comparableCostOf(
  quote: PriceBookQuote,
  opts: Pick<PickOptions, "itemGrams" | "gramless" | "netGrams" | "windowNets">,
): number {
  if (opts.gramless === true) return quote.amount;
  if (opts.windowNets && opts.windowNets.length > 0) {
    let total = 0;
    for (const wNet of opts.windowNets) {
      if (wNet <= 0) continue;
      const c = costOfNet(wNet, quote, opts.itemGrams);
      if (c === null) return Number.POSITIVE_INFINITY;
      total += money(c);
    }
    return total;
  }
  if (opts.netGrams != null && opts.netGrams > 0) {
    const c = costOfNet(opts.netGrams, quote, opts.itemGrams);
    return c === null ? Number.POSITIVE_INFINITY : money(c);
  }
  if (quote.basis === "each") {
    return opts.itemGrams && opts.itemGrams > 0 ? quote.amount / opts.itemGrams : Number.POSITIVE_INFINITY;
  }
  return quote.gramsPerUnit && quote.gramsPerUnit > 0
    ? quote.amount / quote.gramsPerUnit
    : Number.POSITIVE_INFINITY;
}

/** D3. The same answer for any input order. */
export function pickQuote(quotes: readonly PriceBookQuote[], opts: PickOptions): PickResult {
  const asOfDay = dayNumber(opts.asOf);
  const strict = opts.strictStore === true;
  const mode = normalizePriceMode(opts.priceMode);
  const matching = quotes.filter((q) => q.key === opts.key && q.currency === opts.currency
    && q.amount > 0 && Number.isFinite(q.amount) && Boolean(q.source)
    && (!strict || (Boolean(opts.storeId) && q.storeId === opts.storeId)));
  const dated = matching.map((q) => ({ q, age: asOfDay - dayNumber(q.observedAt) }))
    .filter(({ age }) => !Number.isNaN(age));
  const fresh = dated.filter(({ age }) => age <= STALE_AFTER_DAYS).map(({ q }) => q);
  const old = dated.filter(({ age }) => age > STALE_AFTER_DAYS).map(({ q }) => q);
  const compatible = (q: PriceBookQuote) => opts.gramless === true
    || (q.basis === "each" ? (opts.itemGrams ?? 0) > 0 : (q.gramsPerUnit ?? 0) > 0);
  const compareByMode = (a: PriceBookQuote, b: PriceBookQuote): number => {
    if (mode === "save_money") {
      const diff = comparableCostOf(a, opts) - comparableCostOf(b, opts);
      if (Math.abs(diff) > 1e-9) return diff;
    }
    return newestFirst(a, b);
  };
  const choose = (pool: PriceBookQuote[]): PriceBookQuote | null => {
    const ok = pool.filter(compatible);
    const sameStore = opts.storeId ? ok.filter((q) => q.storeId === opts.storeId) : [];
    const from = sameStore.length > 0 ? sameStore : ok;
    return [...from].sort(compareByMode)[0] ?? null;
  };
  const quote = choose(fresh);
  if (quote) return { quote, staleOnly: false, incompatible: false };
  return { quote: null, staleOnly: choose(old) !== null,
    incompatible: fresh.length > 0 };
}

/** Cost of `net` grams under one quote (D5), or null when the quote cannot price grams. */
export function costOfNet(net: number, quote: PriceBookQuote, itemGrams: number | null): number | null {
  if (net === 0) return 0;
  if (quote.basis === "package") {
    return quote.gramsPerUnit && quote.gramsPerUnit > 0
      ? packageCount(net, quote.gramsPerUnit) * quote.amount : null;
  }
  if (quote.basis === "per_weight") {
    return quote.gramsPerUnit && quote.gramsPerUnit > 0
      ? (net / quote.gramsPerUnit) * quote.amount : null;
  }
  return itemGrams && itemGrams > 0 ? packageCount(net, itemGrams) * quote.amount : null;
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
/** Net grams: `buyGrams` when set, else need less confirmed stock; null when need is unknown. */
export function netGrams(row: { needGrams: number | null; confirmedStockGrams: number | null;
  buyGrams: number | null }): number | null {
  if (row.buyGrams !== null) return row.buyGrams;
  if (row.needGrams === null) return null;
  return Math.max(0, round4(row.needGrams - (row.confirmedStockGrams ?? 0)));
}

export type LineCostEntry = {
  amount: number | null; knownAmount: number; quoteId: string | null; stale: boolean;
  windows?: Record<string, { amount: number | null; quoteId: string | null }>;
};
export type LineCostResult = LineCostEntry & { reason: string | null };

const REASON_ITEM = "Priced per item, item weight unknown.";
const REASON_VOLUME = "Priced by volume, weight unknown.";

function noQuoteReason(pick: PickResult, quotes: readonly PriceBookQuote[], key: string,
  currency: string, storeId?: string | null, strictStore?: boolean): string {
  if (pick.staleOnly) return "Only an old price is on file.";
  if (pick.incompatible) {
    const fresh = quotes.filter((q) => q.key === key && q.currency === currency && q.amount > 0
      && (!strictStore || (Boolean(storeId) && q.storeId === storeId)));
    if (fresh.some((q) => q.basis === "each")) return REASON_ITEM;
    if (fresh.some((q) => q.basis === "package")) return REASON_VOLUME;
  }
  return "No price on file.";
}

/**
 * D5 for one line, with its purchase windows (empty for a list that is not windowed). `quote` is
 * the picked quote; with none the line is unpriced and `reason` says why.
 */
export function lineCost(input: {
  line: ShoppingLine; windows?: readonly ShoppingPurchaseWindow[];
  quotes: readonly PriceBookQuote[]; currency: string; storeId?: string | null;
  /** When true (JD-007), only quotes for `storeId` count (no fallback to other stores). */
  strictStore?: boolean;
  priceMode?: PriceMode;
  asOf: string;
}): LineCostResult {
  const { line, quotes, currency } = input;
  const windows = input.windows ?? [];
  const itemGrams = foodItemGrams(line.identity?.foodDbId);
  const net = netGrams(line);
  const gramless = line.origin === "manual" && net === null;
  const key = quoteKeyForLine(line);
  const strictStore = input.strictStore === true;
  const storeId = strictStore ? (input.storeId ?? null) : (input.storeId ?? line.storePlaceId ?? null);
  const windowNets = windows.length > 0
    ? windows.map((w) => netGrams(w)).filter((n): n is number => n !== null && n > 0)
    : undefined;
  const pick = pickQuote(quotes, { key, currency, storeId, strictStore, priceMode: input.priceMode, asOf: input.asOf,
    itemGrams, netGrams: net, windowNets, gramless });
  const quote = pick.quote;
  const unpriced = (reason: string): LineCostResult => ({ amount: null, knownAmount: 0,
    quoteId: null, stale: pick.staleOnly, reason });
  if (gramless) {
    return quote ? { amount: money(quote.amount), knownAmount: money(quote.amount),
      quoteId: quote.id, stale: false, reason: null }
      : unpriced(noQuoteReason(pick, quotes, key, currency, storeId, strictStore));
  }
  if (line.purchaseConversionStatus !== "known") {
    return unpriced("Purchase quantity is not reliable.");
  }
  if (windows.length === 0) {
    if (net === null) return unpriced("Quantity is unknown.");
    if (!quote) return unpriced(noQuoteReason(pick, quotes, key, currency, storeId, strictStore));
    const cost = costOfNet(net, quote, itemGrams);
    if (cost === null) return unpriced(noQuoteReason({ ...pick, incompatible: true }, quotes, key, currency, storeId, strictStore));
    return { amount: money(cost), knownAmount: money(cost), quoteId: quote.id, stale: false, reason: null };
  }
  const perWindow: Record<string, { amount: number | null; quoteId: string | null }> = {};
  let known = 0;
  let missing = 0;
  for (const window of windows) {
    const wNet = netGrams(window);
    if (wNet === 0) { perWindow[window.id] = { amount: 0, quoteId: null }; continue; }
    const cost = wNet !== null && quote ? costOfNet(wNet, quote, itemGrams) : null;
    if (cost === null) { missing++; perWindow[window.id] = { amount: null, quoteId: null }; continue; }
    perWindow[window.id] = { amount: money(cost), quoteId: quote!.id };
    known += money(cost);
  }
  const knownAmount = money(known);
  return { amount: missing === 0 ? knownAmount : null, knownAmount,
    quoteId: quote && Object.values(perWindow).some((w) => w.quoteId) ? quote.id : null,
    stale: pick.staleOnly, windows: perWindow,
    reason: missing === 0 ? null
      : quote ? `${missing} of ${windows.length} windows could not be priced.`
        : noQuoteReason(pick, quotes, key, currency, storeId, strictStore) };
}

export type PriceSummary = {
  currency: string | null;
  requiredLines: number;
  pricedLines: number;
  unpricedLines: number;
  manualLines: number;
  knownSubtotal: number;
  estimatedCheckoutAmount: number | null;
  inCartAmount: number;
  budgetAmount: number | null;
  budgetMet: boolean | null;
  overBudgetAtLeast: number | null;
  staleLines: number;
  unknownReasons: string[];
  readComplete: boolean;
  lineCost: Record<string, LineCostEntry>;
};

export const NO_CURRENCY_REASON = "Set a currency to price this list.";

/** Does a plan line need buying? False only when every net is known to be 0 g. */
function needsBuying(line: ShoppingLine, windows: readonly ShoppingPurchaseWindow[]): boolean {
  if (windows.length > 0) return windows.some((w) => netGrams(w) !== 0);
  return netGrams(line) !== 0;
}

/** D6. The whole list's price summary. */
export function priceList(input: {
  period: Pick<ShoppingPeriod, "currency" | "budgetAmount"> & { priceMode?: PriceMode };
  lines: readonly ShoppingLine[];
  windows: readonly ShoppingPurchaseWindow[];
  quotes: readonly PriceBookQuote[];
  storeId?: string | null;
  /** When true (JD-007), only quotes for `storeId` count — missing lines stay unpriced and the
   *  checkout total stays null so a partial single-store basket is never compared as complete. */
  strictStore?: boolean;
  priceMode?: PriceMode;
  asOf: string;
  readComplete: boolean;
}): PriceSummary {
  const { period, readComplete } = input;
  const mode = normalizePriceMode(input.priceMode ?? period.priceMode);
  const currency = period.currency;
  const windowsByLine = new Map<string, ShoppingPurchaseWindow[]>();
  for (const w of input.windows) {
    const rows = windowsByLine.get(w.lineId) ?? [];
    rows.push(w);
    windowsByLine.set(w.lineId, rows);
  }
  const summary: PriceSummary = {
    currency, requiredLines: 0, pricedLines: 0, unpricedLines: 0, manualLines: 0,
    knownSubtotal: 0, estimatedCheckoutAmount: null, inCartAmount: 0,
    budgetAmount: period.budgetAmount, budgetMet: null, overBudgetAtLeast: null,
    staleLines: 0, unknownReasons: [], readComplete, lineCost: {},
  };
  let subtotal = 0;
  let inCart = 0;
  for (const line of input.lines) {
    const manual = line.origin === "manual";
    const windows = manual ? [] : windowsByLine.get(line.id) ?? [];
    if (!manual && !needsBuying(line, windows)) continue;
    summary.requiredLines++;
    if (manual) summary.manualLines++;
    if (currency === null) {
      summary.unpricedLines++;
      summary.lineCost[line.id] = { amount: null, knownAmount: 0, quoteId: null, stale: false };
      continue;
    }
    const { reason, ...cost } = lineCost({ line, windows, quotes: input.quotes, currency,
      storeId: input.storeId, strictStore: input.strictStore, priceMode: mode, asOf: input.asOf });
    summary.lineCost[line.id] = cost;
    subtotal += cost.knownAmount;
    if (cost.stale) summary.staleLines++;
    if (cost.amount === null) {
      summary.unpricedLines++;
      summary.unknownReasons.push(`${line.name}: ${reason ?? "Not priced."}`);
    } else summary.pricedLines++;
    if (cost.windows) {
      for (const w of windows) {
        const entry = cost.windows[w.id];
        if (w.checked && entry?.amount) inCart += entry.amount;
      }
    } else if (line.checked && cost.amount !== null) inCart += cost.amount;
  }
  if (currency === null) summary.unknownReasons.unshift(NO_CURRENCY_REASON);
  if (!readComplete) summary.unknownReasons.push("The list was only partly read.");
  summary.knownSubtotal = money(subtotal);
  summary.inCartAmount = money(inCart);
  const complete = readComplete && currency !== null && summary.unpricedLines === 0;
  if (complete) {
    summary.estimatedCheckoutAmount = summary.knownSubtotal;
    if (period.budgetAmount !== null) {
      summary.budgetMet = summary.knownSubtotal <= period.budgetAmount;
    }
  } else if (period.budgetAmount !== null && summary.knownSubtotal > period.budgetAmount) {
    summary.overBudgetAtLeast = money(summary.knownSubtotal - period.budgetAmount);
  }
  return summary;
}

function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** The meter's words (D6 table). One function writes every state. */
export function meterWords(summary: PriceSummary,
  opts: { storeName?: string | null; shopMode?: boolean } = {}): string {
  const { currency } = summary;
  if (currency === null) return "Set a currency to see prices.";
  const fmt = (n: number) => formatMoney(n, currency);
  const counts = `${summary.pricedLines} of ${summary.requiredLines} priced`;
  const where = opts.shopMode && opts.storeName ? `at ${opts.storeName}` : "any store";
  const budget = summary.budgetAmount;
  const complete = summary.estimatedCheckoutAmount !== null;
  const parts: string[] = [];
  if (budget === null) {
    parts.push(summary.requiredLines === 0 && summary.readComplete ? "Nothing to buy"
      : `${complete ? "Total" : "Known so far"} ${fmt(summary.knownSubtotal)} · ${counts}`);
  } else if (complete) {
    parts.push(summary.budgetMet
      ? `${fmt(summary.knownSubtotal)} of ${fmt(budget)} · Under budget`
      : `${fmt(summary.knownSubtotal)} of ${fmt(budget)} · Over budget by ${fmt(summary.knownSubtotal - budget)}`);
  } else if (summary.overBudgetAtLeast !== null) {
    parts.push(`Over budget by at least ${fmt(summary.overBudgetAtLeast)} · ${counts}`);
  } else {
    const rest = summary.unpricedLines > 0 ? `${summary.unpricedLines} not priced`
      : "list not fully read";
    parts.push(`Known so far ${fmt(summary.knownSubtotal)} of ${fmt(budget)} · ${rest}`);
  }
  // A cut-off read never reads as the whole list: every partial state says so (D6).
  if (!summary.readComplete && !parts[0].endsWith("list not fully read")) parts.push("list not fully read");
  parts.push(where);
  if (opts.shopMode) parts.push(`In cart ${fmt(summary.inCartAmount)}`);
  return parts.join(" · ");
}

export type RecipeCost = {
  status: "priced" | "partial" | "unknown";
  perServing: number | null;
  wholePackages: number | null;
  pricedIngredients: number;
  requiredIngredients: number;
};

/** D7. Required ingredients only, no store, newest fresh quote from any store. */
export function recipeServingCost(recipe: CatalogRecipe, quotes: readonly PriceBookQuote[],
  opts: { identityFor: (ingredient: RecipeIngredient) => IngredientIdentity | null;
    currency: string; asOf: string }): RecipeCost {
  const required = recipe.ingredients.filter((i) => i.required);
  const groups = new Map<string, { grams: number; quote: PriceBookQuote; itemGrams: number | null }>();
  let priced = 0;
  let perServing = 0;
  for (const ingredient of required) {
    const identity = opts.identityFor(ingredient);
    if (!identity || ingredient.purchaseConversionStatus !== "known"
      || ingredient.purchaseGrams === null) continue;
    const itemGrams = foodItemGrams(identity.foodDbId);
    const key = identityKey(identity);
    const { quote } = pickQuote(quotes, { key, currency: opts.currency, storeId: null,
      asOf: opts.asOf, itemGrams });
    if (!quote) continue;
    const gramsPer = quote.basis === "each" ? itemGrams : quote.gramsPerUnit;
    if (!gramsPer || !(gramsPer > 0)) continue;
    priced++;
    perServing += (ingredient.purchaseGrams / recipe.servings) * (quote.amount / gramsPer);
    const group = groups.get(key);
    if (group) group.grams += ingredient.purchaseGrams;
    else groups.set(key, { grams: ingredient.purchaseGrams, quote, itemGrams });
  }
  const status = required.length > 0 && priced === required.length ? "priced"
    : priced === 0 ? "unknown" : "partial";
  let whole = 0;
  if (status === "priced") {
    for (const g of groups.values()) whole += money(costOfNet(g.grams, g.quote, g.itemGrams) ?? 0);
  }
  return { status, perServing: status === "priced" ? money(perServing) : null,
    wholePackages: status === "priced" ? money(whole) : null,
    pricedIngredients: priced, requiredIngredients: required.length };
}
