"use client";
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode, type Ref } from "react";
import { Icon } from "@/components/jados/Kit";
import Button from "@/components/ui/Button";
import { shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import type { DayCard } from "@/lib/training/week-calendar";
import { MovementArt } from "../ui";

const weekday = (date: string) => WEEKDAYS[weekdayIndex(date)].slice(0, 3);
export const dayName = (date: string, today: string) => date === today ? "today" : `${weekday(date)} ${Number(date.slice(8))}`;
const away = (date: string, today: string) => {
  const n = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  return n === 0 || Math.abs(n) > 6 ? "" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : n > 0 ? `In ${n} days` : `${-n} days ago`;
};
export const moveName = (exercise: string) => { const name = exercise.replace(/^(dumbbell|bodyweight|weighted) /i, ""); return name.charAt(0).toUpperCase() + name.slice(1); };
const SAID = { done: "done", now: "to do", planned: "planned", missed: "missed", unknown: "planned", rest: "" } as const;
const Bike = () => <svg className="ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <circle cx="5.5" cy="16" r="3.5" /><circle cx="18.5" cy="16" r="3.5" /><path d="M5.5 16 9 8.5h6L18.5 16M9 8.5l3.5 7.5L15 8.5M8 6h2.5" /></svg>;
/** What stands in the circle of a day: a tick, a cross, the letter of the workout or the picture of its kind. */
function Mark({ day: { state, mark, kind } }: { day: DayCard }) {
  return <span className="week-mark">{state === "done" ? <Icon name="check" size={14} /> : state === "missed" ? <Icon name="x" size={12} /> : state === "rest" ? null
    : mark && mark.length < 3 ? mark : kind === "ride" ? <Bike /> : <Icon name={kind === "run" ? "walk" : "dumbbell"} size={14} />}</span>;
}
/** Seven days at a glance. Without `onSelect` it is only to be read. */
export function WeekStrip({ days, today, selected, onSelect, small = false }: {
  days: readonly DayCard[]; today: string; selected?: string; onSelect?: (date: string) => void; /** A row of a longer calendar: without the names of the days. */ small?: boolean;
}) {
  const at = days.findIndex((d) => d.date === selected);
  return <ol className="week-strip" data-small={small || undefined} aria-label="Days" style={{ "--at": at } as CSSProperties}>
    {at >= 0 && <li className="week-tab" aria-hidden="true" data-edge={at === 0 ? "first" : at === days.length - 1 ? "last" : undefined} />}
    {days.map((day) => {
      const said = [weekday(day.date), Number(day.date.slice(8)), day.date === today && "today", day.title, SAID[day.state]].filter(Boolean).join(", ");
      const inside = <>{!small && <span className="text-tiny">{weekday(day.date)}</span>}<b>{Number(day.date.slice(8))}</b><Mark day={day} /></>;
      return <li key={day.date} data-state={day.state} data-today={day.date === today || undefined}>{onSelect
        ? <button type="button" aria-label={said} aria-pressed={day.date === selected} onClick={() => onSelect(day.date)}>{inside}</button>
        : <div><span className="sr-only">{said}</span><span aria-hidden="true" className="contents">{inside}</span></div>}</li>;
    })}</ol>;
}

const Line = () => <svg className="week-card-line" viewBox="0 0 300 300" preserveAspectRatio="none" aria-hidden="true">
  <path d="M-10 230C40 238 52 152 96 148s40 54 82 40 26-108 66-116 44-14 70-40" /></svg>;
/** One day as a picture: what it asks for, or what was done. The one button of the day goes in as `children`. */
export function WorkoutCard({ day, today, next, children }: { day: DayCard; today: string; next?: string | null; children?: ReactNode }) {
  const done = day.state === "done", resting = day.state === "rest";
  const line = done ? [day.sets ? `${day.sets} sets` : day.line, day.minutes === null ? null : `${day.minutes} min`].filter(Boolean).join(" in ") : day.line;
  return <>
    <div className="week-card-art" aria-hidden="true">{day.kind === "run" || day.kind === "ride" ? <Line />
      : <MovementArt exercise={resting ? "90/90 hip switch" : day.moves[0]?.exercise ?? "Goblet squat"} size="stage" decorative />}</div>
    <div className="week-card-in">
      <p className="week-card-top"><b>{day.date === today ? "Today" : dayName(day.date, today)}</b><span>{away(day.date, today)}</span>
        <strong>{done ? <><Icon name="check" size={14} />Done</> : day.state === "missed" ? "Missed" : day.minutes !== null && `${day.minutes} min`}</strong></p>
      <div className="week-card-words"><h3 className="week-card-title">{day.title}</h3>
        {(line || (resting && next)) && <p className="m-0 text-body">{line || next}</p>}
        {day.note && <p className="m-0 text-caption">{day.note}</p>}</div>
      {children}</div></>;
}
export type DayAction = { label: string; main: boolean; onPress: () => void };
/** The days in one frame. A swipe chooses a day, and a day chosen elsewhere slides in. */
export function DayDeck({ days, today, selected, onSelect, next, action, mainRef }: {
  days: readonly DayCard[]; today: string; selected: string; onSelect: (date: string) => void; next: string | null; action: (day: DayCard) => DayAction | null; mainRef: Ref<HTMLButtonElement>;
}) {
  const deck = useRef<HTMLDivElement>(null), goal = useRef<number | null>(null), swiped = useRef<string | null>(null), opened = useRef(false), hand = useRef(false);
  const at = days.findIndex((d) => d.date === selected);
  useLayoutEffect(() => {
    const el = deck.current, own = swiped.current === selected; swiped.current = null; if (!el || own) return; // The finger is already on its way there.
    const left = at * el.clientWidth;
    hand.current = false;
    if (Math.abs(el.scrollLeft - left) > 2) { goal.current = at; el.scrollTo?.({ left, behavior: opened.current ? "auto" : "instant" }); }
    opened.current = true;
  }, [at, selected]);
  const settle = () => {
    const el = deck.current; if (!el?.clientWidth) return;
    const near = Math.max(0, Math.min(days.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
    if (goal.current !== null) { if (near === goal.current) goal.current = null; return; }
    if (near === at) return;
    // Only a hand chooses a day. A turned phone or a new layout can move the frame too, and then it goes back.
    if (!hand.current) el.scrollTo?.({ left: at * el.clientWidth, behavior: "instant" }); else { swiped.current = days[near].date; onSelect(days[near].date); }
  };
  const grab = () => { goal.current = null; hand.current = true; };
  return <div ref={deck} className="week-deck" data-edge={at === 0 ? "first" : at === days.length - 1 ? "last" : undefined} onScroll={settle} onPointerDown={grab} onWheel={grab}>{days.map((day, i) => {
    const on = i === at, act = action(day);
    return <article key={day.date} className="week-card" aria-label={`${day.date === today ? "Today" : dayName(day.date, today)}, ${day.title}`} aria-hidden={!on} inert={!on}>
      <WorkoutCard day={day} today={today} next={next}>
        {act && <Button ref={on ? mainRef : undefined} variant={act.main ? "primary" : "secondary"} size="lg" block onClick={act.onPress}>{act.label}</Button>}</WorkoutCard></article>;
  })}</div>;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function weekName(monday: string, thisMonday: string): string {
  const n = Math.round((Date.parse(monday) - Date.parse(thisMonday)) / (7 * 86_400_000)), sunday = shiftCalendarDay(monday, 6);
  if (Math.abs(n) < 2) return n === 0 ? "This week" : n > 0 ? "Next week" : "Last week";
  const [a, b] = [monday, sunday].map((d) => MONTHS[Number(d.slice(5, 7)) - 1]);
  return `${a} ${Number(monday.slice(8))} – ${a === b ? "" : `${b} `}${Number(sunday.slice(8))}`;
}
