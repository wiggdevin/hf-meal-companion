"use client";

import { useEffect, useRef, useState } from "react";
import { MacroLine } from "@/components/nutrition/MacroText";
import { decideProposalOnline, ProposalRefusedError } from "@/lib/estimator-client";
import type { ProposalSummary, ProposedTargets } from "@/lib/api-types";
import { proposalActivitySentence } from "@/lib/proposal";
import ActionFeedbackToast, { COMMIT_FEEDBACK_MS, useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";

const RING: React.CSSProperties = {
  outline: "1px solid var(--color-feedback-pending)",
  boxShadow: "0 0 18px color-mix(in srgb, var(--color-feedback-pending) 24%, transparent)",
};
const decisionKey = (decision: "approve" | "reject") => `proposal:${decision}`;

export function decideErrorMessage(err: unknown): string {
  if (err instanceof ProposalRefusedError) return err.message;
  if (err instanceof Error && /\b409\b/.test(err.message)) return "This proposal changed — reload to see the latest.";
  return "Couldn't save. Try again.";
}

export const proposalGone = (err: unknown): boolean =>
  err instanceof ProposalRefusedError && (err.code === "stale_proposal" || err.code === "conflict");

export function deltaSentence(proposed: ProposedTargets): string {
  const kcal = proposed.kcalTrain.toLocaleString("en-US");
  if (proposed.deltaKcalTrain === 0) return `Your training days stay at ${kcal} kcal, protein unchanged.`;
  return `Your training days ${proposed.deltaKcalTrain > 0 ? "could go to" : "could come down to"} ${kcal} kcal, protein unchanged.`;
}

export default function ProposalCard({ proposal, offline, asOf, onDecided, feedback: shared }: {
  proposal: ProposalSummary; offline: boolean; asOf?: string;
  onDecided: (decision: "approve" | "reject") => void; feedback?: ReturnType<typeof useActionFeedback>;
}) {
  const [busy, setBusy] = useState(false);
  const [activeDecision, setActiveDecision] = useState<"approve" | "reject" | null>(null);
  const own = useActionFeedback();
  const feedback = shared ?? own;
  const decisionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (decisionTimer.current) clearTimeout(decisionTimer.current); }, []);
  // A button loses focus while it is disabled. Give it back, unless the person has moved on to something else.
  const pressed = useRef<Element | null>(null);
  useEffect(() => { if (!busy && document.activeElement === document.body) (pressed.current as HTMLElement | null)?.focus(); }, [busy]);

  async function decide(decision: "approve" | "reject") {
    pressed.current = document.activeElement; setBusy(true); setActiveDecision(decision);
    const result = await feedback.run(() => decideProposalOnline(proposal.id, decision), {
      kind: "commit", failureMessage: decideErrorMessage, key: decisionKey(decision),
    });
    if (!result.ok && !proposalGone(result.error)) { setBusy(false); return; }
    decisionTimer.current = setTimeout(() => { setBusy(false); onDecided(result.ok ? decision : "reject"); }, COMMIT_FEEDBACK_MS);
  }

  const fb = (decision: "approve" | "reject") => {
    const phase = feedback.phaseFor(decisionKey(decision));
    return activeDecision === decision
      ? { "data-feedback-state": phase === "pending" || phase === "success" ? phase : undefined, "aria-busy": phase === "pending" ? true : undefined, className: feedback.controlPropsFor(decisionKey(decision)).className }
      : { className: "" };
  };
  const fine = [proposalActivitySentence(proposal.activityContext), asOf ? `Saved on ${asOf}.` : null].filter(Boolean).join(" ");

  return (
    <><div className="rounded-3xl" style={RING}>
      <CardFrame as="section" size="md" titleAs="h3" title={deltaSentence(proposal.proposed)}
        footer={<>
          <Button variant="primary" disabled={offline || busy} onClick={() => decide("approve")} {...fb("approve")}>Use these</Button>
          <Button variant="tertiary" disabled={offline || busy} onClick={() => decide("reject")} {...fb("reject")}>Keep mine</Button>
          {offline && <span className="text-tiny font-normal text-graphite">Needs a connection</span>}
        </>}>
        <p className="m-0 text-caption font-normal text-charcoal">
          Rest days <MacroLine label="word" values={{ kcal: proposal.proposed.kcalRest, protein: proposal.proposed.proteinG, carbs: proposal.proposed.carbG, fat: proposal.proposed.fatG }} />. Nothing changes until you tap.
        </p>
        {fine && <p className="m-0 text-tiny font-normal leading-body-sm text-graphite">{fine}</p>}
      </CardFrame>
    </div>{!shared && <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />}</>
  );
}
