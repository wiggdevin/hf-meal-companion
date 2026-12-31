"use client";
import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { dayText, setText, sideText } from "@/lib/training/figures";
import { readPriorPerformance } from "@/lib/training/prior-client";
import type { DayGuide } from "@/lib/training/program-library";
import { progressionHint, type ProgressionHint } from "@/lib/training/progression";
import type { PriorPerformance } from "@/lib/training/schema";
import { loadStep } from "@/lib/training/strength-program";
import { Aside } from "../ui";

type PriorState = { state: "loading" } | { state: "failed" } | { state: "read"; prior: PriorPerformance | null };
/** What was lifted last time, and the next load when that record earned one. Both fill the fields only on a tap. */
export default function LastTime({ h, exercise, sessionId, tz, guide, onUse, onStepUp }: {
  h: AccountHandle; exercise: string; sessionId: string; tz: string; guide?: DayGuide;
  onUse: (prior: PriorPerformance) => void; onStepUp: (hint: ProgressionHint) => void;
}) {
  const [answer, setAnswer] = useState<PriorState>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let wanted = true;
    readPriorPerformance(h, exercise, sessionId).then(
      (prior) => { if (wanted && isCurrent(h)) setAnswer({ state: "read", prior }); },
      () => { if (wanted && isCurrent(h)) setAnswer({ state: "failed" }); });
    return () => { wanted = false; };
  }, [h, exercise, sessionId, attempt]);
  useEffect(() => {
    const again = () => setAttempt((n) => n + 1);
    window.addEventListener("online", again); return () => window.removeEventListener("online", again);
  }, []);
  if (answer.state === "loading") return <Aside>Looking up last time…</Aside>;
  if (answer.state === "failed") return <Aside>Last time can&apos;t be shown without a connection. You can record sets as usual.</Aside>;
  if (!answer.prior) return <Aside>No earlier record of this exercise.</Aside>;
  const { prior } = answer; const hint = progressionHint(prior, guide, loadStep(exercise));
  return <section aria-label="Last time" className="flex flex-col gap-2">
    <div className="flex items-center justify-between gap-2">
      <p className="m-0 text-caption font-semibold text-charcoal">{`Last time, ${dayText(prior.startedAt, tz)}`}</p>
      <Button variant="ghost" size="sm" onClick={() => onUse(prior)}>Use these figures</Button></div>
    <ul className="lift-prior">
      {prior.sets.map((s, i) => <li key={i} className="first-letter:uppercase">{[sideText(s.side), setText(s)].filter(Boolean).join(": ")}</li>)}
    </ul>
    {hint && <div className="lift-hint">
      <p className="m-0 min-w-0 flex-1 text-caption text-charcoal">
        {`You reached ${hint.topReps} reps in every set. You are ready for ${hint.load} ${hint.unit}.`}</p>
      <Button variant="primary" size="sm" onClick={() => onStepUp(hint)}>{`Use ${hint.load} ${hint.unit}`}</Button></div>}
  </section>;
}
