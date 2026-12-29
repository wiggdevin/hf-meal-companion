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
/** Behind these words allergens are often listed without commas: "soy milk egg" is soy, milk and egg. */
const STATEMENT = /\b(?:contain(?:s|ing)?|allerg\w*|advice|traces?|shared|equipment|facilit\w*|factory|handles?|process(?:es|ed(?!\s+with\s+alkali))?)\b(?:[^.]|\.(?=\d))*/gi;
const PLANTS = "coconuts?|almonds?|cashews?|oats?|rice|soya?|soybeans?|peanuts?|hazelnuts?|cocoa";
/** A bracket that names plants and nothing doubtful: "(coconut extract 60%, water)", never "(skim)" or "(60%)". */
const PLANT_BRACKET = String.raw`\((?=[^()]*\b(?:${PLANTS})\b)(?:(?:${PLANTS}|organic|filtered|water|extract|salt|and|\d+(?:\.\d+)?\s*%)[\s,]*)+\)`;
const ITEM_ENDS = String.raw`[*†‡]*\s*(?:${PLANT_BRACKET}\s*)?(?:[,;)\]]|\.(?!\d)|$)`;
/** "Rice milk (whole)" or "cocoa butterfat" can be a lost comma, so only a phrase that ends its item stays together. */
const LOST_COMMA = new RegExp(String.raw`\s+(?=(?:milk|butter|cream)(?!${ITEM_ENDS}))`, "gi");
/** A line break inside a statement: a joining word stands on one side of it. Both sides are one lookahead, so that
 *  each break matches in only one way and a long run of these words cannot make the search backtrack. */
const JOINS = "for|on|a|an|the|or|and|to|with|of";
const WRAP = String.raw`\n(?=(?<=\b(?:${JOINS})[^\S\n]*\n)|[^\S\n]*(?:${JOINS})\b)`;
/** "Unsuitable for gluten-free diets" names gluten; "Unsuitable for vegans, gluten free" does not, so this gap stays inside one statement. */
const NOT_GLUTEN_FREE = new RegExp(String.raw`(?:(?:\b(?:not|cannot|never)|n['’]t)\b[^.;]*?|\bunsuitable\b(?:(?!\bsuitable\b)(?:[^.,;–—\n]|${WRAP}))*?|\bnon[\s-]+)\bgluten(?=[\s-]free)|\bgluten(?=[\s-]free(?:[\w-]|\s+range))`, "gi");

/** Reads a label with the app's own allergen words, so cocoa butter and coconut milk are not dairy here either. */
export function allergenTagsFromIngredients(text: string | undefined | null): string[] | null {
  if (!text || text.trim().length === 0) return null;
  const apart = text.replace(STATEMENT, (line) => line.replace(/\s+(?=milk\b)/gi, ", ")).replace(LOST_COMMA, ", ").replace(NOT_GLUTEN_FREE, "$&,");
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
