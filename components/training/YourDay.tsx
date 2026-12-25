"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import RuleMark from "@/components/ui/RuleMark";
import Button, { buttonClasses } from "@/components/ui/Button";
import { workoutOn } from "@/lib/training/active-program";
import type { AccountHandle } from "@/lib/device/account";
import { savePlanDay } from "@/lib/plan-day-client";
import { dayHasPartialNutrition } from "@/lib/resolve";
import { resolveTargets } from "@/lib/targets";
import { adjustmentNote, daySentence, easeOff, finishedOn, isUnadjusted, isMealNow, mealsAhead, restDayFood, todaysWorkout } from "@/lib/training/day-brief";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { PlanSlot } from "@/lib/training/week-calendar";
import type { StoredDay } from "@/lib/types";
import { focusAfter } from "./place";
import { BUSY } from "./sets";
import type { TrainingView } from "./store";
import { AlertLine } from "./ui";
import { todayIso } from "@/lib/settings/date";
import { hasTargets, readDynamic, useDayNow, useFoodToday, useRecovery, type DayNow } from "./useFoodToday";

type Props = { h: AccountHandle; view: TrainingView; program: ProgramDoc | null; planned: string | null; slots: readonly PlanSlot[] };

/** Whether today's food goes with today's training, and what to do about it. Nothing where there is nothing to say. */
export default function YourDay(props: Props) {
  const { day, again } = useDayNow();
  return hasTargets(day) ? <Card {...props} now={day} again={again} /> : null;
}
const LINK = "inline-flex min-h-11 items-center underline underline-offset-4";
function Card({ h, view, program, planned, slots, now, again }: Props & { now: DayNow; again: () => void }) {
  const { today, store, minutes, pass } = now;
  const [save, setSave] = useState<"saving" | string | null>(null);
  const [said, setSaid] = useState(""); const words = useRef<HTMLElement>(null);
  // A workout done a day early is not asked for again on its own day.
  const early = slots.some((s) => s.date === today && s.done !== null && s.done.date !== today);
  const workout = todaysWorkout(early ? null : workoutOn(program, planned, today), finishedOn(today, view.sessions ?? [], view.recent));
  const override = store.days[today]?.dayTypeOverride;
  const food = useFoodToday(h, now);
  // What the account has of today's sessions decides its adjustment: a corrected time or a late send is a new question.
  const sent = workout.done.filter((d) => view.sessions?.some((s) => s.session.id === d.id && s.sync === "synced")).map((d) => `${d.id}:${d.endedAt}:${d.minutes}`).join();
  const { settled, sleep, dynamic } = useRecovery(h, today, `${pass}|${sent}|${workout.done.length}|${override ?? ""}`);
  if (!food?.day.targets) return null;
  const targets = food.day.targets; const { day, next, checking } = food; const partial = dayHasPartialNutrition(day);
  const moved = adjustmentNote(dynamic, food.day.targets, day.consumed, partial);
  const swap = restDayFood({ workout, dayType: day.dayType, override, unadjusted: isUnadjusted(dynamic, targets),
    training: resolveTargets("training-10", store.settings, today)?.macros ?? null,
    rest: resolveTargets("rest", store.settings, today)?.macros ?? null });
  const ease = easeOff({ workout, sleep, dynamic, offered: swap !== null });
  // Food on training numbers with nothing planned is not a rest day: the card must not say what the food denies.
  const fuelled = !workout.planned && workout.done.length === 0 && day.dayType !== "rest";
  const eatNow = !checking && workout.met && next !== null && !next.mark && isMealNow(next.time, minutes);
  const fuelUp = async (pressed: Element, kcal: number) => {
    if (save === "saving") return;
    setSave("saving"); setSaid("");
    // The offer is read again, and goes: this part of the page is the place to go on from.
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
  const sentence = daySentence({ workout, meal: next, meals: mealsAhead(day.slots, next), minutes, fuelled }), tapped = override === "training-10" ? said : "";
  if (!sentence && !ease && !moved && !swap && !tapped && save === null) return null;
  return <section ref={words} tabIndex={-1} aria-label="Your day" className="flex flex-col gap-2 outline-none">
    <p role="status" className="sr-only">{tapped}</p>
    {sentence && <p className="m-0 text-body text-charcoal">{checking ? "Checking your plan" : sentence}</p>}
    {sentence && !checking && next?.mark && <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><RuleMark mark={next.mark} />
      <Link href="/" className={LINK}>Open Today</Link></div>}
    {eatNow && <Link href="/" className={buttonClasses({ className: "self-start" })}>Open Today</Link>}
    {ease && <p className="m-0 text-caption text-muted">{ease}</p>}
    {moved && <p className="m-0 text-caption text-muted">{moved}</p>}
    {swap && <div className="flex flex-col gap-2">
      <p className="m-0 text-caption text-muted">{`Your food is set for a rest day: ${swap.from.toLocaleString("en-US")} kcal. A training day is ${swap.to.toLocaleString("en-US")}.`}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="secondary" disabled={!settled} {...(save === "saving" ? BUSY : {})}
          onClick={(e) => { void fuelUp(e.currentTarget, swap.to); }}>Fuel today as a training day</Button>
        <Link href="/settings#goals" className={LINK}>Set training days</Link></div></div>}
    {save !== null && save !== "saving" && override === undefined && <AlertLine text={save} />}
  </section>;
}
