import type { CatalogRecipe, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type {
  IngredientIdentity, PantryItem, ShoppingLine, ShoppingPeriod, ShoppingSource,
} from "@/lib/shopping/types";
import { dateIn, PANTRY_BOX_DAYS } from "./focus";
import { isPlainTapWater, purchaseLineName } from "./purchase-form";
import { purchaseMassGrams } from "./purchase-mass";

export type RecipeUse = {
  recipe: CatalogRecipe;
  localDate: string;
  slotId: string;
  /** Number of recipe servings eaten in this slot, across the period's people. */
  servingsConsumed: number;
  /** Shared cooked batch identifier. Equal IDs buy ingredients once across leftovers. */
  batchId: string | null;
};
export type PackageOption = { identity: IngredientIdentity; grams: number };
export type PriceQuote = {
  identity: IngredientIdentity; packageGrams: number; amount: number;
  currency: string; locale: string; source: string; observedAt: string;
};
export type ShoppingDiff = { lineId: string; previousNeedGrams: number | null;
  nextNeedGrams: number | null; additionalNeedGrams: number | null };
export type ShoppingAggregation = {
  lines: ShoppingLine[];
  diff: ShoppingDiff[];
  price: { estimatedCheckoutAmount: number | null; currency: string | null;
    pricedLines: number; requiredLines: number; budgetMet: boolean | null; unknownReasons: string[] };
  issues: string[];
};
export type AggregateOptions = {
  pantry?: readonly PantryItem[];
  existingLines?: readonly ShoppingLine[];
  packages?: readonly PackageOption[];
  prices?: readonly PriceQuote[];
  /** Resolves compatible canonical purchase identity. Unknown variants must remain distinct. */
  identityFor: (ingredient: RecipeIngredient) => IngredientIdentity | null;
  categoryFor?: (ingredient: RecipeIngredient) => ShoppingLine["category"];
  /** Reference date (YYYY-MM-DD or ISO instant) for 14-day pantry freshness (JD-005). */
  asOf?: string;
};

/**
 * One purchase identity as a map key. An identity with neither a food ref nor a FoodDB id (a pantry
 * photo item the catalog search never resolved, `lib/server/pantry-photo.ts`) gets a key of its own
 * by name: it is never equal to a ref-backed key, so it never counts as stock for a recipe line.
 */
export function identityKey(identity: IngredientIdentity): string {
  if (!identity.foodRefId && !identity.foodDbId) {
    return JSON.stringify(["text", identity.purchaseState, identity.variantKey]);
  }
  return JSON.stringify([identity.foodRefId, identity.foodDbId ?? null,
    identity.catalogFoodRevisionId,
    identity.purchaseState, identity.variantKey]);
}
const round = (value: number) => Math.round(value * 10_000) / 10_000;
/**
 * Whole packages that cover `grams` (audit A018). Both inputs are decimal grams, so an exact
 * multiple can divide to k + 1e-15, and a bought mass is rounded to 4 decimals (up to 0.00005 g
 * off). A remainder under 1 mg is that rounding, never a reason to buy another package.
 */
export function packageCount(grams: number, packageGrams: number): number {
  const ratio = grams / packageGrams;
  const nearest = Math.round(ratio);
  return Math.abs(grams - nearest * packageGrams) < 0.001 ? nearest : Math.ceil(ratio);
}
/** Grams bought as whole packages, or null with no package size. */
export function packageBuyGrams(net: number, packageGrams: number | null): number | null {
  if (net === 0) return 0;
  return packageGrams ? round(packageCount(net, packageGrams) * packageGrams) : null;
}
const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Matches `STALE_AFTER_DAYS` in `lib/shopping/pricing.ts` (JD-010). */
const QUOTE_STALE_AFTER_DAYS = 30;

function calendarDateIn(value: string, zone?: string | null): string | null {
  const trimmed = value.trim();
  if (BARE_DATE.test(trimmed)) return trimmed;
  if (!Number.isFinite(Date.parse(trimmed))) return null;
  return dateIn(trimmed, zone);
}

/** True when a legacy quote's `observedAt` is parseable and within 30 days of `asOf` (JD-010). */
function isPriceQuoteFresh(observedAt: string, asOf: string, zone?: string | null): boolean {
  const observedDate = calendarDateIn(observedAt, zone);
  if (!observedDate) return false;
  const ageDays = (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${observedDate}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(ageDays) && ageDays <= QUOTE_STALE_AFTER_DAYS;
}

/**
 * Local calendar date used to judge 14-day pantry freshness (matching `PANTRY_BOX_DAYS` and SQL
 * `recipe_accept_preview`). Uses explicit `asOf` when supplied; otherwise today in the period's
 * timezone, or `period.startDate` once the period has ended so historical/deterministic fixtures
 * stay anchored to their own dates.
 */
export function pantryAsOfDate(
  period: Pick<ShoppingPeriod, "startDate" | "endDate" | "timezone">,
  asOf?: string,
): string {
  if (asOf) {
    const parsed = calendarDateIn(asOf, period.timezone);
    if (parsed) return parsed;
  }
  const today = dateIn(new Date().toISOString(), period.timezone);
  return period.endDate < today ? period.startDate : today;
}

/**
 * True when a pantry row was confirmed within `PANTRY_BOX_DAYS` (14 days, inclusive) of `asOf`
 * in `zone`. Older or unparseable confirmations are stale and must be asked about instead of
 * subtracted silently (JD-005).
 */
export function isPantryStockFresh(
  item: Pick<PantryItem, "confirmedAt">,
  asOf: string,
  zone?: string | null,
): boolean {
  const confirmedDate = calendarDateIn(item.confirmedAt, zone);
  if (!confirmedDate) return false;
  return asOf <= addDays(confirmedDate, PANTRY_BOX_DAYS);
}

const conversionRank = { known: 0, estimated: 1, unknown: 2 } as const;
/** Preview-only ID. Persistence assigns a UUID; later previews preserve that UUID by identity. */
const stableLineId = (periodId: string, key: string) => `preview:${periodId}:${key}`;
const sameBatch = (a: RecipeUse, b: RecipeUse) => a.batchId !== null && a.batchId === b.batchId
  && a.recipe.revisionId === b.recipe.revisionId;

/** Build a whole-period list from cooked batches, then reserve confirmed pantry once. */
export function aggregateShopping(
  period: ShoppingPeriod, uses: readonly RecipeUse[], options: AggregateOptions,
): ShoppingAggregation {
  const issues: string[] = [];
  const groupedUses: RecipeUse[][] = [];
  for (const use of uses) {
    if (!(use.servingsConsumed > 0) || !Number.isFinite(use.servingsConsumed)) {
      throw new RangeError("Servings consumed must be positive");
    }
    if (use.localDate < period.startDate || use.localDate > period.endDate) {
      throw new RangeError("Recipe use falls outside this shopping period");
    }
    const group = groupedUses.find((rows) => sameBatch(rows[0], use));
    if (group) {
      const firstDay = Date.parse(`${group[0].localDate}T00:00:00Z`) / 86_400_000;
      const useDay = Date.parse(`${use.localDate}T00:00:00Z`) / 86_400_000;
      const startDay = Date.parse(`${period.startDate}T00:00:00Z`) / 86_400_000;
      if (Math.abs(useDay - firstDay) > 2
        || Math.floor((useDay - startDay) / 7) !== Math.floor((firstDay - startDay) / 7)) {
        throw new RangeError("A prepared batch cannot cross its storage window");
      }
      group.push(use);
    } else groupedUses.push([use]);
  }
  const rows = new Map<string, ShoppingLine>();
  for (const group of groupedUses) {
    const recipe = group[0].recipe;
    if (!(recipe.servings > 0)) throw new RangeError("Recipe yield must be positive");
    // Purchase the selected portions, even when several slots share preparation.
    // Rounding a fractional portion to a whole authored batch would overbuy.
    for (const ingredient of recipe.ingredients) {
      // JD-012: plain tap water used as a cooking liquid never becomes a purchase line.
      if (isPlainTapWater(ingredient.name)) continue;
      const identity = options.identityFor(ingredient);
      const rawName = ingredient.name.trim();
      const lineName = purchaseLineName(ingredient);
      const key = identity ? identityKey(identity)
        : `unresolved:${recipe.revisionId}:${ingredient.seq}`;
      const sourceMasses = group.map((use) => ingredient.purchaseGrams === null
        || ingredient.purchaseConversionStatus === "unknown" ? null
        : purchaseMassGrams(ingredient.purchaseGrams, use.servingsConsumed, recipe.servings));
      const need = sourceMasses.some((mass) => mass === null) ? null
        : round(sourceMasses.reduce<number>((sum, mass) => sum + mass!, 0));
      if (need === null) issues.push(`Raw purchase amount for ${ingredient.name} is unknown.`);
      const sources: ShoppingSource[] = group.map((use, index) => ({
        localDate: use.localDate, slotId: use.slotId, recipeId: recipe.recipeId,
        recipeRevisionId: recipe.revisionId, ingredientSeq: ingredient.seq,
        batchId: use.batchId,
        requiredGrams: sourceMasses[index],
        ...(rawName ? { ingredientName: rawName } : {}),
      }));
      const existing = rows.get(key);
      if (existing) {
        // C2: match SQL `min(name collate "C")` so preview and accept choose the same grouped name.
        if (lineName < existing.name) existing.name = lineName;
        existing.needGrams = existing.needGrams === null || need === null
          ? null : round(existing.needGrams + need);
        existing.sources.push(...sources);
        if (ingredient.required) existing.category = "core";
        if (conversionRank[ingredient.purchaseConversionStatus]
          > conversionRank[existing.purchaseConversionStatus]) {
          existing.purchaseConversionStatus = ingredient.purchaseConversionStatus;
        }
      } else {
        rows.set(key, {
          id: stableLineId(period.id, key), periodId: period.id, origin: "plan",
          name: lineName, identity,
          category: options.categoryFor?.(ingredient)
            ?? (ingredient.required ? "core" : "optional_extra"),
          needGrams: need, confirmedStockGrams: null, buyGrams: null,
          packageGrams: null, purchaseConversionStatus: ingredient.purchaseConversionStatus,
          sources, pinned: false, checked: false, note: null, revision: 0,
        });
      }
    }
  }
  const prior = new Map((options.existingLines ?? [])
    .filter((line) => line.periodId === period.id).map((line) => [line.id, line]));
  const priorByIdentity = new Map((options.existingLines ?? [])
    .filter((line) => line.periodId === period.id && line.origin === "plan" && line.identity)
    .map((line) => [identityKey(line.identity!), line]));
  const asOf = pantryAsOfDate(period, options.asOf);
  const pantry = new Map<string, number>();
  const stalePantry = new Map<string, { grams: number; confirmedAt: string }>();
  for (const item of options.pantry ?? []) {
    if (item.userId !== period.userId) continue;
    if (item.confirmedGrams !== null && item.confirmedGrams > 0) {
      const key = identityKey(item.identity);
      if (isPantryStockFresh(item, asOf, period.timezone)) {
        pantry.set(key, (pantry.get(key) ?? 0) + item.confirmedGrams);
      } else {
        const prev = stalePantry.get(key);
        const confirmedAt = prev && prev.confirmedAt > item.confirmedAt ? prev.confirmedAt : item.confirmedAt;
        stalePantry.set(key, { grams: (prev?.grams ?? 0) + item.confirmedGrams, confirmedAt });
      }
    }
  }
  const packageByKey = new Map((options.packages ?? [])
    .filter((pack) => pack.grams > 0).map((pack) => [identityKey(pack.identity), pack.grams]));
  const diff: ShoppingDiff[] = [];
  const lines = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const line of lines) {
    // Keep source ingredient names only when they differ from the final grouped purchase name.
    for (const source of line.sources) {
      if (source.ingredientName === line.name) delete source.ingredientName;
    }
    const key = line.identity ? identityKey(line.identity) : null;
    const priorIdentity = key ? priorByIdentity.get(key) : undefined;
    if (priorIdentity) line.id = priorIdentity.id;
    const available = key ? pantry.get(key) ?? 0 : 0;
    const used = line.needGrams === null ? 0 : Math.min(line.needGrams, available);
    line.confirmedStockGrams = line.needGrams === null ? null : used;
    if (key) pantry.set(key, available - used);
    const stale = key ? stalePantry.get(key) : undefined;
    if (stale) {
      const staleGrams = round(stale.grams);
      const prompt = `Still have ${line.name}? Pantry stock (${Math.round(staleGrams)} g) is over ${PANTRY_BOX_DAYS} days old and was not subtracted.`;
      line.pantryCheck = { staleGrams, confirmedAt: stale.confirmedAt, prompt };
      issues.push(prompt);
    }
    const net = line.needGrams === null ? null : Math.max(0, round(line.needGrams - used));
    const pricedPackage = key ? (options.prices ?? []).find((quote) =>
      identityKey(quote.identity) === key && quote.packageGrams > 0
      && quote.amount > 0 && Number.isFinite(quote.amount)
      && isPriceQuoteFresh(quote.observedAt, asOf, period.timezone)
      && quote.currency === period.currency && quote.locale === period.locale)?.packageGrams : null;
    line.packageGrams = key ? packageByKey.get(key) ?? pricedPackage ?? null : null;
    line.buyGrams = net === null ? null : packageBuyGrams(net, line.packageGrams);
    const old = prior.get(line.id);
    if (old) {
      const additionalNeedGrams = old.needGrams === null || line.needGrams === null
        ? null : Math.max(0, round(line.needGrams - old.needGrams));
      diff.push({ lineId: line.id, previousNeedGrams: old.needGrams,
        nextNeedGrams: line.needGrams, additionalNeedGrams });
      line.pinned = old.pinned;
      line.note = old.note;
      line.revision = old.revision;
      if (old.storePlaceId !== undefined) line.storePlaceId = old.storePlaceId;
      // A previously checked purchase cannot hide newly increased need or buy quantity (JD-006).
      const oldBuy = old.buyGrams ?? (old.needGrams === null ? null
        : Math.max(0, round(old.needGrams - (old.confirmedStockGrams ?? 0))));
      const nextBuy = line.buyGrams ?? net;
      const buyGrew = oldBuy === null || nextBuy === null || nextBuy > oldBuy;
      line.checked = old.checked && additionalNeedGrams === 0 && !buyGrew;
    }
  }
  for (const old of options.existingLines ?? []) {
    if (old.periodId !== period.id || old.origin !== "manual") continue;
    lines.push({ ...old, sources: [...old.sources] });
  }
  const required = lines.filter((line) => line.origin === "plan" && (line.buyGrams ?? 1) > 0);
  const unpricedManual = lines.filter((line) => line.origin === "manual");
  const priceUnknown: string[] = [];
  let amount = 0;
  let pricedLines = 0;
  for (const line of required) {
    if (!line.identity || line.buyGrams === null || line.purchaseConversionStatus !== "known") {
      priceUnknown.push(`Price or purchase quantity for ${line.name} is not reliable.`);
      continue;
    }
    const lineIdentity = line.identity;
    const quote = (options.prices ?? []).find((candidate) => identityKey(candidate.identity) === identityKey(lineIdentity)
      && candidate.packageGrams > 0 && candidate.amount > 0 && Number.isFinite(candidate.amount)
      && candidate.source.trim()
      && candidate.observedAt.trim()
      && isPriceQuoteFresh(candidate.observedAt, asOf, period.timezone)
      && candidate.currency === period.currency
      && candidate.locale === period.locale);
    if (!quote) {
      priceUnknown.push(`No sourced local price for ${line.name}.`);
      continue;
    }
    amount += packageCount(line.buyGrams, quote.packageGrams) * quote.amount;
    pricedLines++;
  }
  if (priceUnknown.length === 0 && unpricedManual.length > 0) {
    priceUnknown.push(
      unpricedManual.length === 1
        ? `Manual item ${unpricedManual[0].name} is not priced.`
        : `${unpricedManual.length} manual items are not priced.`,
    );
  }
  const complete = priceUnknown.length === 0 && period.currency !== null;
  return {
    lines, diff, issues,
    price: {
      estimatedCheckoutAmount: complete ? round(amount) : null,
      currency: period.currency, pricedLines, requiredLines: required.length,
      budgetMet: complete && period.budgetAmount !== null ? amount <= period.budgetAmount : null,
      unknownReasons: priceUnknown,
    },
  };
}
