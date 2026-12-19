"use client";

import { createPortal } from "react-dom";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import CompanionCard from "@/components/today/overview/CompanionCard";
import { MASCOTS } from "@/components/today/island/mascots";
import { useMascot } from "@/components/today/island/well-pet";
import type { OverviewData } from "@/components/today/overview/types";
import { setCompanionShown, useCompanionShown } from "@/lib/today/companion-visibility";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";

/** Renders CompanionCard when enabled and visible, with hide + undo toast. */
export default function CompanionSlot({ data, active }: { data: OverviewData; active: boolean }) {
  const mascot = useMascot();
  const shown = useCompanionShown(mascot) && COMPANION_UI_ENABLED;
  const feedback = useActionFeedback();
  const name = MASCOTS[mascot].name;
  const show = (next: boolean) => void feedback.run(() => setCompanionShown(mascot, next), {
    kind: "change", confirm: next ? "control" : "notice",
    successMessage: next ? undefined : `${name} is hidden. Show it again in Settings.`,
    undo: next ? undefined : { action: () => show(true) },
    failureMessage: next ? `Couldn't show ${name}. Try again.` : `Couldn't hide ${name}. Try again.`,
  });
  return <>
    {shown && <CompanionCard data={data} mascot={mascot} active={active} onHide={() => show(false)} />}
    {typeof document !== "undefined"
      && createPortal(<ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />, document.body)}
  </>;
}
