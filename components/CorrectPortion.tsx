"use client";

import { useEffect, useId, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { AccountChanged } from "@/lib/device/account";
import { parseGrams, type CorrectionOutcome, type NotSentReason } from "@/lib/log/correct-portion";
import { amountLabel } from "@/lib/log/mass";
import type { LoggedItem } from "@/lib/types";

export type CorrectionMessage = { tone: "success" | "changed" | "error"; message: string };
const g = (v: number) => amountLabel({ grams: v, qty: v, unit: "g" });
const NOT_SENT: Record<NotSentReason, string> = {
  offline: "You are offline. Nothing was sent; try again when you are connected.",
  busy: "This entry is still saving. Nothing was sent; try again in a moment.",
  note_waiting: "Your note has not reached your account yet, so the amount was not sent. Try again in a moment.",
  not_synced: "This entry has not finished syncing. Nothing was sent; try again in a moment.",
  changed_here: "This entry changed while it was open. Nothing was sent; check the amount and try again.",
  unsupported: "The amount of this entry cannot be corrected here.",
  amount: "Enter grams from 0.1 to 5000, with at most one decimal.",
};

function correctionMessage(o: CorrectionOutcome): CorrectionMessage {
  switch (o.status) {
    case "corrected": return { tone: "success", message: `Amount corrected to ${g(o.grams)}.` };
    case "unchanged": return { tone: "changed", message: "That is already the logged amount." };
    case "changed_elsewhere": return { tone: "error", message: o.grams === null
      ? "This entry had already changed, so your amount was not saved. Check it before you try again."
      : `This entry had already changed and now holds ${g(o.grams)}. Check it and try again.` };
    case "removed": return { tone: "error", message: "This entry was removed, so its amount was not corrected." };
    case "stale_food": return { tone: "error", message: "This food's data was updated after you logged it, so the amount cannot be corrected. Nothing changed." };
    case "refused": return { tone: "error", message: "Your account did not accept this amount. Nothing changed." };
    case "unconfirmed": return { tone: "error", message: "We could not confirm this correction. Check the amount here before you try again." };
    case "not_sent": return { tone: "error", message: NOT_SENT[o.reason] };
  }
}

class NotCorrected extends Error { constructor(readonly outcome: CorrectionOutcome) { super(outcome.status); } }

export default function CorrectPortion({ item, supported, onCorrect, onReport, onBusy }: {
  item: LoggedItem; supported: () => Promise<boolean>; onCorrect: (grams: number) => Promise<CorrectionOutcome>;
  onReport: (message: CorrectionMessage) => void; onBusy: (busy: boolean) => void;
}) {
  const id = useId(), { status, run, reset } = useButtonStatus();
  const [ui, setUi] = useState({ ready: false, text: "", invalid: false, result: null as CorrectionMessage | null });
  const mounted = useRef(false), running = useRef(false), ask = useRef(supported);
  useEffect(() => {
    mounted.current = true;
    ask.current().then((yes) => mounted.current && setUi((u) => ({ ...u, ready: yes })), () => undefined);
    return () => { mounted.current = false; };
  }, []);

  const submit = async () => {
    if (running.current) return;
    const typed = parseGrams(ui.text);
    setUi((u) => ({ ...u, result: null, invalid: typed === null })); if (typed === null) return;
    running.current = true; onBusy(true);
    const done = await run(async () => { const o = await onCorrect(typed); if (o.status !== "corrected") throw new NotCorrected(o); });
    running.current = false; if (mounted.current) onBusy(false);
    if (!done.ok && done.error instanceof AccountChanged) { reset(); return; }
    const outcome: CorrectionOutcome = done.ok ? { status: "corrected", grams: typed }
      : done.error instanceof NotCorrected ? done.error.outcome : { status: "unconfirmed" };
    if (!mounted.current || outcome.status === "removed") { onReport(correctionMessage(outcome)); return; }
    if (outcome.status === "corrected") { setUi((u) => ({ ...u, text: "" })); return; }
    if (outcome.status === "unchanged") reset();
    setUi((u) => ({ ...u, result: correctionMessage(outcome) }));
  };

  if (!ui.ready) return null;
  return (
    <form className="flex flex-col gap-2" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="flex items-start gap-2.5">
        <Field id={id} className="flex-1" label="Correct the amount (grams)" inputMode="decimal" autoComplete="off"
          hint={`Logged now: ${amountLabel(item)}`} value={ui.text} readOnly={status === "pending"} error={ui.invalid ? NOT_SENT.amount : null}
          onChange={(e) => setUi((u) => ({ ...u, text: e.target.value, invalid: false, result: null }))} />
        <Button type="submit" className="mt-5" status={status} confirmLabel="Corrected" errorLabel="Try again" disabled={!ui.text.trim()}>Correct</Button>
      </div>
      {ui.result && <Notice tone={ui.result.tone === "error" ? "error" : "info"}>{ui.result.message}</Notice>}
    </form>
  );
}
