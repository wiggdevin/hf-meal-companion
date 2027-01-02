"use client";
import dynamic from "next/dynamic";
import { Suspense, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Icon } from "@/components/jados/Kit";
import Button from "@/components/ui/Button";
import type { AccountHandle } from "@/lib/device/account";
import { mondayFor, shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { programOver } from "@/lib/training/active-program";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { liveGuide, targetFor, type RoutineCue } from "@/lib/training/routine-day";
import { plannedOn } from "@/lib/training/schedule";
import { dayCard, liftPath, nextCard, weekCards, type Calendar, type DayCard } from "@/lib/training/week-calendar";
import { raceNow, raceSteps } from "@/lib/training/race-plan";
import { weekSteps } from "@/lib/training/week-plan";
import { focusAfter } from "../place";
import { AlertLine, plural } from "../ui";
import LiftRow from "./LiftRow";
import { DayDeck, dayName, weekName, WeekStrip, type DayAction } from "./WeekView";

const loadEditor = () => import("./EditWorkout"), EditWorkout = dynamic(loadEditor);
export const isRunning = (c: Calendar) => c.program !== null && !programOver(c.program, c.today);
/** Whether there is a week to show: a program that runs, or days that are planned otherwise. */
export const hasWeek = (c: Calendar) => isRunning(c) || plannedOn(c.schedule, c.today) !== null || c.runs.some((s) => s.date === c.today) || nextCard(c, c.today) !== null;

function adjustedDay(day: DayCard, cue?: RoutineCue | null): DayCard {
  if (!cue || day.date !== cue.date || day.state === "done") return day;
  if (cue.mode === "rest") return { ...day, state: "rest", title: "Rest", kind: null, mark: null, moves: [], minutes: null, line: null, note: null };
  if (cue.cardio && (day.kind === "run" || day.state === "rest"))
    return { ...day, state:"now", title:cue.title??day.title, minutes: cue.cardio.minutes, line: cue.cardio.intensity };
  if (day.kind !== "lift") return day;
  return { ...day, minutes: cue.mode === "short" ? null : day.minutes, line: cue.mode === "short" ? "Shorter session" : "Today's targets by exercise" };
}

/** The week with a card for each day and what is in the chosen one, and under it the whole program on the calendar. `coach` and `food` are
 * about today, and only there with it. */
export default function TrainWeek({ h, c: source, cue, selected, onSelect, action, mainRef, problem, coach, food, onChange }: {
  h: AccountHandle; c: Calendar; cue?: RoutineCue | null; selected: string; onSelect: (date: string) => void; action: (day: DayCard) => DayAction | null; mainRef: Ref<HTMLButtonElement>;
  /** Why the button of the day did nothing. */ problem: ReactNode; coach: ReactNode; food: ReactNode; onChange: () => void;
}) {
  // Alter only this render of the calendar. A logged session and the user's saved program remain unchanged.
  const c = useMemo<Calendar>(() => {
    if (!cue || cue.mode === "rest") return source;
    return { ...source, slots: source.slots.map((slot) => {
      if (slot.done || slot.date !== cue.date || slot.day.kind !== "lift") return slot;
      return { ...slot, day: { ...slot.day, guide: liveGuide(slot.day.guide, cue) ?? slot.day.guide } };
    }) };
  }, [source, cue]);
  const { today, program } = c, top = useRef<HTMLElement>(null), heading = useRef<HTMLHeadingElement>(null);
  /** From a button that goes away, or from one further down: the week above has changed. `up` also brings it into view. */
  const goTo = (date: string, up = false) => {
    onSelect(date); focusAfter(document.activeElement ?? document.body, heading.current);
    if (up) top.current?.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  const monday = mondayFor(selected), thisMonday = mondayFor(today), next = nextCard(c, selected), running = isRunning(c) ? program : null;
  const after = cue?.mode === "rest" && next?.date === today ? nextCard(c, today) : next;
  const days = useMemo(() => weekCards(c, monday).map((day) => adjustedDay(day, cue)), [c, monday, cue]);
  const first = [c.trained[0]?.date ?? today, program?.schedule.start ?? today, ...c.endurance.map((e) => e.start)].reduce((a, b) => (a < b ? a : b));
  const last = [...(program ? [shiftCalendarDay(program.schedule.start, program.weeks * 7 - 1)] : []), ...c.endurance.map((e) => shiftCalendarDay(e.start, 27)),
    ...(c.schedule ? [shiftCalendarDay(c.schedule.start, 27)] : []), shiftCalendarDay(today, 7)].reduce((a, b) => (a > b ? a : b));
  const turn = (by: number) => { const to = shiftCalendarDay(selected, by); onSelect(mondayFor(to) === thisMonday ? today : to); };
  const chosen = days.find((d) => d.date === selected)!, slot = c.slots.find((s) => s.date === selected && s.day.name === chosen.title), nextText = after && `${after.title}, ${dayName(after.date, today)}`;
  const warmUp = slot?.day.kind === "run" && chosen.state !== "done" ? slot.day.exercises : [];
  const rows = [...chosen.moves.map((move) => {
    const path = slot?.day.exercises.includes(move.exercise) ? liftPath(c, slot.day.name, move.exercise, selected) : [];
    const plan = cue && selected === today && chosen.state === "now" ? targetFor(cue, move.exercise)?.plan : null;
    const weight = plan?.value && plan.unit ? { load: plan.value, unit: plan.unit } : null;
    return weight ? { move: { ...move, ...weight }, path: path.map((p) => (p.date === today ? { ...p, ...weight } : p)) } : { move, path };
  }), ...warmUp.map((exercise) => ({ move: { exercise, load: null, unit: null }, path: [] }))];
  // A workout of this week that was missed can still move. One of an earlier week has no day left in it, and a race stays as it is.
  const open = running && slot && !slot.done && slot.date >= thisMonday && slot.date !== running.race?.date ? slot : null, [editor, setEditor] = useState<"loading" | "ready" | "missing" | null>(null), [changing, setChanging] = useState<string | null>(null);
  if (changing !== null && changing !== selected) setChanging(null);
  const editing = changing === selected && open !== null;
  const edit = async () => {
    if (editing) { setChanging(null); return; }
    // Fetched first: a part that a phone without a connection cannot get would take the page with it. Once here it stays, with its Undo.
    if (editor !== "ready") { setEditor("loading"); try { await loadEditor(); } catch { setEditor("missing"); return; } setEditor("ready"); }
    setChanging(selected);
  };
  const list = rows.length > 0 && <ul key={selected} className="lift-list" aria-label={chosen.title}>{rows.map((row) => <LiftRow key={row.move.exercise} {...row} date={selected} today={today} />)}</ul>;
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
      <div className="empty:hidden">
        {open ? <div className="flex items-center justify-between gap-3"><p className="m-0 text-caption text-muted">{warmUp.length > 0 ? "Warm up with these first." : rows.length > 0 && plural(rows.length, "exercise")}</p>
          <Button variant="ghost" size="sm" aria-expanded={editing} aria-busy={editor === "loading"} onClick={() => { void edit(); }}>{editing ? "Done" : editor === "loading" ? "Opening…" : open.date < today ? "Move workout" : "Change workout"}</Button></div>
          : warmUp.length > 0 && <p className="m-0 text-caption text-muted">Warm up with these first.</p>}
        {editor === "missing" && <AlertLine text="This part is not on your phone yet. Connect once and try again." />}
        {!editing && list}{editor === "ready" && <Suspense fallback={editing && list}><EditWorkout h={h} c={c} slot={open} rows={rows} editing={editing} onSelect={onSelect} goTo={goTo} /></Suspense>}</div>
      <div hidden={selected !== today} className="empty:hidden">{food}</div>
      {after && chosen.state !== "rest" && <button type="button" className="week-next" onClick={() => (nextCard(c, after.date) ? onSelect : goTo)(after.date)}><span>Next</span><b>{nextText}</b><Icon name="next" size={16} /></button>}
    </section>
    {running && <section aria-label="Your program" className="flex flex-col gap-4">
      <div className="flex items-center gap-3"><div className="flex-1"><h2 className="m-0 text-title font-semibold text-charcoal">{running.name}</h2>
        <p className="m-0 text-caption text-muted">{running.race ? raceNow(running, today) : `${c.slots.filter((s) => s.done).length} of ${c.slots.length} workouts done`}</p></div><Button variant="ghost" size="sm" onClick={onChange}>Change</Button></div>
      <ProgramWeeks cue={cue} c={c} doc={running} selected={selected} onSelect={(date) => goTo(date, true)} /></section>}
  </>;
}
/** Every week of the program: what is new in it, and its days. */
function ProgramWeeks({ c, doc, selected, onSelect, cue }: { cue?: RoutineCue | null; c: Calendar; doc: ProgramDoc; selected: string; onSelect: (date: string) => void }) {
  const weeks = useMemo(() => (doc.race ? raceSteps(doc, c.distanceUnit) : weekSteps(doc)).map((step) => ({ ...step, days: Array.from({ length: 7 }, (_, n) => adjustedDay(dayCard(c, shiftCalendarDay(doc.schedule.start, (step.week - 1) * 7 + n)), cue)) })), [c, doc, cue]);
  return <div><div className="week-names" aria-hidden="true">{weeks[0].days.map((d) => <span key={d.date}>{WEEKDAYS[weekdayIndex(d.date)].slice(0, 3)}</span>)}</div>
    <ol className="program-weeks">{weeks.map(({ week, title, detail, days }) => {
    const now = days.some((d) => d.date === c.today);
    return <li key={week} data-now={now || undefined}><div className="flex items-baseline justify-between gap-3"><h3 className="m-0 text-body font-semibold text-charcoal">{title}</h3>
      <span className="shrink-0 text-tiny text-muted">{`Week ${week}${now ? ", now" : ""}`}</span></div>
      <p className="m-0 text-caption text-muted">{detail}</p><WeekStrip small days={days} today={c.today} selected={selected} onSelect={onSelect} /></li>;
  })}</ol></div>;
}
