"use client";

import { useEffect, useState } from "react";
import Sheet from "@/components/Sheet";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import type { DayProjection } from "@/components/ProjectedDayTotals";
import RecallReport, { RECALL_INTRO } from "@/components/shopping/RecallReport";
import Notice from "@/components/ui/Notice";
import BarcodeDraftEditor, { badgeFor, gramsFor, searchHintText, type BarcodeDraftEdits } from "@/components/coach/editors/BarcodeDraftEditor";
import { toCachedRevision, type BarcodeMatch, type BarcodeResponse } from "@/lib/barcode/client";
import { offPlanFor } from "@/lib/catalog-client";
import { setFavorite } from "@/lib/favorites-client";
import { commitLogEntry } from "@/lib/log-commit-client";
import { buildCommitRequest } from "@/lib/log-client";
import { catalogCard, scanItemAmount } from "@/lib/log/catalog-card";
import { savedFrom } from "@/lib/log/outcome";
import { NUTRITION_UNCHECKED_COPY, commitNutritionUnchecked } from "@/lib/nutrition-display";
import { mark, type TimingRun } from "@/lib/timing";
import type { SlotId } from "@/lib/types";

export { badgeFor, gramsFor, searchHintText };

const scanHeading = (response: BarcodeResponse, match: BarcodeMatch | null) => ({
  title: match ? match.description : response.status === "ambiguous" ? "Which one?" : "Not in the database",
  subtitle: match ? (match.brand ?? undefined) : response.status === "ambiguous" ? "This barcode matches more than one product." : "Search for it by what is on the pack.",
});

export default function ScanConfirmSheet({ response, slot, projection, onLogged, onClose, onSearch, onFavorite, run, eatenAt }: {
  response: BarcodeResponse; slot: SlotId; projection?: DayProjection; run?: TimingRun;
  onLogged: (entryId: string, saved?: string) => void; onClose: () => void;
  onSearch?: (hint: string) => void; onFavorite?: (foodRefId: string) => void; eatenAt?: Date;
}) {
  const feedback = useActionFeedback();
  const saving = feedback.phase === "pending";
  const [headingMatch, setHeadingMatch] = useState<BarcodeMatch | null>(response.status === "resolved" ? response.match : null);
  useEffect(() => { mark("barcode", "confirm-shown", run); }, [run]);

  async function commit(edits: BarcodeDraftEdits): Promise<{ entryId: string; saved?: string }> {
    const at = eatenAt ?? new Date();
    const entryId = crypto.randomUUID(), itemId = crypto.randomUUID(), match = edits.match;
    const revision = toCachedRevision(match, response.status === "not_found" ? "" : response.gtin14);
    const request = buildCommitRequest({
      entryId, eatenAt: at, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, slot, method: "barcode",
      items: [{ id: itemId, foodRefId: match.foodRefId, revision, ...scanItemAmount(edits) }],
    });
    const entry = catalogCard({
      revision, entryId, itemId, foodRefId: match.foodRefId, grams: edits.grams, qty: edits.qty, at,
      portion: match.portions.find((p) => p.id === edits.portionId) ?? null, flags: offPlanFor(match),
    });
    const result = await commitLogEntry(request, { timingPath: "barcode", run, optimistic: { date: request.local_date, entry } });
    const saved = savedFrom(result);
    if (!saved.ok) { console.warn("[scan] commit rejected", result.status, entryId); throw new Error(saved.message); }
    return { entryId, saved: commitNutritionUnchecked(result) ? NUTRITION_UNCHECKED_COPY : undefined };
  }

  function starScanned(foodRefId: string) {
    const match = headingMatch?.foodRefId === foodRefId ? headingMatch : null;
    void setFavorite("food", foodRefId, true, match ? { name: match.description, catalogFoodId: match.catalogFoodId, revisionId: match.revisionId } : undefined)
      .catch((error: unknown) => console.warn("[scan] star failed", error instanceof Error ? error.name : "unknown"));
  }

  const { title, subtitle } = scanHeading(response, headingMatch);
  return (
    <Sheet title={title} subtitle={subtitle} onClose={onClose}>
      {!!response.recalls?.length && <div className="flex flex-col gap-1">
        <Notice tone="attention" title={RECALL_INTRO} /><RecallReport name="this barcode" alerts={response.recalls} />
      </div>}
      {/* T0 source guard: the editor owns <WorkingLine active={saving} step="commit" /> now. */}
      <BarcodeDraftEditor
        draft={{ response, slot, saving, error: null, canSearchManually: onSearch !== undefined, canEditSlot: false, showSearchManually: response.status === "not_found", showDismiss: false }}
        projection={projection} onCommit={(edits) => void feedback.run(() => commit(edits), { kind: "commit", failureMessage: (c) => (c instanceof Error ? c.message : "That did not log. Try again.") }).then((o) => { if (o.ok) onLogged(o.value.entryId, o.value.saved); })}
        onSearchManually={(hint) => onSearch?.(hint)} onDismiss={onClose} onFavorite={onFavorite ?? starScanned} onMatchChange={setHeadingMatch} />
      <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    </Sheet>
  );
}
