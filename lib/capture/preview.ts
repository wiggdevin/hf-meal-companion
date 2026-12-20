import { snapshotFor } from "@/lib/log-client";
import { MACRO_CODES } from "@/lib/nutrients/codes";
import { itemKcal } from "@/lib/nutrients/energy";
import { round4 } from "@/lib/nutrients/snapshot";
import type { EditedItem } from "@/lib/capture-client";
import type { ProposeResponse } from "@/lib/capture/types";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import type { Macros } from "@/lib/types";

type RevisionDraft = {
  proposal: Pick<ProposeResponse, "items">;
  revisions?: Record<number, CachedRevision>;
  alternativeRevisions?: Record<string, CachedRevision>;
};

export function selectedRevision(item: EditedItem, draft: RevisionDraft): CachedRevision | undefined {
  const original = draft.proposal.items.find((row) => row.seq === item.seq);
  const revision = item.foodRefId === original?.foodRefId ? draft.revisions?.[item.seq]
    : item.foodRefId ? draft.alternativeRevisions?.[item.foodRefId] : undefined;
  return revision?.revision_id === item.catalogFoodRevisionId ? revision : undefined;
}

const labelRevision = (per100g: Record<string, number | null>): CachedRevision =>
  ({ per_100g: per100g, source: "label", version_label: "label", revision_id: 0 } as unknown as CachedRevision);

/** Project meal macros from chosen revisions (or label nutrition for `save_label_as_food`). */
export function projectedCaptureMacros(
  items: readonly EditedItem[], draft: RevisionDraft,
  label?: { seq: number | null; per100g?: Record<string, number | null> },
): Macros | null {
  const total = items.reduce<Macros | null>((acc, item) => {
    const own = label?.per100g && item.seq === label.seq ? labelRevision(label.per100g) : undefined;
    const revision = own ?? selectedRevision(item, draft);
    if (!acc || !revision || (item.foodRefId === null && !own)) return null;
    const snapshot = snapshotFor(revision, item.grams);
    return {
      kcal: round4(acc.kcal + (itemKcal(snapshot) ?? 0)),
      protein: round4(acc.protein + (snapshot[MACRO_CODES.protein]?.amount ?? 0)),
      carbs: round4(acc.carbs + (snapshot[MACRO_CODES.carbs]?.amount ?? 0)),
      fat: round4(acc.fat + (snapshot[MACRO_CODES.fat]?.amount ?? 0)),
    };
  }, { kcal: 0, protein: 0, carbs: 0, fat: 0 });
  if (total === null) return null;
  const round1 = (v: number) => Math.round(v * 10) / 10;
  return { kcal: Math.round(total.kcal), protein: round1(total.protein), carbs: round1(total.carbs), fat: round1(total.fat) };
}
