"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import DateField from "@/components/ui/DateField";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { isCurrent, onAccountGone } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { shiftCalendarDay } from "@/lib/today/calendar";
import {
  makeEndurancePlan, moveLongRun, readEndurancePlan, saveEndurancePlan, toggleEasier,
  type EndurancePlan as Plan, type EnduranceSession, type Sport,
} from "@/lib/training/endurance-plan";
import { clockText, dayText, parseFigure } from "@/lib/training/figures";
import { dateInZone } from "@/lib/zoned-time";
import { ChipGroup } from "./SetFields";
import type { TrainingStore } from "./store";

type Props = { store: TrainingStore; tz: string };
/** What is open for one sport. Each sport keeps its own, so looking at the other one drops nothing. */
type Work = {
  draft: Plan | null;
  /** Choosing a new plan while a saved one stands. */
  choosing: boolean;
  /** Null is today. */
  start: string | null;
  minutes: string;
  seconds: string;
  /** Null is the week of today. */
  week: number | null;
};
/** `quiet`: the screen shows it already, so only a screen reader is told. */
type Said = { text: string; quiet: boolean };
type Problem = { at: "pace" | "move" | "save" | "start"; text: string } | null;

const SPORTS: [Sport, string][] = [["run", "Running"], ["ride", "Cycling"]];
const WEEKS = [0, 1, 2, 3];
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const NOTHING: Said = { text: "", quiet: true };
const FRESH: Work = { draft: null, choosing: false, start: null, minutes: "", seconds: "", week: null };

/** "Tue, Mar 16": a calendar day, the same in every zone. */
const dayOf = (date: string) => dayText(`${date}T12:00:00Z`, "UTC");
const nameOf = ({ kind, easier }: EnduranceSession, sport: Sport) => `${easier ? "easier " : ""}${kind} ${sport}`;
const titled = (text: string) => text[0].toUpperCase() + text.slice(1);
const weekStart = (plan: Plan, week: number) => shiftCalendarDay(plan.start, week * 7);
const weekOf = (plan: Plan, today: string) => WEEKS.findLast((week) => today >= weekStart(plan, week)) ?? 0;
const same = (a: Plan | null, b: Plan | null) => JSON.stringify(a) === JSON.stringify(b);

function effortOf({ kind, easier }: EnduranceSession, { sport, paceSecondsPerKm: pace }: Plan): string {
  if (easier || kind === "easy") return "Easy effort, no pace goal";
  if (kind === "long") return `The longest ${sport} of the week, no pace goal`;
  return sport === "run" && pace !== null ? `Your reference pace, ${clockText(pace)} per km` : "Steady effort you can hold";
}

/** Both fields empty is no pace. Nothing is guessed from one that is half filled in. */
function readPace({ minutes, seconds }: Work): { pace: number | null; wrong: string | null } {
  const [m, s] = [minutes, seconds].map((text) => parseFigure(text, { min: 0, max: 59, step: 1 }));
  const no = (wrong: string) => ({ pace: null, wrong });
  if (!m.valid || !s.valid) return no("Enter whole numbers from 0 to 59.");
  if (m.value === null) return s.value === null ? { pace: null, wrong: null } : no("Enter the minutes too.");
  const pace = m.value * 60 + (s.value ?? 0);
  return pace === 0 ? no("Enter a pace above 0:00, or leave both empty.") : { pace, wrong: null };
}

/**
 * Four weeks of runs or rides, three a week, kept on this device for the account, one plan per sport.
 * What is previewed, moved or made easier is a draft, written only by "Save to this device". Starting a
 * run makes an ordinary live run; nothing that is recorded changes the plan or its pace. Rides are
 * planned only: the recorder knows no rides. Another sign-in sees nothing of it.
 */
export default function EndurancePlan({ store, tz }: Props) {
  const { h } = store;
  const here = useSyncExternalStore(onAccountGone, () => isCurrent(h), () => true);
  return here ? <Planner key={`${h.userId}:${h.epoch}`} store={store} tz={tz} /> : null;
}

