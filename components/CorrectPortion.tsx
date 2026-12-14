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

const NOT_SENT: Record<NotSentReason, string> = {
  off: "Correcting an amount is not available here.",
  offline: "You are offline. Nothing was sent; try again when you are connected.",
  busy: "This entry is still saving. Nothing was sent; try again in a moment.",
  note_waiting: "Your note has not reached your account yet, so the amount was not sent. Try again in a moment.",
  not_synced: "This entry has not finished syncing. Nothing was sent; try again in a moment.",
  changed_here: "This entry changed while it was open. Nothing was sent; check the amount and try again.",
  unsupported: "The amount of this entry cannot be corrected here.",
  amount: "Enter grams from 0.1 to 5000, with at most one decimal.",
};

export type CorrectionMessage = { tone: "success" | "changed" | "error"; message: string };

const grams = (value: number) => amountLabel({ grams: value, qty: value, unit: "g" });

export function correctionMessage(outcome: CorrectionOutcome): CorrectionMessage {
  switch (outcome.status) {
    case "corrected": return { tone: "success", message: `Amount corrected to ${grams(outcome.grams)}.` };
    case "unchanged": return { tone: "changed", message: "That is already the logged amount." };
    case "changed_elsewhere": return { tone: "error", message: outcome.grams === null
      ? "This entry had already changed, so your amount was not saved. Check it before you try again."
      : `This entry had already changed and now holds ${grams(outcome.grams)}. Check it and try again.` };
    case "removed": return { tone: "error", message: "This entry was removed, so its amount was not corrected." };
    case "stale_food": return { tone: "error",
      message: "This food's data was updated after you logged it, so the amount cannot be corrected. Nothing changed." };
    case "refused": return { tone: "error", message: "Your account did not accept this amount. Nothing changed." };
    case "unconfirmed": return { tone: "error",
      message: "We could not confirm this correction. Check the amount here before you try again." };
    case "not_sent": return { tone: "error", message: NOT_SENT[outcome.reason] };
  }
}

/** An outcome the button must not confirm. */
class NotCorrected extends Error {
  constructor(readonly outcome: CorrectionOutcome) { super(outcome.status); }
}

/**
 * Correct the grams of the one food in a logged entry (local Craft demo). The typed amount stays
 * until the account confirms it. When the sheet is gone before the answer, `onReport` carries it.
 */
export default function CorrectPortion({ item, supported, onCorrect, onReport, onBusy }: {
  item: LoggedItem;
  /** Does the stored entry allow this? Nothing shows until it says yes. */
  supported: () => Promise<boolean>;
  onCorrect: (grams: number) => Promise<CorrectionOutcome>;
  onReport: (message: CorrectionMessage) => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const [ready, setReady] = useState(false);
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [result, setResult] = useState<CorrectionMessage | null>(null);
  const { status, run, reset } = useButtonStatus();
  const busy = status === "pending";
  const mounted = useRef(false);
  const running = useRef(false);
  const ask = useRef(supported);

  useEffect(() => {
    mounted.current = true;
    ask.current().then((yes) => { if (mounted.current) setReady(yes); }, () => undefined);
    return () => { mounted.current = false; };
  }, []);

  const submit = async () => {
    if (running.current) return;
    const typed = parseGrams(text);
    setResult(null); setInvalid(typed === null);
    if (typed === null) return;
    running.current = true;
    onBusy(true);
    const done = await run(async () => {
      const outcome = await onCorrect(typed);
      if (outcome.status !== "corrected") throw new NotCorrected(outcome);
    });
    running.current = false;
    if (mounted.current) onBusy(false);
    // Another account is signed in now: none of this is theirs to read.
    if (!done.ok && done.error instanceof AccountChanged) { reset(); return; }
    const outcome: CorrectionOutcome = done.ok ? { status: "corrected", grams: typed }
      : done.error instanceof NotCorrected ? done.error.outcome : { status: "unconfirmed" };
    // A removed entry takes this sheet with it, so Today says it.
    if (!mounted.current || outcome.status === "removed") { onReport(correctionMessage(outcome)); return; }
    // The button confirms a landed amount itself, beside the new "Logged now".
    if (outcome.status === "corrected") { setText(""); return; }
    if (outcome.status === "unchanged") reset();
    setResult(correctionMessage(outcome));
  };

  if (!ready) return null;
  return (
    <form className="flex flex-col gap-2" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="flex items-start gap-2.5">
        <Field id={id} className="flex-1" label="Correct the amount (grams)" inputMode="decimal"
          autoComplete="off" hint={`Logged now: ${amountLabel(item)}`} value={text} readOnly={busy}
          error={invalid ? NOT_SENT.amount : null}
          onChange={(e) => { setText(e.target.value); setInvalid(false); setResult(null); }} />
        <Button type="submit" className="mt-5" status={status} confirmLabel="Corrected" errorLabel="Try again"
          disabled={text.trim() === ""}>
          Correct
        </Button>
      </div>
      {result && <Notice tone={result.tone === "error" ? "error" : "info"}>{result.message}</Notice>}
    </form>
  );
}
