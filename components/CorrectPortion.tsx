"use client";

import { useEffect, useId, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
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
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CorrectionMessage | null>(null);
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
    if (typed === null) { setResult({ tone: "error", message: NOT_SENT.amount }); return; }
    running.current = true;
    setBusy(true); onBusy(true); setResult(null);
    try {
      const outcome = await onCorrect(typed);
      const message = correctionMessage(outcome);
      // A removed entry takes this sheet with it, so Today says it.
      if (!mounted.current || outcome.status === "removed") { onReport(message); return; }
      setResult(message);
      if (outcome.status === "corrected") setText("");
    } catch (e) {
      // Another account is signed in now: none of this is theirs to read.
      if (e instanceof AccountChanged) return;
      const message = correctionMessage({ status: "unconfirmed" });
      if (mounted.current) setResult(message); else onReport(message);
    } finally {
      running.current = false;
      if (mounted.current) { setBusy(false); onBusy(false); }
    }
  };

  if (!ready) return null;
  const failed = result?.tone === "error";
  return (
    <form className="flex flex-col gap-2" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="flex items-start gap-2.5">
        <Field id={id} className="flex-1" label="Correct the amount (grams)" inputMode="decimal"
          autoComplete="off" hint={`Logged now: ${amountLabel(item)}`} value={text} readOnly={busy}
          error={failed ? result.message : null}
          onChange={(e) => { setText(e.target.value); setResult(null); }} />
        <Button type="submit" className="mt-5" status={busy ? "pending" : "idle"} disabled={text.trim() === ""}>
          Correct
        </Button>
      </div>
      <p role="status" className="m-0 text-tiny text-graphite empty:hidden">
        {result && !failed ? result.message : ""}
      </p>
    </form>
  );
}