function Planner({ store, tz }: Props) {
  const { h } = store;
  const [open, setOpen] = useState(false);
  /** Set when the card opens, before anything reads it. */
  const [today, setToday] = useState("");
  const [sport, setSport] = useState<Sport>("run");
  const [plans, setPlans] = useState<Record<Sport, Plan | null>>({ run: null, ride: null });
  const [works, setWorks] = useState<Record<Sport, Work>>({ run: FRESH, ride: FRESH });
  const [said, setSaid] = useState(NOTHING);
  const [problem, setProblem] = useState<Problem>(null);
  const [starting, setStarting] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const [saved, work] = [plans[sport], works[sport]];
  const { draft } = work;
  const step = draft !== null ? "draft" : saved === null || work.choosing ? "choose" : "saved";
  // The button that led to this step is gone, so the keyboard and a screen reader go on at its heading.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = false;
  }, [step]);

  const tell = (text: string, quiet = false) => { setSaid({ text, quiet }); setProblem(null); };
  const change = (next: Partial<Work>) => setWorks({ ...works, [sport]: { ...work, ...next } });
  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setToday(dateInZone(new Date(), tz) ?? todayIso());
    setPlans({ run: readEndurancePlan(h, "run"), ride: readEndurancePlan(h, "ride") });
    tell("", true);
  };
  const go = (next: Partial<Work>, text = "") => {
    moved.current = true;
    change(next);
    tell(text);
  };
  const preview = () => {
    const { pace, wrong } = sport === "run" ? readPace(work) : { pace: null, wrong: null };
    if (wrong !== null) { setProblem({ at: "pace", text: wrong }); return; }
    go({ draft: makeEndurancePlan(work.start ?? today, sport, pace), week: null });
  };
  const chooseNew = ({ start, paceSecondsPerKm: pace }: Plan) => go({ choosing: true, start: start < today ? null : start,
    minutes: pace === null ? "" : String(Math.floor(pace / 60)), seconds: pace === null ? "" : String(pace % 60).padStart(2, "0") });
  const edit = (next: Plan, text: string) => { change({ draft: next }); tell(text, true); };
  const move = (plan: Plan, session: EnduranceSession, date: string) => {
    if (date === session.date) { setProblem(null); return; }
    const name = nameOf(session, sport);
    const taken = plan.sessions.find((other) => other.id !== session.id && other.date === date);
    const next = taken ? null : moveLongRun(plan, session.id, date);
    if (next !== null) { edit(next, `${titled(name)} moved to ${dayOf(date)}.`); return; }
    setProblem({ at: "move", text: taken ? `${dayOf(date)} already has your ${nameOf(taken, sport)}. Choose another day.`
      : `Your ${name} can't move to ${dayOf(date)}. Choose another day in its week.` });
  };
  const save = (plan: Plan) => {
    let kept = false;
    try { kept = saveEndurancePlan(h, plan); } catch { /* the account is gone, and this screen goes with it */ }
    if (!kept) {
      setSaid(NOTHING);
      setProblem({ at: "save", text: saved === null ? "Your preview is still here. Try saving again."
        : "Your changes are still here, and the saved plan is unchanged. Try saving again." });
      return;
    }
    setPlans({ ...plans, [sport]: plan });
    go({ draft: null, choosing: false }, "Saved to this device.");
  };
  const decline = () => go({ draft: null, choosing: false },
    saved === null ? "Nothing was saved." : "Your saved plan is unchanged.");
  const start = async (session: EnduranceSession) => {
    setStarting(true);
    tell("", true);
    const refusal = await store.start("run", tz, titled(nameOf(session, "run")));
    setProblem(refusal && { at: "start", text: refusal.message });
    setStarting(false);
  };
  const other = SPORTS.find(([value]) => value !== sport)!;
  const waiting = works[other[0]].draft;
  const word = sport === "run" ? "running" : "cycling";

  return <Disclosure title="Endurance plan" heading={2} open={open} onOpenChange={toggle}>
    <div className="flex flex-col gap-3">
      <ChipGroup label="Sport">
        {SPORTS.map(([value, label]) => <Chip key={value} selected={sport === value} disabled={starting}
          onClick={() => { if (value !== sport) { setSport(value); tell("", true); } }}>{label}</Chip>)}
      </ChipGroup>
      {waiting !== null && !same(waiting, plans[other[0]]) &&
        <Aside>{`Your ${other[1].toLowerCase()} plan isn't saved yet. Switch back to save or decline it.`}</Aside>}
      <h3 ref={heading} tabIndex={-1} className="m-0 text-body font-semibold text-charcoal outline-none">
        {draft !== null ? `Preview: 4 weeks of ${word}` : step === "saved" ? `4 weeks of ${word}` : `Plan 4 weeks of ${word}`}</h3>
      <p role="status" className={said.quiet || said.text === "" ? "sr-only" : "m-0 text-caption text-muted"}>{said.text}</p>

      {step === "choose" && <>
        <div className="flex flex-col gap-1">
          <span aria-hidden="true" className="text-caption text-muted">Start date</span>
          <DateField label="Start date" className="min-h-11 w-full px-3" value={work.start ?? today} today={today || undefined}
            onChange={(next) => change({ start: next })} />
        </div>
        {sport === "run" && <PaceFields work={work} problem={problem?.at === "pace" ? problem.text : null}
          onChange={(next) => { change(next); setProblem(null); }} />}
        <Aside>{`Three ${sport}s a week: one easy, one steady and one long.`}</Aside>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={preview}>Preview plan</Button>
          {saved !== null && <Button variant="tertiary" onClick={decline}>Keep saved plan</Button>}
        </div>
      </>}

      {draft !== null && <>
        <Week plan={draft} week={work.week ?? weekOf(draft, today)} onWeek={(week) => { change({ week }); setProblem(null); }}>
          {(session) => <>
            {session.kind !== "easy" && <div role="group" aria-label={`Effort for ${dayOf(session.date)}`} className="pill-in flex gap-1 p-1">
              {[false, true].map((easier) => <Chip key={String(easier)} selected={session.easier === easier}
                onClick={() => { if (session.easier !== easier) edit(toggleEasier(draft, session.id),
                  `${titled(nameOf({ ...session, easier }, sport))} on ${dayOf(session.date)}.`); }}>{easier ? "Easier" : "As planned"}</Chip>)}
            </div>}
            {session.kind === "long" && <Disclosure variant="row" size="sm" title={`Move long ${sport}`}>
              <div className="flex flex-col gap-2">
                <DayChoice plan={draft} session={session} onMove={(date) => move(draft, session, date)} />
                {problem?.at === "move" && <p role="alert" className="m-0 text-caption text-alert">{problem.text}</p>}
              </div>
            </Disclosure>}
          </>}
        </Week>
        <PaceNote plan={draft} />
        <Aside>{saved === null ? "Nothing is saved yet."
          : `Saving replaces the ${word} plan on this device. Your recorded activities stay the same.`}</Aside>
        {problem?.at === "save" && <Notice tone="error" title="This plan couldn't be saved on this device">{problem.text}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => save(draft)}>Save to this device</Button>
          <Button variant="tertiary" onClick={decline}>{saved === null ? "Decline plan" : "Decline changes"}</Button>
        </div>
      </>}

      {step === "saved" && saved !== null && <>
        <Week plan={saved} week={work.week ?? weekOf(saved, today)} onWeek={(week) => change({ week })}
          action={sport === "run" ? (session) => <Button variant="secondary" disabled={starting} onClick={() => { void start(session); }}
            aria-label={`Start run: ${nameOf(session, "run")}, ${dayOf(session.date)}`}>Start run</Button> : undefined} />
        {problem?.at === "start" && <Notice tone="error" title={problem.text} />}
        <PaceNote plan={saved} />
        <div className="flex flex-wrap gap-2">
          <Button variant="tertiary" disabled={starting} onClick={() => go({ draft: saved })}>Change plan</Button>
          <Button variant="ghost" disabled={starting} onClick={() => chooseNew(saved)}>New plan</Button>
        </div>
      </>}
    </div>
  </Disclosure>;
}

