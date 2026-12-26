"use client";
import { useMemo, useRef, useSyncExternalStore, type ReactNode, type Ref } from "react";
import { Icon } from "@/components/jados/Kit";
import Button from "@/components/ui/Button";
import type { AccountHandle } from "@/lib/device/account";
import { localDateOf } from "@/lib/health/daily";
import { mondayFor, shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { parseProgramDoc, programOver, storedActiveProgram, subscribeActiveProgram } from "@/lib/training/active-program";
import { finishedSessions } from "@/lib/training/day-brief";
import { storedEndurance, type EndurancePlan } from "@/lib/training/endurance-plan";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { parseSchedule, plannedOn, storedSchedule, subscribeSchedule } from "@/lib/training/schedule";
import { dayCard, liftPath, nextCard, planSlots, runSlots, weekCards, type Calendar, type DayCard } from "@/lib/training/week-calendar";
import { weekSteps } from "@/lib/training/week-plan";
import { focusAfter } from "../place";
import type { TrainingView } from "../store";
import { preferredDistance } from "../ui";
import LiftRow from "./LiftRow";
import { DayDeck, dayName, weekName, WeekStrip, type DayAction } from "./WeekView";

/** Fewer rows than any server sends in one answer: then there are no older ones. */
const WHOLE_LIST = 20;
/** Everything that is planned and everything that was done, for any date. */
export function useCalendar(h: AccountHandle, view: TrainingView, today: string): Calendar {
  const programRaw = useSyncExternalStore(subscribeActiveProgram, storedActiveProgram, () => null), scheduleRaw = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const enduranceRaw = useSyncExternalStore(subscribeSchedule, () => storedEndurance(h), () => "[]");
  return useMemo(() => {
    const { sessions, recent, reached } = view, program = parseProgramDoc(programRaw), endurance = JSON.parse(enduranceRaw) as EndurancePlan[], trained = finishedSessions(sessions ?? [], recent);
    const oldest = recent.at(-1), knownFrom = !reached ? null
      : oldest && recent.length >= WHOLE_LIST ? shiftCalendarDay(localDateOf(oldest.startedAt, oldest.tz), 1) : "0000-01-01"; // The list may end in the middle of a day.
    return { today, program, slots: program ? planSlots(program, trained) : [], schedule: parseSchedule(scheduleRaw), endurance, runs: runSlots(endurance, trained),
      trained, knownFrom, distanceUnit: preferredDistance(h) };
  }, [h, view, today, programRaw, scheduleRaw, enduranceRaw]);
}
export const isRunning = (c: Calendar) => c.program !== null && !programOver(c.program, c.today);
/** Whether there is a week to show: a program that runs, or days that are planned otherwise. */
export const hasWeek = (c: Calendar) => isRunning(c) || plannedOn(c.schedule, c.today) !== null || c.runs.some((s) => s.date === c.today) || nextCard(c, c.today) !== null;

/** The week with a card for each day and what is in the chosen one, and under it the whole program on the calendar. `coach` and `food` are
 * about today, and only there with it. */
export default function TrainWeek({ c, selected, onSelect, action, mainRef, problem, coach, food, onChange }: {
  c: Calendar; selected: string; onSelect: (date: string) => void; action: (day: DayCard) => DayAction | null; mainRef: Ref<HTMLButtonElement>;
  /** Why the button of the day did nothing. */ problem: ReactNode; coach: ReactNode; food: ReactNode; onChange: () => void;
}) {
  const { today, program } = c, top = useRef<HTMLElement>(null), heading = useRef<HTMLHeadingElement>(null);
  /** From a button that goes away, or from one further down: the week above has changed. */
  const goTo = (date: string) => { onSelect(date); focusAfter(document.activeElement ?? document.body, heading.current); };
  const monday = mondayFor(selected), thisMonday = mondayFor(today), days = useMemo(() => weekCards(c, monday), [c, monday]), after = nextCard(c, selected), running = isRunning(c) ? program : null;
  const first = [c.trained[0]?.date ?? today, program?.schedule.start ?? today].reduce((a, b) => (a < b ? a : b));
  const last = [...(program ? [shiftCalendarDay(program.schedule.start, program.weeks * 7 - 1)] : []), ...c.endurance.map((e) => shiftCalendarDay(e.start, 27)),
    ...(c.schedule ? [shiftCalendarDay(c.schedule.start, 27)] : []), shiftCalendarDay(today, 7)].reduce((a, b) => (a > b ? a : b));
  const turn = (by: number) => { const to = shiftCalendarDay(selected, by); onSelect(mondayFor(to) === thisMonday ? today : to); };
  const chosen = days.find((d) => d.date === selected)!, slot = c.slots.find((s) => s.date === selected && s.day.name === chosen.title), nextText = after && `${after.title}, ${dayName(after.date, today)}`;
  const warmUp = slot?.day.kind === "run" && chosen.state !== "done" ? slot.day.exercises : [];
  return <>
    <section ref={top} aria-label="Your week" className="flex scroll-mt-[calc(var(--safe-top)+16px)] flex-col gap-3">
      <div className="flex min-h-11 items-center gap-1"><h2 ref={heading} tabIndex={-1} className="m-0 flex-1 text-title font-semibold text-charcoal outline-none">{weekName(monday, thisMonday)}</h2>
        {selected !== today && <Button variant="ghost" size="sm" onClick={() => goTo(today)}>Today</Button>}
        <button type="button" className="week-turn" aria-label="Week before" disabled={monday <= mondayFor(first)} onClick={() => turn(-7)}><Icon name="back" size={20} /></button>
        <button type="button" className="week-turn" aria-label="Week after" disabled={shiftCalendarDay(monday, 7) > last} onClick={() => turn(7)}><Icon name="next" size={20} /></button></div>
      <div><WeekStrip days={days} today={today} selected={selected} onSelect={onSelect} />
        <DayDeck key={monday} days={days} today={today} selected={selected} onSelect={onSelect} next={nextText ? `Next: ${nextText}` : null} action={action} mainRef={mainRef} /></div>
      {problem}
      <div hidden={selected !== today} className="flex flex-col gap-3 empty:hidden">{coach}</div>
      {(chosen.moves.length > 0 || warmUp.length > 0) && <div>{warmUp.length > 0 && <p className="m-0 text-caption text-muted">Warm up with these first.</p>}
        <ul key={selected} className="lift-list" aria-label={chosen.title}>{chosen.moves.map((move) => <LiftRow key={move.exercise} move={move} date={selected} today={today}
          path={slot?.day.exercises.includes(move.exercise) ? liftPath(c, slot.day.name, move.exercise) : []} />)}
          {warmUp.map((exercise) => <LiftRow key={exercise} move={{ exercise, load: null, unit: null }} path={[]} date={selected} today={today} />)}</ul></div>}
      <div hidden={selected !== today} className="empty:hidden">{food}</div>
      {after && chosen.state !== "rest" && <button type="button" className="week-next" onClick={() => (nextCard(c, after.date) ? onSelect : goTo)(after.date)}><span>Next</span><b>{nextText}</b><Icon name="next" size={16} /></button>}
    </section>
    {running && <section aria-label="Your program" className="flex flex-col gap-4">
      <div className="flex items-center gap-3"><div className="flex-1"><h2 className="m-0 text-title font-semibold text-charcoal">{running.name}</h2>
        <p className="m-0 text-caption text-muted">{`${c.slots.filter((s) => s.done).length} of ${c.slots.length} workouts done`}</p></div><Button variant="ghost" size="sm" onClick={onChange}>Change</Button></div>
      <ProgramWeeks c={c} doc={running} selected={selected} onSelect={(date) => {
        goTo(date); top.current?.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      }} /></section>}
  </>;
}
/** Every week of the program: what is new in it, and its days. */
function ProgramWeeks({ c, doc, selected, onSelect }: { c: Calendar; doc: ProgramDoc; selected: string; onSelect: (date: string) => void }) {
  const weeks = useMemo(() => weekSteps(doc).map((step) => ({ ...step, days: Array.from({ length: 7 }, (_, n) => dayCard(c, shiftCalendarDay(doc.schedule.start, (step.week - 1) * 7 + n))) })), [c, doc]);
  return <div><div className="week-names" aria-hidden="true">{weeks[0].days.map((d) => <span key={d.date}>{WEEKDAYS[weekdayIndex(d.date)].slice(0, 3)}</span>)}</div>
    <ol className="program-weeks">{weeks.map(({ week, title, detail, days }) => {
    const now = days.some((d) => d.date === c.today);
    return <li key={week} data-now={now || undefined}><div className="flex items-baseline justify-between gap-3"><h3 className="m-0 text-body font-semibold text-charcoal">{title}</h3>
      <span className="shrink-0 text-tiny text-muted">{`Week ${week}${now ? ", now" : ""}`}</span></div>
      <p className="m-0 text-caption text-muted">{detail}</p><WeekStrip small days={days} today={c.today} selected={selected} onSelect={onSelect} /></li>;
  })}</ol></div>;
}
