"use client";

import { useEffect, useState } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { isCurrent } from "@/lib/device/account";
import Button from "@/components/ui/Button";
import { dayText, setText, sideText } from "@/lib/training/figures";
import { readPriorPerformance } from "@/lib/training/prior-client";
import type { PriorPerformance } from "@/lib/training/schema";

type Answer = { state: "loading" } | { state: "failed" } | { state: "read"; prior: PriorPerformance | null };

/**
 * What was really done on this exercise last time. It is a record, kept apart from the fields of the
 * next set; its figures go into those fields only when the person asks.
 */
export default function LastTime({ h, exercise, sessionId, tz, onUse }: {
  h: AccountHandle; exercise: string; sessionId: string; tz: string; onUse: (prior: PriorPerformance) => void;
}) {
  const [answer, setAnswer] = useState<Answer>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let wanted = true;
    readPriorPerformance(h, exercise, sessionId).then(
      (prior) => { if (wanted && isCurrent(h)) setAnswer({ state: "read", prior }); },
      () => { if (wanted && isCurrent(h)) setAnswer({ state: "failed" }); });
    return () => { wanted = false; };
  }, [h, exercise, sessionId, attempt]);
  // A first try with no signal must not stay the last one.
  useEffect(() => {
    const again = () => setAttempt((n) => n + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, []);

  if (answer.state === "loading") return <p className="m-0 text-caption text-muted">Looking up last time…</p>;
  if (answer.state === "failed") return <p className="m-0 text-caption text-muted">
    Last time can&apos;t be shown without a connection. You can record sets as usual.</p>;
  if (answer.prior === null) return <p className="m-0 text-caption text-muted">No earlier record of this exercise.</p>;
  const { prior } = answer;
  return <section aria-label="Last time" className="flex flex-col gap-1">
    <p className="m-0 text-caption font-semibold text-charcoal">{`Last time, ${dayText(prior.startedAt, tz)}`}</p>
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-caption text-graphite">
      {prior.sets.map((set, i) => <li key={i} className="first-letter:uppercase">
        {[sideText(set.side), setText(set)].filter(Boolean).join(": ")}</li>)}
    </ul>
    <div><Button variant="ghost" onClick={() => onUse(prior)}>Use these figures</Button></div>
  </section>;
}