/** One week of the plan: its days in order, what each session is, and what can be done with it. */
function Week({ plan, week, onWeek, action, children }: {
  plan: Plan; week: number; onWeek: (week: number) => void;
  /** Beside the session. */
  action?: (session: EnduranceSession) => ReactNode;
  /** Under the session. */
  children?: (session: EnduranceSession) => ReactNode;
}) {
  const [from, next] = [weekStart(plan, week), weekStart(plan, week + 1)];
  return <div className="flex flex-col gap-2">
    <ChipGroup label="Week">
      {WEEKS.map((w) => <Chip key={w} aria-label={`Week ${w + 1}`} selected={w === week} onClick={() => onWeek(w)}>{w + 1}</Chip>)}
    </ChipGroup>
    <h4 className="m-0 text-caption font-semibold text-charcoal">{`${dayOf(from)} to ${dayOf(shiftCalendarDay(next, -1))}`}</h4>
    <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
      {plan.sessions.filter(({ date }) => date >= from && date < next).map((session) => <li key={session.id} className="flex flex-col gap-2 py-2">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-caption text-muted">{dayOf(session.date)}</span>
            <span className="break-words text-body font-semibold text-charcoal">{titled(nameOf(session, plan.sport))}</span>
            <span className="break-words text-caption text-muted">{effortOf(session, plan)}</span>
          </div>
          {action?.(session)}
        </div>
        {children?.(session)}
      </li>)}
    </ul>
  </div>;
}

