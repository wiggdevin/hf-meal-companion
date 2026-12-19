// Purchase-form rules mirrored in SQL (_shopping_is_plain_tap_water, _shopping_purchase_state, _shopping_purchase_name).
import type { RecipeIngredient } from "@/lib/recipe-catalog/types";
import type { IngredientIdentity, ShoppingLine } from "@/lib/shopping/types";

const PLAIN_TAP_WATER = /^(?:(?:(?:tap|plain|municipal|filtered|cold|cool|chilled|ice|warm|lukewarm|tepid|hot|boiling|room[- ]temperature) )+water|water(?:(?:, | \()(?:tap|plain|municipal|filtered|cold|cool|chilled|ice|warm|lukewarm|tepid|hot|boiling|room[- ]temperature)\)?)*)$/;
const READY_TO_EAT = /^ready[- ]to[- ]eat(?:\s|$)/i;
const COOKED_WORDS = "cooked|roasted|boiled|hard-boiled|soft-boiled|baked|broiled|grilled|steamed|poached|pan-fried|saut[eé]ed|braised|fried|scrambled";
const COOKED_SEGMENT = new RegExp(`^(?:${COOKED_WORDS}|peeled & cooked|peeled & boiled)$`, "i");
const COOKED_PREFIX = new RegExp(`^(?:(?:${COOKED_WORDS})\\s+)+`, "i");

export const isPlainTapWater = (name: string) => {
  const n = name.trim().toLowerCase().replace(/\s+/g, " ");
  return Boolean(n && PLAIN_TAP_WATER.test(n));
};
export const isReadyToEatName = (name: string) => READY_TO_EAT.test(name.trim());
export const hasKnownRawConversion = (i: Pick<RecipeIngredient, "state" | "purchaseGrams" | "purchaseConversionStatus">) =>
  i.state === "cooked" && i.purchaseGrams !== null && i.purchaseConversionStatus !== "unknown";

export function rawPurchaseName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || isReadyToEatName(trimmed)) return trimmed;
  const segs = trimmed.split(",").map((p) => p.trim()).filter(Boolean);
  const kept = segs.length ? [segs[0], ...segs.slice(1).filter((p) => !COOKED_SEGMENT.test(p))].join(", ") : trimmed;
  return kept.replace(COOKED_PREFIX, "").trim() || trimmed;
}
export const purchaseStateFor = (i: Pick<RecipeIngredient, "name" | "state" | "purchaseGrams" | "purchaseConversionStatus">): IngredientIdentity["purchaseState"] =>
  hasKnownRawConversion(i) && !isReadyToEatName(i.name) ? "raw" : i.state;
export const purchaseLineName = (i: Pick<RecipeIngredient, "name" | "state">) =>
  i.state === "cooked" ? rawPurchaseName(i.name) : i.name.trim();
export const isCookedUnknownRaw = (line: Pick<ShoppingLine, "origin" | "identity" | "needGrams" | "purchaseConversionStatus">) =>
  line.origin === "plan" && line.identity?.purchaseState === "cooked" && (line.needGrams === null || line.purchaseConversionStatus === "unknown");
