/**
 * Real-purchase rules for shopping lines (JADOS 04a / JD-012):
 *  - Plain tap water used as a cooking liquid never becomes a purchase line (bottled, sparkling,
 *    mineral, spring, coconut, or any water the person added manually stays).
 *  - A cooked recipe ingredient becomes its raw purchase form with the raw weight ONLY when a
 *    known raw purchase conversion is already present (`purchaseGrams !== null` and
 *    `purchaseConversionStatus !== "unknown"`). Otherwise the line is kept with unknown weight and
 *    labeled honestly — never inventing a weight or conversion factor.
 *
 * Pure; no I/O. Mirrored in SQL by `_shopping_is_plain_tap_water`, `_shopping_purchase_state`, and
 * `_shopping_purchase_name` in `20270119090000_jados_shopping_meal_diners_and_purchase_form.sql`.
 */
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";
import type { IngredientIdentity, ShoppingLine } from "@/lib/shopping/types";

/** Plain tap water and temperature/filtered cooking-water qualifiers; excludes bottled/sparkling/etc. */
const PLAIN_TAP_WATER =
  /^(?:(?:(?:tap|plain|municipal|filtered|cold|cool|chilled|ice|warm|lukewarm|tepid|hot|boiling|room[- ]temperature) )+water|water(?:(?:, | \()(?:tap|plain|municipal|filtered|cold|cool|chilled|ice|warm|lukewarm|tepid|hot|boiling|room[- ]temperature)\)?)*)$/;

const READY_TO_EAT = /^ready[- ]to[- ]eat(?:\s|$)/i;

const COOKED_SEGMENT =
  /^(?:cooked|roasted|boiled|hard-boiled|soft-boiled|baked|broiled|grilled|steamed|poached|pan-fried|saut[eé]ed|braised|fried|scrambled|peeled & cooked|peeled & boiled)$/i;

const COOKED_PREFIX =
  /^(?:(?:cooked|roasted|boiled|hard-boiled|soft-boiled|baked|broiled|grilled|steamed|poached|pan-fried|saut[eé]ed|braised|fried|scrambled)\s+)+/i;

export const RAW_WEIGHT_UNKNOWN_SUFFIX = " (raw weight unknown)";

/** True only for plain tap / cooking water; false for bottled, sparkling, mineral, coconut, etc. */
export function isPlainTapWater(name: string): boolean {
  const normalized = name.trim().toLowerCase().replace(/\s+/g, " ");
  return normalized.length > 0 && PLAIN_TAP_WATER.test(normalized);
}

/** True for ingredients explicitly meant to be bought ready-to-eat (no-cook recipes). */
export function isReadyToEatName(name: string): boolean {
  return READY_TO_EAT.test(name.trim());
}

/** True when a cooked ingredient already carries a known or estimated raw purchase mass. */
export function hasKnownRawConversion(
  ingredient: Pick<RecipeIngredient, "state" | "purchaseGrams" | "purchaseConversionStatus">,
): boolean {
  return ingredient.state === "cooked"
    && ingredient.purchaseGrams !== null
    && ingredient.purchaseConversionStatus !== "unknown";
}

/**
 * Strips cooking-state adjectives and trailing descriptors from a cooked ingredient name
 * ("Rice, cooked" → "Rice", "cooked lean ground beef" → "lean ground beef",
 * "roasted chicken breast" → "chicken breast"). Ready-to-eat items stay unchanged.
 */
export function rawPurchaseName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || isReadyToEatName(trimmed)) return trimmed;
  const segments = trimmed.split(",").map((part) => part.trim()).filter(Boolean);
  const kept = segments.length > 0
    ? [segments[0], ...segments.slice(1).filter((part) => !COOKED_SEGMENT.test(part))].join(", ")
    : trimmed;
  const stripped = kept.replace(COOKED_PREFIX, "").trim();
  return stripped || trimmed;
}

/**
 * The purchase state stored in `IngredientIdentity` and matched in SQL `recipe_accept_preview`.
 * A non-ready-to-eat cooked ingredient with a known raw `purchaseGrams` becomes `"raw"`; one
 * without a known raw conversion stays `"cooked"` so it is never conflated with raw stock.
 */
export function purchaseStateFor(
  ingredient: Pick<RecipeIngredient, "name" | "state" | "purchaseGrams" | "purchaseConversionStatus">,
): IngredientIdentity["purchaseState"] {
  if (hasKnownRawConversion(ingredient) && !isReadyToEatName(ingredient.name)) return "raw";
  return ingredient.state;
}

/**
 * Shopping-line display name matching SQL `_shopping_purchase_name`:
 *  - Raw / as-purchased / ready-to-eat ingredients keep their trimmed name.
 *  - Cooked ingredients with a known raw weight become their raw purchase name ("Rice").
 *  - Cooked ingredients without a known raw weight keep the line and label it honestly
 *    ("Rice (raw weight unknown)"), never inventing a weight or conversion factor.
 */
export function purchaseLineName(
  ingredient: Pick<RecipeIngredient, "name" | "state" | "purchaseGrams" | "purchaseConversionStatus">,
): string {
  const trimmed = ingredient.name.trim();
  if (ingredient.state !== "cooked" || isReadyToEatName(trimmed)) return trimmed;
  const base = rawPurchaseName(trimmed);
  if (hasKnownRawConversion(ingredient)) return base;
  return `${base}${RAW_WEIGHT_UNKNOWN_SUFFIX}`;
}

/** True for a plan line derived from a cooked ingredient whose raw purchase weight is unknown. */
export function isCookedUnknownRaw(
  line: Pick<ShoppingLine, "origin" | "identity" | "needGrams" | "purchaseConversionStatus">,
): boolean {
  return line.origin === "plan"
    && line.identity?.purchaseState === "cooked"
    && (line.needGrams === null || line.purchaseConversionStatus === "unknown");
}
