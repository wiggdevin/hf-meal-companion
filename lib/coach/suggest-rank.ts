import type { JevPayload, SuggestState } from "@/lib/ai/payloads";
import type { ScoreAnswer, ScoreQuestion } from "@/lib/ai/jev-types";
import type { ComposedItem, ComposedMeal } from "@/lib/coach/compose";
import { fitsNote, OUT_OF_PLACE, type SuggestionCandidate } from "@/lib/coach/suggest-candidates";
import type { SuggestInput } from "@/lib/coach/executors";
import { SLOT_LABELS } from "@/lib/meals";
import type { Part } from "@/lib/meals/parts";

export { questionsFor } from "@/lib/coach/suggest-questions";
export type JevAnswers = Record<string, ScoreAnswer>;
export type JevPort = (
  payload: JevPayload<"suggest-options", Record<string, ScoreQuestion>>,
  options?: { userId?: string; deadlineMs?: number; signal?: AbortSignal; noRetry?: boolean },
) => Promise<JevAnswers | null>;

// Shadow mode unless SUGGEST_VETO_LIVE=1 clears the holdout gate.
export const suggestVetoLive = (): boolean => process.env.SUGGEST_VETO_LIVE === "1";
export const PAIRING_WEIGHT = 0.4;

const PART_LABEL: Partial<Record<Part, string>> = {
  anchor: "protein", protein: "protein", starch: "starch", veg: "vegetable", fruit: "fruit", fat: "fat",
};
// Never send user-authored food names (no catalogFoodRevisionId) to Jev.
const jevSafeName = (item: Pick<ComposedItem, "name" | "catalogFoodRevisionId" | "part">): string => {
  if (typeof item.catalogFoodRevisionId === "number") return item.name;
  const label = item.part ? PART_LABEL[item.part] : undefined;
  return label ? `a ${label} food` : "a custom food";
};

export function timedLabel(label: string | null, meal: Pick<ComposedMeal, "mealType" | "mealClock"> | undefined): string | null {
  const detail = [meal?.mealType && meal.mealType !== "other" ? meal.mealType : null, meal?.mealClock ? `at ${meal.mealClock}` : null]
    .filter(Boolean).join(" ");
  return !detail ? label : label ? `${label} — ${detail}` : detail;
}

export function rankingState(
  input: SuggestInput, candidates: readonly SuggestionCandidate[],
  pendingSlots: readonly { slot: string; label: string }[] | undefined,
): SuggestState {
  const id = input.slot ?? pendingSlots?.[0]?.slot ?? null;
  const label = (id === null ? undefined : pendingSlots?.find((s) => s.slot === id))?.label ?? (input.slot ? SLOT_LABELS[input.slot] : null);
  return {
    slot: { id, label: timedLabel(label, candidates[0]?.meal) },
    wish: input.wish?.trim() || null,
    candidates: candidates.map(({ meal }, index) => ({
      index, foods: meal.items.map((item) => ({ name: jevSafeName(item), grams: item.grams })), macros: { ...meal.totals },
    })),
  };
}

export function suggestionRank(fit: number, jevScore: number | undefined, pairing = 1, place = 1): number {
  const base = jevScore === undefined ? fit : fit * (jevScore / 2);
  return base * place * (1 - PAIRING_WEIGHT + PAIRING_WEIGHT * Math.max(0, Math.min(1, pairing)));
}

/** What a choice is worth before its rank: right for the meal and on target, then right and close, then only on target. */
export function choiceTier({ meal, place = 1, near = false }: Pick<SuggestionCandidate, "meal" | "place" | "near">): number {
  if (place < OUT_OF_PLACE) return meal.fitsTarget ? 1 : 0;
  return meal.fitsTarget ? 3 : near ? 2 : 0;
}

export function rankCandidates(
  candidates: readonly SuggestionCandidate[], answers: JevAnswers | null, kind: SuggestInput["kind"],
): { candidate: SuggestionCandidate; reason: string; jevRanked: boolean }[] {
  const scored = candidates.map((candidate, position) => {
    const answer = answers?.[`plausible_${position}`];
    const jev = answer !== undefined && answer.confidence >= 0.60 ? answer.score : undefined;
    return { candidate, jev, pairing: candidate.pairing ?? candidate.meal.pairing, vetoed: jev !== undefined && jev / 2 < 0.50 };
  });
  const vetoedPositions = scored.flatMap((row, pos) => (row.vetoed ? [pos] : []));
  if (vetoedPositions.length > 0) {
    console.warn(`[suggest-veto] ${suggestVetoLive() ? "live" : "shadow"} ${kind}: ${vetoedPositions.length}/${scored.length} vetoed (positions ${vetoedPositions.join(",")})`);
  }
  const tooMuch = scored.length - vetoedPositions.length < 3;
  const live = suggestVetoLive() && !tooMuch;
  const kept = live ? scored.filter((row) => !row.vetoed) : scored;
  const discardJev = (row: (typeof scored)[number]) => tooMuch || (row.vetoed && !live);
  const rankOf = (row: (typeof scored)[number]) => suggestionRank(row.candidate.fit, discardJev(row) ? undefined : row.jev, row.pairing, row.candidate.place);
  return [...kept]
    .sort((a, b) => choiceTier(b.candidate) - choiceTier(a.candidate)
      || rankOf(b) - rankOf(a) || b.candidate.fit - a.candidate.fit || a.candidate.index - b.candidate.index)
    .map((row) => {
      const jevRanked = !discardJev(row) && row.jev !== undefined;
      const pct = fitsNote(row.candidate.meal);
      const label = row.jev! >= 1.5 ? `natural ${kind}` : row.jev! >= 0.5 ? `acceptable ${kind}` : `not a ${kind}`;
      return { candidate: row.candidate, reason: jevRanked ? `${pct}, ${label}` : pct, jevRanked };
    });
}
