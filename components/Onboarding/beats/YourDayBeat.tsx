"use client";

import { useId, useState } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Reveal from "@/components/Onboarding/beats/Reveal";
import ChoiceChips from "@/components/Onboarding/beats/ChoiceChips";
import { BeatNote, BeatQuestion } from "@/components/Onboarding/beats/BeatQuestion";
import { FIELD_CLASS } from "@/components/Onboarding/facts/FactQuestion";
import { clock12, type DayAnswer } from "@/components/Onboarding/v2/plan-answers";
import { resolveSlotTimes, shiftForFirstMeal } from "@/lib/plan";

type MealsChoice = number | "auto";
const MEALS: { value: MealsChoice; label: string }[] = [
  { value: 2, label: "2" }, { value: 3, label: "3" }, { value: 4, label: "4" },
  { value: 5, label: "5" }, { value: 6, label: "6" }, { value: "auto", label: "Pick for me" },
];
const FIRST_TIMES = ["06:30", "07:30", "08:00", "09:00", "10:00"] as const;

function dayTimes(count: number, firstMealTime: string | null): string[] {
  const shift = firstMealTime ? shiftForFirstMeal(firstMealTime, { mealsPerDay: count }) ?? 0 : 0;
  return resolveSlotTimes("rest", { slotTimes: {}, shiftMinutes: shift, mealsPerDay: count }).map((s) => s.time);
}

export default function YourDayBeat({ derivedCount, initial, onDone, onSkipToFoods, guided }: { guided?: boolean;
  derivedCount: number; initial: DayAnswer | null; onDone: (answer: DayAnswer) => void;
  onSkipToFoods?: (answer: DayAnswer) => void;
}) {
  const otherId = useId(); const [meals, setMeals] = useState<MealsChoice>(initial?.mealsPerDay ?? "auto");
  const [first, setFirst] = useState<string | null>(initial?.firstMealTime ?? null); const [inUs, setInUs] = useState(initial?.inUs ?? true);
  const [other, setOther] = useState(() => !!initial?.firstMealTime && !(FIRST_TIMES as readonly string[]).includes(initial.firstMealTime));
  const times = dayTimes(meals === "auto" ? derivedCount : meals, first); const shownFirst = times[0];
  const customized = Boolean(initial && (initial.mealsPerDay !== null || initial.firstMealTime !== null || initial.inUs === false));
  const answer: DayAnswer = { mealsPerDay: meals === "auto" ? null : meals, firstMealTime: first, inUs };

  return <div className="flex w-full flex-col gap-5" data-testid="your-day-beat">
    <div className="flex flex-col gap-2">
      <BeatQuestion>Your day</BeatQuestion>
      <BeatNote live>{meals === "auto" ? derivedCount : meals} meals: {times.map(clock12).join(", ")}. Looks right?</BeatNote>
    </div>
    <Disclosure variant="row" size="sm" divider title="Adjust meal count, time, or region" aside={customized ? "Custom" : "Optional"} defaultOpen={!guided || customized}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="m-0 text-body text-charcoal">How many times a day do you like to eat?</p>
          <ChoiceChips label="Meals a day" options={MEALS} value={meals} onChange={setMeals} />
        </div>
        <div className="flex flex-col gap-2">
          <p className="m-0 text-body text-charcoal">When do you usually eat first?</p>
          <ChoiceChips label="First meal" value={other ? "other" : (first ?? shownFirst)}
            options={[...FIRST_TIMES.map((t) => ({ value: t as string, label: clock12(t) })), { value: "other", label: "Other" }]}
            onChange={(v) => { if (v === "other") { setOther(true); return; } setOther(false); setFirst(v === shownFirst && first === null ? null : v); }} />
          <Reveal id="first-meal-other" open={other}>
            <div className="flex flex-col gap-1">
              <label htmlFor={otherId} className="text-caption text-graphite">First meal time</label>
              <input id={otherId} type="time" value={first ?? shownFirst} step={900}
                onChange={(e) => setFirst(e.target.value || null)} className={FIELD_CLASS} />
            </div>
          </Reveal>
        </div>
        <div className="flex flex-col gap-2 border-t border-hairline pt-4">
          <ChoiceChips label="Country" multiple options={[{ value: "US", label: "I’m in the U.S." }]}
            value={inUs ? ["US"] : []} onChange={() => setInUs((on) => !on)} />
          <BeatNote live>{inUs ? "This helps us suggest foods people here eat. Change it any time in Settings."
            : "You can choose your country in Settings. Until then, food ideas start from what people in the U.S. eat."}</BeatNote>
        </div>
      </div>
    </Disclosure>
    <div className="flex flex-col gap-2">
      <Button variant="primary" size="lg" block onClick={() => onDone(answer)}>Looks right</Button>
      {onSkipToFoods && <Button variant="ghost" size="sm" className="min-h-11" onClick={() => onSkipToFoods(answer)}>Skip preferences, pick foods</Button>}
    </div>
  </div>;
}
