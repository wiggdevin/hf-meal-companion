"use client";

import { useState, useSyncExternalStore } from "react";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { isCurrent, onAccountGone } from "@/lib/device/account";
import { loadText, repsText, setText, sideText } from "@/lib/training/figures";
import { EASY_EFFORT, readNextTime, type Advice, type Ineligible, type NextTimeAnswer } from "@/lib/training/next-time";
import type { TrainingSession } from "@/lib/training/schema";
import { exerciseKey } from "@/lib/training/shared";
import type { TrainingStore } from "./store";

type Answer = NextTimeAnswer | { state: "offline" | "unsent" };
/** One tap, and the copy of the lift it was about. */
type Ask = { about: string; answer: Answer | null };

const WHY_NOT: Record<Ineligible, string> = {
  no_completed_set: "No set of this exercise was completed.",
  one_sided: "This example covers sets done with both sides together, not one side at a time.",
  bodyweight: "This example covers weights only, not bodyweight sets.",
  no_load: "The last completed set has no weight above zero.",
  no_reps: "The last completed set has no reps recorded.",
  reps_range: "This example covers sets of 1 to 99 reps.",
  no_effort: "The last completed set has no effort recorded.",
};
const WHY = {
  one_more_rep: `Effort was ${EASY_EFFORT} or lower, so the example adds one rep at the same weight.`,
  same_again: `Effort was above ${EASY_EFFORT}, so the example repeats the same weight and reps.`,
};
const PENDING: Record<Exclude<Answer["state"], "advice">, { title: string; body: string }> = {
  offline: { title: "Next time needs a connection", body: "Your lift is safe. Try again when you are back online." },
  unsent: { title: "This lift isn't fully saved to your account yet", body: "Next time reads the saved copy. Try again once everything here is saved." },
  changed: { title: "Your account holds a different copy of this lift", body: "Try again to get that copy, and check the sets shown here." },
  missing: { title: "This lift can't be read in your account's saved day", body: "What is recorded here stays as it is. Try again to check for it." },
  failed: { title: "Your saved day couldn't be read", body: "Your lift is unchanged. Try again in a moment." },
};

/**
 * An example for the next lift, read from the account's saved day only when the person asks. The answer
 * belongs to the copy it was asked about: a change of the lift, its revision or the account drops it,
 * also when it arrives late. It is never written anywhere.
 */
export default function NextTime({ store, session, synced }: { store: TrainingStore; session: TrainingSession; synced: boolean }) {
  const { h } = store;
  const here = useSyncExternalStore(onAccountGone, () => isCurrent(h), () => true);
  const [ask, setAsk] = useState<Ask | null>(null);
  if (!here) return null;
  const about = [h.userId, h.epoch, session.id, session.rev, synced].join(":");
  const shown = ask?.about === about ? ask : null;
  const answer = shown?.answer ?? null;

  const read = async () => {
    const mine: Ask = { about, answer: null };
    if (!synced || navigator.onLine === false) {
      setAsk({ about, answer: { state: navigator.onLine === false ? "offline" : "unsent" } });
      return;
    }
    setAsk(mine);
    try {
      const next = await readNextTime(h, session);
      setAsk((held) => (held === mine ? { about, answer: next } : held));
    } catch {
      // The account changed. If only the server knows so far, this must not stay on "Reading".
      setAsk((held) => (held === mine ? null : held));
    }
  };
  const retry = () => {
    // The copy on this phone is the old one: ask for the account's, or the same answer comes back.
    if (answer?.state === "changed" || answer?.state === "missing") void store.open(session.id);
    if (answer?.state === "unsent") void store.sync();
    void read();
  };

  return <section aria-label="Next time" className="border-t border-hairline pt-3">
    <AutoHeight>
      <div className="flex flex-col gap-3">
        <div><Button variant="secondary" aria-busy={(shown !== null && answer === null) || undefined}
          disabled={shown !== null && answer === null} onClick={() => { void read(); }}>Next time</Button></div>
        <div aria-live="polite">
          {shown !== null && answer === null && <p className="m-0 text-caption text-muted">Reading your saved lift…</p>}
          {answer?.state === "advice" && <AdviceList advice={answer.advice} />}
        </div>
        {answer !== null && answer.state !== "advice" && <Notice tone={answer.state === "failed" ? "error" : "attention"}
          title={PENDING[answer.state].title} action={{ label: "Try again", onClick: retry }}>{PENDING[answer.state].body}</Notice>}
      </div>
    </AutoHeight>
  </section>;
}

function AdviceList({ advice }: { advice: Advice[] }) {
  if (advice.length === 0) return <Notice tone="neutral" title="No sets were recorded in this lift" />;
  return <div className="flex flex-col gap-2">
    <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
      {advice.map((a) => <li key={exerciseKey(a.exercise)} className="flex flex-col gap-0.5 py-2">
        <span className="break-words text-caption font-semibold text-charcoal">{a.exercise}</span>
        <span className={a.eligible ? "text-body text-charcoal" : "text-body text-graphite"}>
          {a.eligible ? `Try ${loadText({ ...a.next, bodyweight: false })}, ${repsText(a.next.reps)}` : "No example for this one"}</span>
        {a.last && <span className="break-words text-caption text-graphite">
          {`Last completed set: ${[sideText(a.last.side), setText(a.last)].filter(Boolean).join(", ")}`}</span>}
        <span className="text-caption text-muted">{a.eligible ? WHY[a.why] : WHY_NOT[a.why]}</span>
      </li>)}
    </ul>
    <p className="m-0 text-caption text-muted">A simple example rule, not a training plan. Nothing here is saved or changes what you recorded.</p>
  </div>;
}
