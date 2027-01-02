"use client";
import { useRef, useState } from "react";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import ListRow from "@/components/ui/ListRow";
import type { AccountHandle } from "@/lib/device/account";
import { mondayFor, shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { programDayOn, readActiveProgram } from "@/lib/training/active-program";
import type { ExerciseChange } from "@/lib/training/exercise-changes";
import { changeWorkout, undoWorkoutChange } from "@/lib/training/exercise-client";
import { MAX_EXERCISES } from "@/lib/training/limits";
import { moveWorkouts, undoWorkoutMove } from "@/lib/training/move-client";
import { movementGuideFor } from "@/lib/training/movement-guide";
import { daysBetween, type PlanSlot } from "@/lib/training/plan-slots";
import { exerciseKey } from "@/lib/training/shared";
import { movementsFor } from "@/lib/training/strength-program";
import { weekCards, type Calendar, type Move, type WeekLift } from "@/lib/training/week-calendar";
import ExercisePicker from "../studio/ExercisePicker";
import { Aside, LIST_CLS, MovementArt, OptionPills, plural, useFocusOnStep } from "../ui";
import LiftRow from "./LiftRow";
import { dayName, moveName } from "./WeekView";

const holds = (list: readonly string[], name: string) => list.some((x) => exerciseKey(x) === exerciseKey(name));
type Undone = { ok: boolean; reason?: string };
type Props = {
  h: AccountHandle; c: Calendar; /** The workout of the chosen day, while it can be changed. */ slot: PlanSlot | null; rows: readonly { move: Move; path: readonly WeekLift[] }[];
  editing: boolean; onSelect: (date: string) => void; /** Also takes the focus to the week, from a button that goes away. `up` brings the week into view. */ goTo: (date: string, up?: boolean) => void;
};
/** One workout of the program, changed by hand with what the coach uses for it. It stays after the change is made: its Undo is here. */
export default function EditWorkout({ h, c, slot, rows, editing, onSelect, goTo }: Props) {
  const { notice, notify, dismiss } = useActionFeedback(), turn = useRef<Promise<unknown>>(Promise.resolve()), busy = useRef(false), asked = useRef("");
  const failed = (message: string, again?: () => void) => notify({ tone: "error", message, ...(again ? { action: { label: "Undo", action: again } } : {}) });
  /** One after the other: each change, and each Undo, starts from what the one before it left. With a weak signal that one can take a while,
   *  and a person who sees nothing happen taps again: the same `what` is not asked for twice. */
  const inTurn = (what: string, work: () => Promise<void>) => {
    if (busy.current) { notify({ tone: "changed", message: "Saving the last change first" }); if (what === asked.current) return; }
    asked.current = what;
    turn.current = turn.current.then(() => { busy.current = true; return work(); }).catch(() => failed("That did not save. Try again.")).finally(() => { busy.current = false; });
  };
  const say = (message: string, date: string, back: () => Promise<Undone>, moved = false) => {
    const undo = () => inTurn("undo", async () => {
      const { ok, reason } = await back(); if (!ok) return failed(reason ?? "That did not save. Try again.", undo);
      // An exercise that came back has the focus already, when its list is open.
      if (moved || document.activeElement === document.body) goTo(date, moved); else onSelect(date);
      notify({ tone: "success", message: "Undone" });
    });
    notify({ tone: "success", message, action: { label: "Undo", action: undo } });
  };
  const change = ({ date, day }: PlanSlot, every: boolean, one: ExerciseChange, onDone?: () => void) => inTurn(JSON.stringify([date, every, one]), async () => {
    const { remove, add } = one, often = every ? "every week" : "this day only", weekly = every ? c.program!.days.find((d) => d.name === day.name)!.exercises : day.exercises;
    if (remove && !weekly.includes(remove)) return failed(`${moveName(remove)} is in this day only. Choose “Only this day” to change it.`);
    if (add && holds(weekly, add) && !holds(day.exercises, add)) return failed(`${moveName(add)} is in the other weeks already. Choose “Only this day” to add it here.`);
    const going = changeWorkout(h, { workout: day.name, ...(every ? {} : { date }), changes: [one] }, c.today);
    // It answers at once when nothing changed. Null: the plan is changed, and its saved routine is still on the way to the account.
    const early = await Promise.race([going, null]); if (early?.state === "refused") return failed(early.reason);
    const said = `${!remove ? `Added ${moveName(add!)}` : add ? `Swapped ${moveName(remove)} for ${moveName(add)}` : `Removed ${moveName(remove)}`}, ${often}.`;
    const back = async () => { const did = await going; return did.state === "changed" ? undoWorkoutChange(h, did.receipt) : { ok: false, reason: did.reason }; };
    onDone?.(); say(said, date, back);
    const did = await going; if (did.state === "changed" && did.copyKept) say(`${said} Its saved routine may still have the old exercises.`, date, back);
  });
  const move = ({ date, day: { name } }: PlanSlot, every: boolean, to: string) => inTurn(JSON.stringify([date, every, to]), async () => {
    // Every week starts with the first one that is still open, and not with the one on the screen. A week where the new day is done already stays as it is.
    const since = date < c.today ? date : c.today, goes = (d: string) => shiftCalendarDay(to, daysBetween(date, d));
    const from = every ? c.slots.find((s) => s.day.name === name && !s.done && s.date >= since && weekdayIndex(s.date) === weekdayIndex(date) && !c.slots.some((o) => o.done && o.date === goes(s.date)))?.date ?? date : date;
    const done = moveWorkouts(h, { moves: [{ from, to: goes(from), workout: name }], everyWeek: every }, c.today);
    if (done.state === "refused") return failed(done.reason);
    const { weeks, swapped } = done.moved, doc = readActiveProgram(h);
    if (doc && programDayOn(doc, to)?.name === name) goTo(to, true); // Every week can start in the next one: then this day stays as it is.
    say([`${name} is on ${every ? `${WEEKDAYS[weekdayIndex(to)]}s now, for ${plural(weeks, "week")}` : `${dayName(to, c.today)} now`}.`,
      ...swapped.map((s) => every ? `${s.name} changed days too.` : `${s.name} is on ${dayName(s.to[0], c.today)}.`)].join(" "), date, async () => undoWorkoutMove(h, done.receipt), true);
  });
  return <>{editing && slot && <Editor c={c} slot={slot} rows={rows} change={change} move={move} />}<ActionFeedbackToast notice={notice} onDismiss={dismiss} /></>;
}

function Editor({ c, slot, rows, change, move }: Pick<Props, "c" | "rows"> & {
  slot: PlanSlot; change: (slot: PlanSlot, every: boolean, one: ExerciseChange, onDone?: () => void) => void; move: (slot: PlanSlot, every: boolean, to: string) => void;
}) {
  const [every, setEvery] = useState(false), [adding, setAdding] = useState(false);
  const list = useRef<HTMLUListElement>(null), picker = useRef<HTMLDivElement>(null), add = useRef<HTMLButtonElement>(null), at = useRef<number | null>(0);
  const { exercises } = slot.day, over = slot.date < c.today, { equipment } = c.program!, library = movementsFor(equipment);
  const others = (names: readonly string[]) => names.filter((x) => !holds(exercises, x));
  // What was pressed goes with the change: on to the row that took its place, or back to the button that opened the pictures.
  useFocusOnStep(`${adding} ${exercises}`, () => adding ? picker.current : at.current === null ? add.current : list.current?.children[Math.min(at.current, exercises.length - 1)]?.querySelector("button") ?? null);
  const edit = (i: number, one: ExerciseChange) => { at.current = i; change(slot, every, one); };
  const like = (exercise: string) => { const { category } = movementGuideFor(exercise); return category === "cardio" ? [] : others(library[category]); };
  return <div className="flex flex-col gap-3">
    <OptionPills label="How often" options={[{ value: 0, label: "Only this day" }, { value: 1, label: "Every week" }]} value={Number(every)} onChange={(v) => setEvery(v === 1)} />
    {!over && <>
      <ul ref={list} className="lift-list" aria-label={`Change ${slot.day.name}`}>{rows.map(({ move: m, path }, i) => {
        const name = moveName(m.exercise), swaps = like(m.exercise);
        return <LiftRow key={m.exercise} move={m} path={path} date={slot.date} today={c.today}>
          {swaps.length > 0 ? <div><Aside>Swap for one that trains the same muscles</Aside><ul className={LIST_CLS} aria-label={`Swap ${name} for`}>{swaps.map((x) => <li key={x}>
            <ListRow title={moveName(x)} trailing={<MovementArt exercise={x} size="sm" decorative />} onClick={() => edit(i, { remove: m.exercise, add: x })} /></li>)}</ul></div>
            : <Aside>The library has no other one like this. Remove it and add one you know.</Aside>}
          {exercises.length > 1 && <Button className="self-start" aria-label={`Remove ${name}`} onClick={() => edit(i, { remove: m.exercise })}>Remove</Button>}</LiftRow>;
      })}</ul>
      {adding ? <><ExercisePicker ref={picker} title="Add an exercise" equipment={equipment} from={others(Object.values(library).flat())} onChoose={(x) => change(slot, every, { add: x }, () => { at.current = exercises.length; setAdding(false); })} />
        <Button variant="ghost" onClick={() => { at.current = null; setAdding(false); }}>Back</Button></>
        : exercises.length < MAX_EXERCISES && <Button ref={add} className="self-start" onClick={() => setAdding(true)}>Add an exercise</Button>}</>}
    <Disclosure title="Move to another day" variant="row" divider defaultOpen={over} keepMounted={false}><Days c={c} slot={slot} every={every} onMove={(to) => move(slot, every, to)} /></Disclosure></div>;
}
/** The other days of that week, each with what the move does there. A day that cannot take the workout says why, and is no button. */
function Days({ c, slot: { date, day }, every, onMove }: { c: Calendar; slot: PlanSlot; every: boolean; onMove: (to: string) => void }) {
  const on = (d: string) => every ? `${WEEKDAYS[weekdayIndex(d)]}s` : dayName(d, c.today), { start } = c.program!.schedule, end = shiftCalendarDay(start, c.program!.weeks * 7);
  const days = weekCards(c, mondayFor(date)).filter((d) => d.date !== date && (every || (d.date >= c.today && d.date >= start && d.date < end)));
  if (days.length === 0) return <Aside>No other day is left in this week.</Aside>;
  return <ul className={LIST_CLS} aria-label={`Move ${day.name} to`}>{days.map((d) => {
    // A program can begin in the middle of a week: a day before that holds its workout from the next week on.
    const there = c.slots.find((s) => s.date === d.date) ?? c.slots.find((s) => every && !s.done && s.date > c.today && s.day.name !== day.name && weekdayIndex(s.date) === weekdayIndex(d.date)), done = there?.done && d.date >= c.today, stays = there && !every && (date < c.today || d.date === c.program!.race?.date);
    return <li key={d.date}><ListRow title={<span className="inline-block first-letter:uppercase">{on(d.date)}</span>} onClick={done || stays ? undefined : () => onMove(d.date)}
      meta={!there ? d.state === "rest" ? "Free" : `${d.title} stays there too` : done ? `${there.day.name} is done` : stays ? `${there.day.name} is on that day` : `${there.day.name} goes to ${on(date)}`} /></li>;
  })}</ul>;
}