/** The seven days of the session's own week. A day that is taken can be tapped, and says by what. */
function DayChoice({ plan, session, onMove }: { plan: Plan; session: EnduranceSession; onMove: (date: string) => void }) {
  const from = weekStart(plan, weekOf(plan, session.date));
  return <div role="group" aria-label={`Day of the long ${plan.sport}`} className="grid grid-cols-4 gap-1">
    {DAYS.map((day) => {
      const date = shiftCalendarDay(from, day);
      const selected = date === session.date;
      const taken = plan.sessions.find((other) => other.id !== session.id && other.date === date);
      const [weekday] = dayOf(date).split(",");
      return <Chip key={date} selected={selected} className={selected ? "" : "chip-idle"} onClick={() => onMove(date)}
        aria-label={taken ? `${dayOf(date)}, has your ${nameOf(taken, plan.sport)}` : dayOf(date)}>
        <span className="block">{weekday}</span>
        <span className={`block tabular-nums ${taken ? "line-through" : ""}`.trim()}>{Number(date.slice(8))}</span>
      </Chip>;
    })}
  </div>;
}

function PaceFields({ work, problem, onChange }: {
  work: Work; problem: string | null; onChange: (next: Partial<Work>) => void;
}) {
  const id = useId();
  const part = (key: "minutes" | "seconds", label: string) => <Field id={`${id}-${key}`} label={label} className="flex-1"
    inputMode="numeric" autoComplete="off" value={work[key]} onChange={(e) => onChange({ [key]: e.target.value })}
    aria-invalid={problem === null ? undefined : "true"} aria-describedby={problem === null ? undefined : `${id}-wrong`} />;
  return <div role="group" aria-labelledby={`${id}-pace`} className="flex flex-col gap-1">
    <span id={`${id}-pace`} className="text-caption text-charcoal">Your reference pace per km (optional)</span>
    <div className="flex items-start gap-2">{part("minutes", "Pace minutes")}{part("seconds", "Pace seconds")}</div>
    {problem !== null && <p id={`${id}-wrong`} role="alert" className="m-0 text-caption text-alert">{problem}</p>}
    <Aside>Enter a pace you know. It is used for steady runs only.</Aside>
  </div>;
}

function PaceNote({ plan: { sport, paceSecondsPerKm: pace } }: { plan: Plan }) {
  if (sport === "ride") return <Aside>Rides are for planning only. They can&apos;t be started or recorded here.</Aside>;
  return <Aside>{pace === null ? "No reference pace entered. Steady runs go by effort."
    : `Reference pace ${clockText(pace)} per km, entered by you. A single activity never changes it.`}</Aside>;
}

function Aside({ children }: { children: ReactNode }) {
  return <p className="m-0 text-caption text-muted">{children}</p>;
}
