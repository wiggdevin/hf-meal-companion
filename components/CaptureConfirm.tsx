"use client";

import Sheet from "@/components/Sheet";
import AiLabel from "@/components/ui/AiLabel";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import type { DayProjection } from "@/components/ProjectedDayTotals";
import CaptureDraftEditor, { type CaptureDraftEdits } from "@/components/coach/editors/CaptureDraftEditor";
import type { CaptureDetails, CaptureDetailsSpec } from "@/components/coach/editors/CaptureMealDetails";
import { spendNote, type DraftEdits } from "@/lib/capture-client";
import type { ProposeResponse } from "@/lib/capture/types";
import { useCaptureRevisions } from "@/components/coach/editors/useCaptureRevisions";
import type { SaveResult } from "@/lib/log/outcome";
import type { SlotId } from "@/lib/types";
import LoggedBeforeLine from "@/components/LoggedBeforeLine";

export default function CaptureConfirm({ draft, saving, message, slot, projection, details, onSave, onDismiss, onSearchManually }: {
  draft: ProposeResponse; saving: boolean; message?: string | null; slot?: SlotId; projection?: DayProjection; details?: CaptureDetailsSpec;
  onSave: (edits: DraftEdits, saveLabelAsFood: boolean, slot?: SlotId, details?: CaptureDetails) => void | Promise<SaveResult | void>;
  onDismiss: () => void; onSearchManually?: () => void;
}) {
  const { portions, revisions, alternativeRevisions } = useCaptureRevisions(draft);
  const feedback = useActionFeedback();
  const commit = (edits: CaptureDraftEdits) => {
    const sent = edits.details !== undefined ? onSave(edits.items, edits.saveLabelAsFood, edits.slot, edits.details)
      : edits.slot === undefined ? onSave(edits.items, edits.saveLabelAsFood) : onSave(edits.items, edits.saveLabelAsFood, edits.slot);
    void feedback.run(async () => { const saved = await sent; if (saved && !saved.ok) throw new Error(saved.message); },
      { kind: "commit", failureMessage: (c) => (c instanceof Error ? c.message : "That did not log. Try again.") });
  };
  return <CaptureDraftEditor projection={projection} onCommit={commit} onSearchManually={() => onSearchManually?.()} onDismiss={onDismiss} autoFocusGrams
    draft={{
      proposal: draft, portions, revisions, alternativeRevisions, ...(slot === undefined ? {} : { slot }), ...(details ? { details } : {}),
      saving: saving || feedback.phase === "pending", message, commitLabel: "save",
      canSearchManually: onSearchManually ? "unmatched" : false, canEditSlot: false, showDismiss: false,
    }}
    renderLayout={({ body, footer }) => (
      <Sheet title="Check this" subtitle={spendNote(draft.spend)} onClose={onDismiss} footer={footer}>
        <div className="flex flex-col gap-3 px-1">
          <AiLabel provenance={draft.provenance} className="self-start" />
          <LoggedBeforeLine refs={draft.items.map((i) => i.foodRefId)} />{body}
        </div>
        <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
      </Sheet>
    )} />;
}
