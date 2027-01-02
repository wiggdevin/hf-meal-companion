"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Reveal from "@/components/Onboarding/beats/Reveal";
import ChoiceChips from "@/components/Onboarding/beats/ChoiceChips";
import { BeatNote, BeatQuestion } from "@/components/Onboarding/beats/BeatQuestion";
import { activityFor, activityLabel, type WeekAnswer } from "@/components/Onboarding/v2/plan-answers";
import type { DailyMovement } from "@/lib/profile/activity-infer";
import type { ActivityLevel } from "@/lib/types";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, value) => ({ value, label }));
const MOVEMENT: { value: DailyMovement; label: string }[] = [
  { value: "mostly_sitting", label: "Mostly sitting" },
  { value: "feet_some", label: "On my feet some" },
  { value: "feet_most", label: "On my feet most of the day" },
  { value: "hard_work", label: "Hard physical work" },
];
const LEVELS: ActivityLevel[] = ["sedentary", "light", "moderate", "active", "very_active"];

export default function WeekBeat({ initial, onDone, guided }: { guided?: boolean; initial: WeekAnswer | null; onDone: (answer: WeekAnswer) => void }) {
  const [days, setDays] = useState<number[]>(initial?.trainingWeekdays ?? []); const [none, setNone] = useState(initial?.noWorkouts ?? false);
  const [movement, setMovement] = useState<DailyMovement | null>(initial?.dailyMovement ?? null);
  const [override, setOverride] = useState<ActivityLevel | null>(initial?.activityOverride ?? null); const [editing, setEditing] = useState(false);
  const draft: WeekAnswer = { trainingWeekdays: none ? [] : days, noWorkouts: none, dailyMovement: movement, activityOverride: override, skipped: false };
  const level = activityFor(draft);
  const prefilled = initial !== null && !initial.skipped;
  const answered = none || days.length > 0 || movement !== null || override !== null;
  const movementLabel = MOVEMENT.find((m) => m.value === movement)?.label ?? "Optional";
  const toggleDay = (day: number) => { setNone(false); setOverride(null); setDays((c) => (c.includes(day) ? c.filter((d) => d !== day) : [...c, day])); };

  return <div className="flex w-full flex-col gap-5" data-testid="week-beat">
    <div className="flex flex-col gap-3">
      <BeatQuestion>Which days do you usually work out?</BeatQuestion>
      {prefilled && <BeatNote>Pre-filled from what you shared — adjust anything or tap Next.</BeatNote>}
      <ChoiceChips label="Workout days" multiple options={WEEKDAYS} value={none ? [] : days} onChange={toggleDay} />
      <ChoiceChips label="No workouts" multiple options={[{ value: "none", label: "I don’t work out right now" }]}
        value={none ? ["none"] : []} onChange={() => { setNone((cur) => !cur); setDays([]); setOverride(null); }} />
    </div>
    <Disclosure variant="row" size="sm" divider title="Daily movement outside workouts" aside={movementLabel} defaultOpen={!guided || initial?.dailyMovement != null}>
      <div className="flex flex-col gap-2">
        <BeatNote>Outside of workouts, how much do you move on a normal day?</BeatNote>
        <ChoiceChips label="Daily movement" block options={MOVEMENT} value={movement} onChange={(v) => { setMovement(v); setOverride(null); }} />
      </div>
    </Disclosure>
    {answered && <div className="flex flex-col gap-2" data-testid="activity-chip">
      <BeatNote live>Activity: <strong className="font-medium text-charcoal">{activityLabel(level)}</strong>{override ? "" : " — from your answers."}</BeatNote>
      <Button variant="tertiary" size="sm" className="min-h-11 self-start" aria-expanded={editing} aria-controls="activity-levels"
        onClick={() => setEditing((o) => !o)}>Change activity</Button>
      <Reveal id="activity-levels" open={editing}>
        <div className="-mx-1 p-1">
          <ChoiceChips label="Activity level" options={LEVELS.map((v) => ({ value: v, label: activityLabel(v) }))} value={level} onChange={setOverride} />
        </div>
      </Reveal>
    </div>}
    <div className="flex flex-col gap-2">
      <Button variant="primary" size="lg" block disabled={!answered} onClick={() => onDone(draft)}>Next</Button>
      <Button variant="ghost" size="sm" className="min-h-11"
        onClick={() => onDone({ trainingWeekdays: [], noWorkouts: false, dailyMovement: null, activityOverride: null, skipped: true })}>Skip this</Button>
    </div>
  </div>;
}
