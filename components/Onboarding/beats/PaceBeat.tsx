"use client";

import { useId, useState } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import ChoiceChips from "@/components/Onboarding/beats/ChoiceChips";
import { BeatNote, BeatQuestion } from "@/components/Onboarding/beats/BeatQuestion";
import { FIELD_CLASS } from "@/components/Onboarding/facts/FactQuestion";
import { APP_NAME } from "@/lib/brand";
import { chipForRequestedPace, impliedDate, type PaceChoice, type PaceChoices } from "@/lib/profile/pace";
import type { Goal } from "@/lib/types";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const paceText = (c: Pick<PaceChoice, "lbPerWeek" | "underTenth">) => (c.underTenth ? "less than 0.1 lb a week" : `about ${c.lbPerWeek.toFixed(1)} lb a week`);
const boundLine = (c: PaceChoice, kcalMin: number) => c.bound === "rate_cap"
  ? "That’s the fastest pace your plan allows: no more than 20 % below what you burn."
  : c.bound === "kcal_min" ? `Your plan won’t go below ${kcalMin.toLocaleString("en-US")} calories a day, so the pace is slower.` : null;

export default function PaceBeat({ pace, goal, currentLb, heightCm, today, requestedLb, insulin, initialBp, initialGoalLb, onDone }: {
  pace: Extract<PaceChoices, { kind: "choices" | "minimum" }>; goal: Goal; currentLb: number; heightCm: number;
  today: string; requestedLb?: number; insulin: boolean; initialBp: number | null; initialGoalLb: number | null;
  onDone: (answer: { bp: number; goalWeightLb: number | null }) => void;
}) {
  const fieldId = useId(); const choices = pace.kind === "choices" ? pace.choices : [];
  const requested = requestedLb !== undefined ? chipForRequestedPace(choices, requestedLb) : null;
  const start = initialBp ?? (insulin && goal === "lose_fat" && choices[0] ? choices[0].bp : requested?.choice.bp ?? (pace.kind === "choices" ? pace.preselectedBp : pace.storeBp));
  const [bp, setBp] = useState<number>(start); const [goalText, setGoalText] = useState(initialGoalLb !== null ? String(initialGoalLb) : "");
  const goalLbRaw = Number(goalText); const goalLb = goalText.trim() !== "" && Number.isFinite(goalLbRaw) && goalLbRaw >= 50 && goalLbRaw <= 880 ? goalLbRaw : null;
  const chosen = choices.find((c) => c.bp === bp) ?? null; const losing = goal === "lose_fat";
  const question = losing ? "How fast do you want to lose?" : "How fast do you want to gain?";

  if (pace.kind === "minimum") {
    return <div className="flex w-full flex-col gap-4" data-testid="pace-beat">
      <BeatQuestion>{question}</BeatQuestion>
      <BeatNote live>Your plan stays at your nutrition minimum, about what you burn now. Logging will show what&rsquo;s working.</BeatNote>
      <Button variant="primary" size="lg" block onClick={() => onDone({ bp: pace.storeBp, goalWeightLb: null })}>Next</Button>
    </div>;
  }
  const single = choices.length === 1;
  const bound = chosen ? boundLine(chosen, pace.kcalMin) : null;
  const dateRes = goalLb !== null ? impliedDate({ goal, currentLb, goalLb, heightCm, choice: chosen, today }) : null;
  const dateNote = !dateRes ? null : dateRes.kind === "date"
    ? (chosen ? `At ${paceText(chosen)}, you’d reach ${Math.round(goalLb!)} lb about ${MONTHS[Number(dateRes.date.split("-")[1]) - 1]} ${dateRes.date.split("-")[0]}. It’s an estimate. Your plan updates as you log.` : null)
    : { wrong_side: losing ? "That goal is above your weight now. You can change your goal in Settings." : "That goal is below your weight now. You can change your goal in Settings.",
        minimum_sets_pace: "Your minimum sets the pace, so we won’t guess a date.", below_bmi: "We plan toward a steady pace, not that number, so we won’t show a date.",
        too_long: "That’s a long road. We’ll show progress month by month.", no_pace: null, no_goal_weight: null }[dateRes.reason];

  return <div className="flex w-full flex-col gap-4" data-testid="pace-beat">
    <BeatQuestion>{question}</BeatQuestion>
    {single ? <BeatNote live><strong className="font-medium text-charcoal">{choices[0].label}</strong> · {paceText(choices[0])}. That&rsquo;s the pace your plan supports.</BeatNote>
      : <ChoiceChips label="Pace" block value={bp} onChange={setBp}
          options={choices.map((c) => ({ value: c.bp, label: <><span className="font-medium">{c.label}</span> · {paceText(c)}</> }))} />}
    {requested?.capped && <BeatNote live>{APP_NAME} plans up to {requested.choice.lbPerWeek.toFixed(1)} lb a week for you. That&rsquo;s the fastest pace this plan supports.</BeatNote>}
    {bound && <BeatNote live>{bound}</BeatNote>}
    {chosen?.label === "Faster" && !single && <BeatNote live>Faster is harder to keep up. Protein stays high, and you can slow down any time in Settings.</BeatNote>}
    {insulin && losing && <BeatNote live>If you take insulin or a sulfonylurea, check with your clinician before eating less.</BeatNote>}
    <Disclosure variant="row" size="sm" divider title="Add an optional goal weight"
      aside={goalLb !== null ? `${Math.round(goalLb)} lb` : "Optional"} defaultOpen={initialGoalLb !== null}>
      <div className="flex flex-col gap-2">
        <label htmlFor={fieldId} className="flex flex-col gap-0.5">
          <span className="text-body text-charcoal">Do you have a goal weight in mind?</span>
          <span className="text-caption text-graphite">Optional. We never save it.</span>
        </label>
        <span className="relative flex items-center">
          <input id={fieldId} type="number" inputMode="numeric" enterKeyHint="done" min={50} max={880} value={goalText}
            onChange={(e) => setGoalText(e.target.value)} className={`${FIELD_CLASS} pr-10`} />
          <span aria-hidden="true" className="pointer-events-none absolute right-3 text-body text-muted">lb</span>
        </span>
        {dateNote && <BeatNote live>{dateNote}</BeatNote>}
      </div>
    </Disclosure>
    <Button variant="primary" size="lg" block disabled={!chosen} onClick={() => chosen && onDone({ bp: chosen.bp, goalWeightLb: goalLb })}>
      {single ? "Next" : `Use ${chosen?.label ?? "this pace"}`}
    </Button>
  </div>;
}
