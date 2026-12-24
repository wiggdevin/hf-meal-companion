import type { DraftItem, ProposeResponse } from "@/lib/capture/types";
import { textNames } from "@/lib/policy/allergens";
import type { PolicyVerdict } from "@/lib/policy/constraints";
import type { DeterministicSanity } from "@/lib/log/sanity-types";
import { attachDeterministicSanity } from "@/lib/server/coach-sanity";

export type ModelItems = {
  items: { label: string; grams: number; qty: number; unit: string; confidence: number; brand?: string }[];
  notes: string[];
};
export type GroundedItem = {
  foodRefId: string | null; catalogFoodRevisionId: number | null;
  grams: number; portionId: number | null; alternatives: DraftItem["alternatives"]; autoResolved: boolean;
};
export type DraftContext = {
  draftId: string; method: ProposeResponse["method"]; spend: { usedToday: number; softCap: number };
  notes?: string[]; labelFood?: ProposeResponse["labelFood"]; timings?: ProposeResponse["timings"];
};

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
/** Reads a label with the app's own allergen words, so cocoa butter and coconut milk are not dairy here either. */
export function allergenTagsFromIngredients(text: string | undefined | null): string[] | null {
  if (!text || text.trim().length === 0) return null;
  // A "Contains" line often has no commas: "soy milk egg" names milk there, and "almond milk chocolate" names it anywhere.
  const apart = text.replace(/\b(?:contains?|allergens?)\b[^.]*/gi, (line) => line.replace(/\s(?=milk\b)/gi, ", "))
    .replace(/\s(?=(?:milk chocolate|butterfat)\b)/gi, ", ");
  return ["gluten", "dairy", "apple"].filter((tag) => textNames(tag, apart));
}

export function buildDraft(
  parsed: ModelItems, grounded: GroundedItem[], policy: PolicyVerdict[], ctx: DraftContext,
  runDeterministic: DeterministicSanity,
): ProposeResponse {
  const items: DraftItem[] = parsed.items.map((item, seq) => ({
    seq, label: item.label,
    foodRefId: grounded[seq]?.foodRefId ?? null,
    catalogFoodRevisionId: grounded[seq]?.catalogFoodRevisionId ?? null,
    grams: grounded[seq]?.grams ?? item.grams, qty: item.qty, unit: item.unit,
    portionId: grounded[seq]?.portionId ?? null, confidence: clamp01(item.confidence),
    policy: policy[seq] ?? { verdict: "unverified" },
    alternatives: grounded[seq]?.alternatives ?? [], autoResolved: grounded[seq]?.autoResolved ?? false,
  }));
  return attachDeterministicSanity({
    draftId: ctx.draftId, method: ctx.method, items,
    ...(ctx.labelFood ? { labelFood: ctx.labelFood } : {}),
    notes: [...parsed.notes, ...(ctx.notes ?? []),
      ...(ctx.method === "photo" && items.length > 0
        ? ["Photo portions are estimates. Check the grams against a scale, or choose a portion below."] : [])],
    spend: ctx.spend, ...(ctx.timings ? { timings: ctx.timings } : {}),
  }, { deterministic: runDeterministic });
}
