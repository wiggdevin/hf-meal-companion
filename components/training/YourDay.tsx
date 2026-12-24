"use client";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import RuleMark from "@/components/ui/RuleMark";
import Button, { buttonClasses } from "@/components/ui/Button";
import { workoutAfter, workoutOn } from "@/lib/training/active-program";
import type { AccountHandle } from "@/lib/device/account";
import { savePlanDay } from "@/lib/plan-day-client";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { resolveTargets } from "@/lib/targets";
import { adjustmentNote, daySentence, easeOff, finishedOn, foodLeft, isUnadjusted, isMealNow, mealsAhead, restDayFood, SHORT_NIGHT_MIN, sleepText, todaysWorkout, trainNote } from "@/lib/training/day-brief";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { StoredDay } from "@/lib/types";
import { focusAfter } from "./place";
import { BUSY } from "./sets";
import type { TrainingView } from "./store";
import { AlertLine } from "./ui";
import { todayIso } from "@/lib/settings/date";
import { hasTargets, readDynamic, useDayNow, useFoodToday, useRecovery, type DayNow } from "./useFoodToday";

type Props = { h: AccountHandle; view: TrainingView; program: ProgramDoc | null; planned: string | null };

/** Food, training and sleep of today in one card: what to do next, and whether the food fits the session. */
export default function YourDay(props: Props) {
  const { day, again } = useDayNow();
  return hasTargets(day) ? <Card {...props} now={day} again={again} /> : null;
}
const LINK = "inline-flex min-h-11 items-center underline underline-offset-4";
const Part = ({ label, value, note, state }: { label: string; value: ReactNode; note: string | null; state: "done" | "next" | "quiet" }) =>
  <li className="day-part" data-state={state}><span className="train-mono-overline">{label}</span>
    <strong>{value}</strong>{note && <span>{note}</span>}</li>;

function Card({ h, view, program, planned, now, again }: Props & { now: DayNow; again: () => void }) {
  const { today, store, minutes, pass } = now;
  const [save, setSave] = useState<"saving" | string | null>(null);
  const [said, setSaid] = useState(""); const words = useRef<HTMLHeadingElement>(null);
  const workout = todaysWorkout(workoutOn(program, planned, today), finishedOn(today, view.sessions ?? [], view.recent));
  const override = store.days[today]?.dayTypeOverride;
  const food = useFoodToday(h, now);
  // What the account has of today's sessions decides its adjustment: a corrected time or a late send is a new question.
  const sent = view.sessions?.filter((s) => s.sync === "synced").map((s) => workout.done.find((d) => d.id === s.session.id))
    .map((d) => d && `${d.id}:${d.endedAt}:${d.minutes}`).join() ?? "";
  const { settled, sleep, sleepUnread, dynamic } = useRecovery(h, today, `${pass}|${sent}|${workout.done.length}|${override ?? ""}`);
  if (!food?.day.targets) return <section aria-label="Your day" className="day-card" aria-busy="true">
    <p className="train-mono-overline m-0">Your day</p><p className="day-words m-0">Checking your plan</p></section>;
  const targets = food.day.targets; const { day, next, checking } = food; const partial = dayHasPartialNutrition(day);
  const left = foodLeft(food.day.targets, day.consumed, partial);
  const moved = adjustmentNote(dynamic, food.day.targets, day.consumed, partial);
  const swap = restDayFood({ workout, dayType: day.dayType, override, unadjusted: isUnadjusted(dynamic, targets),
    training: resolveTargets("training-10", store.settings, today)?.macros ?? null,
    rest: resolveTargets("rest", store.settings, today)?.macros ?? null });
  const ease = easeOff({ workout, sleep, dynamic, offered: swap !== null });
  // Food on training numbers with nothing planned is not a rest day: the card must not say what the food denies.
  const fuelled = !workout.planned && workout.done.length === 0 && day.dayType !== "rest";
  const plan = workout.planned; const eatNow = !checking && workout.met && next !== null && !next.mark && isMealNow(next.time, minutes);
  const fuelUp = async (pressed: Element, kcal: number) => {
    if (save === "saving") return;
    setSave("saving"); setSaid("");
    // The offer is read again, and goes: the card's own words are the place to go on from.
    const reread = () => { again(); focusAfter(pressed, words.current); };
    let changed = false;
    // The offer was read a while ago: the day, the person's own choice and the running adjustment are looked at again.
    const guard = (held: StoredDay | undefined) => { if (todayIso() !== today || held?.dayTypeOverride !== undefined) { changed = true; throw new Error("The day changed."); } };
    try {
      if (!isUnadjusted(await readDynamic(h, today), targets)) { setSave("Couldn't confirm your food for today. Nothing was changed."); reread(); return; }
      await savePlanDay(today, { dayTypeOverride: "training-10" }, { account: h, guard }); setSave(null); reread();
      setSaid(`Your food today is set for a training day: ${kcal.toLocaleString("en-US")} kcal.`);
    } catch { if (changed) { setSave(null); reread(); } else setSave("Couldn't save. Try again."); }
  };
  return <section aria-label="Your day" className="day-card">
    <p role="status" className="sr-only">{override === "training-10" ? said : ""}</p><p className="train-mono-overline m-0">Your day</p>
    <h2 ref={words} tabIndex={-1} className="day-words m-0 outline-none">{checking ? "Checking your plan"
      : daySentence({ workout, meal: next, meals: mealsAhead(day.slots, next), minutes, after: workoutAfter(program, today), fuelled })}</h2>
    {!checking && next?.mark && <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><RuleMark mark={next.mark} />
      <Link href="/" className={LINK}>Open Today</Link></div>}
    {eatNow && <Link href="/" className={buttonClasses({ variant: "primary" })}>Open Today</Link>}
    <ul className="day-strip">
      <Part label="Fuel" value={left.kcal} note={left.protein} state={eatNow ? "next" : "quiet"} />
      <Part label="Train" value={plan && !workout.met ? plan.name : workout.done.length > 0 ? "Done" : fuelled ? "Not picked yet" : "Rest day"}
        note={fuelled ? "Training-day food" : trainNote(workout)}
        state={plan && !workout.met ? "next" : workout.met ? "done" : "quiet"} />
      <Part label="Sleep" value={sleep === null ? (!settled ? "Checking" : sleepUnread ? "Not read" : "No reading") : sleepText(sleep)}
        note={sleep === null ? null : sleep < SHORT_NIGHT_MIN ? "Short night" : "Last night"} state="quiet" />
    </ul>
    {ease && <p className="day-note m-0">{ease}</p>}
    {moved && <p className="day-note m-0">{moved}</p>}
    {swap && <div className="day-swap">
      <p className="m-0">{`Your food is set for a rest day: ${swap.from.toLocaleString("en-US")} kcal. A training day is ${swap.to.toLocaleString("en-US")}.`}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="secondary" disabled={!settled} {...(save === "saving" ? BUSY : {})}
          onClick={(e) => { void fuelUp(e.currentTarget, swap.to); }}>Fuel today as a training day</Button>
        <Link href="/settings#goals" className={LINK}>Set training days</Link></div></div>}
    {save !== null && save !== "saving" && override === undefined && <AlertLine text={save} />}
  </section>;
}
