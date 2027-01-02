"use client";
import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import type { WeightUnit } from "@/lib/health/units";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { dayText, loadText, repsText, setText, sideText } from "@/lib/training/figures";
import { harderThan } from "@/lib/training/movement-guide";
import { readPriorPerformance } from "@/lib/training/prior-client";
import type { DayGuide } from "@/lib/training/program-library";
import { LOAD_STEP, progressionHint, type ProgressionHint } from "@/lib/training/progression";
import type { PriorPerformance } from "@/lib/training/schema";
import { loadStep } from "@/lib/training/strength-program";
import { Aside } from "../ui";

type PriorState = { state: "loading" } | { state: "failed" } | { state: "read"; prior: PriorPerformance | null };
/** What the record earned, and what one tap puts in the fields. */
function offer(hint: ProgressionHint, exercise: string, unit: WeightUnit): { text: string; tap: string; hint: ProgressionHint } {
  const { load, reps, topReps, side, why } = hint, who = side ? `Your ${side} side` : "You";
  if (why === "reps") return { text: `${side ? `The lowest set of your ${side} side` : "Your lowest set"} was ${repsText(reps - 1)}. Try ${reps} in every set.`, tap: `Use ${repsText(reps)}`, hint };
  const reached = `${who} reached ${topReps} reps in every set.`, first = LOAD_STEP[unit];
  if (why === "harder") return { text: `${reached} Try ${harderThan(exercise) ?? "a harder version"}, or add ${first} ${unit}.`, tap: `Add ${first} ${unit}`, hint: { ...hint, load: first, unit } };
  const next = loadText({ load, unit: hint.unit, bodyweight: hint.bodyweight ?? false });
  return { text: `${reached} ${side ? "Now try" : "You are ready for"} ${next}${load === null ? " without help" : ""}.`, tap: load === null ? "Use no help" : `Use ${Math.abs(load)} ${hint.unit}`, hint };
}
/** What was lifted last time, and what to try next when that record earned it. Both fill the fields only on a tap. */
export default function LastTime({ h, exercise, sessionId, tz, unit, guide, historyOnly, onUse, onStepUp }: {
  h: AccountHandle; exercise: string; sessionId: string; tz: string; unit: WeightUnit; guide?: DayGuide; historyOnly?: boolean;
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
  const { prior } = answer; const hint = !historyOnly && progressionHint(prior, guide, loadStep(exercise)), next = hint && offer(hint, exercise, unit);
  return <section aria-label="Last time" className="flex flex-col gap-2">
    <div className="flex items-center justify-between gap-2">
      <p className="m-0 text-caption font-semibold text-charcoal">{`Last time, ${dayText(prior.startedAt, tz)}`}</p>
      {!historyOnly && <Button variant="ghost" size="sm" onClick={() => onUse(prior)}>Use these figures</Button>}</div>
    <ul className="lift-prior">
      {prior.sets.map((s, i) => <li key={i} className="first-letter:uppercase">{[sideText(s.side), setText(s)].filter(Boolean).join(": ")}</li>)}
    </ul>
    {next && <div className="lift-hint">
      <p className="m-0 min-w-0 flex-1 text-caption text-charcoal">{next.text}</p>
      <Button variant="primary" size="sm" onClick={() => onStepUp(next.hint)}>{next.tap}</Button></div>}
  </section>;
}
