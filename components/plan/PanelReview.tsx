"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotionConfig } from "motion/react";
import CaptureDraftEditor from "@/components/coach/editors/CaptureDraftEditor";
import { useCaptureRevisions } from "@/components/coach/editors/useCaptureRevisions";
import Button from "@/components/ui/Button";
import AiLabel from "@/components/ui/AiLabel";
import { CONFIRM_MS, useButtonStatus } from "@/components/ui/useButtonStatus";
import { DOCK_CLEARANCE, springScrollTo } from "@/lib/dom/spring-scroll";
import type { DraftEdits } from "@/lib/capture-client";
import type { PanelDraft, PanelLogResult } from "@/lib/plan/photo-log";
import { CARD_SECTION } from "@/lib/design/meal-type";

class NotLogged extends Error {}
const COMMIT_GAP = 12;

function useCommitAboveDock(commit: React.RefObject<HTMLElement | null>, reduce: boolean) {
  useEffect(() => {
    let stop = () => {};
    const frame = requestAnimationFrame(() => {
      const el = commit.current;
      if (!el) return;
      const over = el.getBoundingClientRect().bottom - (window.innerHeight - DOCK_CLEARANCE - COMMIT_GAP);
      if (over <= 0) return;
      stop = springScrollTo((document.scrollingElement ?? document.documentElement).scrollTop + over, reduce);
    });
    return () => { cancelAnimationFrame(frame); stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Shows a proposed capture draft for editing before logging anything to the slot. */
export default function PanelReview({ pending, label, onConfirm, onCancel, onDone }: {
  pending: PanelDraft; label: string;
  onConfirm: (edits: DraftEdits) => Promise<PanelLogResult | null>; onCancel: () => void; onDone: (filedDate: string) => void;
}) {
  const { portions, revisions, alternativeRevisions } = useCaptureRevisions(pending.draft);
  const reduce = useReducedMotionConfig() ?? false;
  const commitRow = useRef<HTMLDivElement | null>(null);
  useCommitAboveDock(commitRow, reduce);
  const status = useButtonStatus();
  const [message, setMessage] = useState<string | null>(null);
  const [filed, setFiled] = useState<string | null>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => { onDoneRef.current = onDone; }, [onDone]);
  useEffect(() => {
    if (!filed) return;
    const timer = setTimeout(() => onDoneRef.current(filed), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [filed]);

  async function commit(edits: DraftEdits) {
    setMessage(null);
    const outcome = await status.run(async () => {
      const out = await onConfirm(edits);
      if (!out) throw new NotLogged("");
      if (!out.ok) throw new NotLogged(out.message);
      return out.date;
    });
    if (outcome.ok) setFiled(outcome.value);
    else if (outcome.error instanceof NotLogged && outcome.error.message) setMessage(outcome.error.message);
  }

  return <section aria-label={`Check before logging to ${label}`} data-panel-review="" className="flex min-w-0 flex-col gap-3">
    <div className="flex min-w-0 items-start justify-between gap-2">
      <h3 className={`m-0 min-w-0 ${CARD_SECTION}`}>Check before it’s logged to {label}</h3>
      <AiLabel provenance={pending.draft.provenance} className="mt-0.5" />
    </div>
    {filed ? <Button variant="primary" size="lg" block status="success" confirmLabel="Logged">Log it</Button>
      : <CaptureDraftEditor
        draft={{ proposal: pending.draft, portions, revisions, alternativeRevisions, slot: pending.slot,
          saving: status.status === "pending", message, commitLabel: "log",
          canSearchManually: false, canEditSlot: false, showDismiss: true }}
        onCommit={(edits) => { void commit(edits.items); }} onSearchManually={() => {}} onDismiss={onCancel}
        renderLayout={({ body, footer }) => <div className="flex flex-col gap-3 px-1">
          {body}<div ref={commitRow} data-review-commit="">{footer}</div></div>} />}
  </section>;
}
