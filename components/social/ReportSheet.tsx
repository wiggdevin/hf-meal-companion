"use client";

import { useState, type FormEvent } from "react";
import Sheet from "@/components/Sheet";
import { socialErrMsg, submitSafetyReport } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import type { ModerationReportReason, ModerationReportTargetKind } from "@/lib/social/types";

const REASONS: readonly { id: ModerationReportReason; label: string }[] = [
  { id: "harassment", label: "Harassment" }, { id: "unsafe_diet_advice", label: "Unsafe diet advice" },
  { id: "spam", label: "Spam or scam" }, { id: "minor_safety", label: "Minor safety" },
  { id: "impersonation", label: "Impersonation" }, { id: "other", label: "Other" },
];
export type ReportTarget = { targetKind: ModerationReportTargetKind; targetId: string; label: string };

export default function ReportSheet({
  target, onClose, onSubmitted,
}: { target: ReportTarget; onClose: () => void; onSubmitted?: (duplicate: boolean) => void }) {
  const [reason, setReason] = useState<ModerationReportReason>("unsafe_diet_advice");
  const [detail, setDetail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true); setError(null);
    try {
      const res = await submitSafetyReport({
        targetKind: target.targetKind, targetId: target.targetId, reason, detail: detail.trim() || undefined,
      });
      setDoneMsg(
        res.duplicate
          ? "You already have an open report for this item. Thank you for flagging it."
          : "Report received for safety review.",
      );
      onSubmitted?.(res.duplicate);
    } catch (c) { setError(socialErrMsg(c, "Could not submit report.")); } finally { setSubmitting(false); }
  }

  return (
    <Sheet title="Report content" subtitle={`Flagging ${target.label}`} onClose={onClose}>
      <form onSubmit={(e) => { void handleSubmit(e); }} className="flex flex-col gap-3">
        {error && <Notice tone="error" title={error} />}
        {doneMsg ? (
          <>
            <Notice tone="info" title={doneMsg} />
            <Button type="button" variant="primary" block onClick={onClose}>Done</Button>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <span className="text-caption text-muted">What is the issue?</span>
              <div role="group" aria-label="Report reason" className="flex flex-wrap gap-1.5">
                {REASONS.map((r) => <Chip key={r.id} selected={reason === r.id} onClick={() => setReason(r.id)}>{r.label}</Chip>)}
              </div>
            </div>
            <Field
              id="report-detail" label="Details (optional)" value={detail}
              onChange={(e) => setDetail(e.target.value)} placeholder="Share brief context for safety reviewers"
            />
            <Button type="submit" variant="primary" block disabled={submitting} status={submitting ? "pending" : "idle"}>
              Submit report
            </Button>
          </>
        )}
      </form>
    </Sheet>
  );
}
