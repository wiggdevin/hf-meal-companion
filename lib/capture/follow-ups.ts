import { LOW_CONFIDENCE } from "@/lib/capture/presentation";
import type { DraftItem } from "@/lib/capture/types";
import type { CachedPortion } from "@/lib/db/catalog-cache";

export const MAX_FOLLOW_UPS = 2;
export const MAX_CHOICES = 4;
export type FollowUp = { seq: number; question: string; choices: CachedPortion[]; answeredPortionId: number | null };
export type FollowUpItem = { seq: number; removed?: boolean; portionId: number | null };

export const gaveNoAmount = (item: Pick<DraftItem, "qty" | "unit">): boolean => item.unit === "whole" && item.qty === 1;

export function followUpSubject(label: string): string {
  const bare = label.trim().replace(/^(a|an|the|some|my)\s+/i, "");
  return /^[A-Z][a-z]/.test(bare) ? bare.charAt(0).toLowerCase() + bare.slice(1) : bare;
}

function choicesFrom(portions: CachedPortion[]): CachedPortion[] {
  const usable = portions.filter((p) => Number.isFinite(p.gramWeight) && p.gramWeight > 0);
  return [...usable.filter((p) => p.isDefault), ...usable.filter((p) => !p.isDefault)].slice(0, MAX_CHOICES);
}

/** Pick up to MAX_FOLLOW_UPS unquantified low-confidence items from the server proposal order. */
export function portionFollowUps<T extends FollowUpItem>(
  proposed: readonly DraftItem[], current: readonly T[], portionsOf: (item: T) => CachedPortion[],
): FollowUp[] {
  return proposed
    .filter((item) => item.confidence < LOW_CONFIDENCE && gaveNoAmount(item))
    .sort((a, b) => a.confidence - b.confidence || a.seq - b.seq)
    .flatMap((item) => {
      const shown = current.find((row) => row.seq === item.seq);
      if (!shown || shown.removed) return [];
      const choices = choicesFrom(portionsOf(shown));
      if (choices.length === 0) return [];
      return [{
        seq: item.seq, question: `How much of the ${followUpSubject(item.label)} did you have?`,
        choices, answeredPortionId: choices.some((p) => p.id === shown.portionId) ? shown.portionId : null,
      }];
    })
    .slice(0, MAX_FOLLOW_UPS);
}
