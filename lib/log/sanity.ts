import "server-only";

import { sanityPayload } from "@/lib/ai/payloads";
import { systemOne } from "@/lib/ai/typesafe";
import { FACET_THRESHOLDS, NOT_HUMAN_FOOD_THRESHOLDS, PORTION_LEVEL_THRESHOLDS, type ProbabilityBand } from "@/lib/foods/facet-thresholds";
import { facetCacheKey, readFacets, type FacetCacheKey } from "@/lib/foods/facets";
import { facetState } from "@/lib/foods/facet-questions";
import { deterministicSanity } from "@/lib/log/sanity-deterministic";
import { PORTION_LEVELS, type PortionLevel, type SanityCheckOptions, type SanityDraft, type SanityResult } from "@/lib/log/sanity-types";

export {
  PORTION_LEVELS, type CheckSanity, type DeterministicSanity, type PortionLevel,
  type SanityAnnotation, type SanityCheckOptions, type SanityDraft, type SanityResult,
  type SanityStatus, type SanityWarning, type SanityWarningLevel, type TypicalServing,
} from "@/lib/log/sanity-types";
export { deterministicSanity } from "@/lib/log/sanity-deterministic";

const UNKNOWN: SanityResult = { sanityStatus: "unknown", warnings: [] };
const PORTION_MESSAGES: Record<Exclude<PortionLevel, "typical">, string> = {
  far_too_small: "This looks far too small for one serving.",
  small: "This looks like a small serving.",
  large: "This looks like a large serving.",
  far_too_large: "This looks far too large for one serving.",
};
const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isProb = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const band = (p: number, t: ProbabilityBand): "present" | "absent" | "unknown" => (p >= t.present ? "present" : p <= t.absent ? "absent" : "unknown");
const notFoodResult = (itemId: string): SanityResult => ({
  sanityStatus: "warn",
  warnings: [{ itemId, kind: "not_food", level: "not_food", message: "This may not be food or drink intended for people." }],
});

async function cachedNotHumanFood(key: FacetCacheKey | null | undefined): Promise<"present" | "absent" | "unknown"> {
  if (!key) return "unknown";
  const humanFood = (await readFacets([key], ["human_food"])).get(facetCacheKey(key))?.human_food;
  if (!humanFood) return "unknown";
  const outcome = band(humanFood.p, FACET_THRESHOLDS.human_food.mark);
  return outcome === "present" ? "absent" : outcome === "absent" ? "present" : "unknown";
}

function portionResult(itemId: string, probabilities: Record<string, number>): SanityResult | null {
  const selected = PORTION_LEVELS.map((level, i) => ({ level, p: probabilities[String(i)] }))
    .filter((e): e is { level: PortionLevel; p: number } => finite(e.p)).sort((a, b) => b.p - a.p)[0];
  if (!selected || band(selected.p, PORTION_LEVEL_THRESHOLDS[selected.level].warn) !== "present") return null;
  if (selected.level === "typical") return { sanityStatus: "ok", warnings: [] };
  return { sanityStatus: "warn", warnings: [{ itemId, kind: "portion", level: selected.level, message: PORTION_MESSAGES[selected.level] }] };
}

/** Post-render sanity check: deterministic checks first, every cache/provider failure returns unknown. */
export async function checkSanity(draft: SanityDraft, options: SanityCheckOptions = {}): Promise<SanityResult> {
  const deterministic = deterministicSanity(draft);
  if (deterministic.warnings.length > 0) return deterministic;
  if (options.signal?.aborted) return UNKNOWN;
  try {
    const cachedNotFood = await cachedNotHumanFood(draft.facetKey);
    if (cachedNotFood === "present") return notFoodResult(draft.itemId);
    const needsNotFood = cachedNotFood !== "absent";
    const needsPortion = finite(draft.amounts.gramsPerServing) || finite(draft.amounts.kcalPerServing);
    if (!needsNotFood && !needsPortion) return UNKNOWN;
    const answers = await systemOne(sanityPayload({
      food: facetState(draft.food),
      amounts: {
        gramsPerServing: finite(draft.amounts.gramsPerServing) ? draft.amounts.gramsPerServing : null,
        kcalPerServing: finite(draft.amounts.kcalPerServing) ? draft.amounts.kcalPerServing : null,
      },
    }, { notHumanFood: needsNotFood, portion: needsPortion }), { deadlineMs: 3_000, userId: options.userId, signal: options.signal });
    if (!answers) return UNKNOWN;
    if (needsNotFood && !(isRecord(answers.not_human_food) && answers.not_human_food.type === "noul" && isProb(answers.not_human_food.noul))) return UNKNOWN;
    if (needsPortion && !(isRecord(answers.portion_level) && answers.portion_level.type === "score" && isRecord(answers.portion_level.probabilities)
      && Object.keys(answers.portion_level.probabilities).length === PORTION_LEVELS.length && PORTION_LEVELS.every((_, i) => isProb(answers.portion_level!.probabilities[String(i)])))) return UNKNOWN;
    if (answers.not_human_food) {
      const outcome = band(answers.not_human_food.noul, NOT_HUMAN_FOOD_THRESHOLDS.mark);
      if (outcome === "present") return notFoodResult(draft.itemId);
      if (outcome === "unknown") return UNKNOWN;
    }
    return answers.portion_level ? portionResult(draft.itemId, answers.portion_level.probabilities) ?? UNKNOWN : UNKNOWN;
  } catch { return UNKNOWN; }
}
