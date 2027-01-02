"use client";
import { useEffect, useId, useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import DateField from "@/components/ui/DateField";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { enduranceName, makeEndurancePlan, moveLongRun, readEndurancePlan, saveEndurancePlan, toggleEasier, type EndurancePlan as Plan,
  type EnduranceSession, type Sport } from "@/lib/training/endurance-plan";
import { clockText, dayText, parseFigure } from "@/lib/training/figures";
import { subscribeSchedule } from "@/lib/training/schedule";
import RideHint from "./RideHint";
import { ChipGroup } from "./sets";
import type { TrainingStore } from "./store";
import { AccountGate, AlertLine, Aside, BtnRow, H3_CLS, LIST_CLS, Stack, StatusLine, useStepFocus } from "./ui";
import { useToday } from "./useToday";

type Work = { draft: Plan | null; choosing: boolean; start: string | null; minutes: string; seconds: string; week: number | null };
type Problem = { at: "pace" | "move" | "save" | "start"; text: string } | null;
const SPORTS: [Sport, string][] = [["run", "Running"], ["ride", "Cycling"]];
const WEEKS = [0, 1, 2, 3];
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const NOTHING = { text: "", quiet: true };
const FRESH: Work = { draft: null, choosing: false, start: null, minutes: "", seconds: "", week: null };
const dayOf = (date: string) => dayText(`${date}T12:00:00Z`, "UTC");
const nameOf = (s: EnduranceSession, sport: Sport) => enduranceName(s, sport).toLowerCase(); // Inside a sentence.
const weekStart = (p: Plan, w: number) => shiftCalendarDay(p.start, w * 7);
const weekOf = (p: Plan, today: string) => WEEKS.findLast((w) => today >= weekStart(p, w)) ?? 0;
const effortOf = ({ kind, easier }: EnduranceSession, { sport, paceSecondsPerKm: pace }: Plan) =>
  easier || kind === "easy" ? "Easy effort, no pace goal" : kind === "long" ? `The longest ${sport} of the week, no pace goal`
    : sport === "run" && pace !== null ? `Your reference pace, ${clockText(pace)} per km` : "Steady effort you can hold";
function readPace({ minutes, seconds }: Work) {
  const [m, s] = [minutes, seconds].map((t) => parseFigure(t, { min: 0, max: 59, step: 1 }));
  if (!m.valid || !s.valid) return { pace: null, wrong: "Enter whole numbers from 0 to 59." };
  if (m.value === null) return s.value === null ? { pace: null, wrong: null } : { pace: null, wrong: "Enter the minutes too." };
  const pace = m.value * 60 + (s.value ?? 0);
  return pace === 0 ? { pace: null, wrong: "Enter a pace above 0:00, or leave both empty." } : { pace, wrong: null };
}
/** Device-local 4-week endurance plan (one per sport); drafts save only on "Save to this device". */
export default function EndurancePlan({ store, tz }: { store: TrainingStore; tz: string }) {
  return <AccountGate h={store.h}><Planner store={store} tz={tz} /></AccountGate>;
}
function Planner({ store, tz }: { store: TrainingStore; tz: string }) {
  const { h } = store;
  const [open, setOpen] = useState(false);
  const today = useToday();
  const [sport, setSport] = useState<Sport>("run");
  const [plans, setPlans] = useState<Record<Sport, Plan | null>>({ run: null, ride: null });
  const [works, setWorks] = useState<Record<Sport, Work>>({ run: FRESH, ride: FRESH });
  const [said, setSaid] = useState(NOTHING);
  const [problem, setProblem] = useState<Problem>(null);
  const [starting, setStarting] = useState(false);
  const [saved, work] = [plans[sport], works[sport]];
  const { draft } = work;
  // The coach can move a run while this stands open below it.
  useEffect(() => (open ? subscribeSchedule(() => setPlans({ run: readEndurancePlan(h, "run"), ride: readEndurancePlan(h, "ride") })) : undefined), [open, h]);
  const step = draft !== null ? "draft" : saved === null || work.choosing ? "choose" : "saved";
  const { heading, markMoved } = useStepFocus(step);
  const tell = (text: string, quiet = false) => { setSaid({ text, quiet }); setProblem(null); };
  const change = (next: Partial<Work>) => setWorks({ ...works, [sport]: { ...work, ...next } });
  const go = (next: Partial<Work>, text = "") => { markMoved(); change(next); tell(text); };
  const toggle = (next: boolean) => {
    setOpen(next); if (!next) return;
    setPlans({ run: readEndurancePlan(h, "run"), ride: readEndurancePlan(h, "ride") }); tell("", true);
  };
  const preview = () => {
    const { pace, wrong } = sport === "run" ? readPace(work) : { pace: null, wrong: null };
    if (wrong !== null) { setProblem({ at: "pace", text: wrong }); return; }
    go({ draft: makeEndurancePlan(work.start ?? today, sport, pace), week: null });
  };
  const move = (plan: Plan, s: EnduranceSession, date: string) => {
    if (date === s.date) { setProblem(null); return; }
    const name = nameOf(s, sport);
    const taken = plan.sessions.find((o) => o.id !== s.id && o.date === date);
    const next = taken ? null : moveLongRun(plan, s.id, date);
    if (next !== null) { change({ draft: next }); tell(`${enduranceName(s, sport)} moved to ${dayOf(date)}.`, true); return; }
    setProblem({ at: "move", text: taken ? `${dayOf(date)} already has your ${nameOf(taken, sport)}. Choose another day.`
      : `Your ${name} can't move to ${dayOf(date)}. Choose another day in its week.` });
  };
  const save = (plan: Plan) => {
    let kept = false; try { kept = saveEndurancePlan(h, plan); } catch { /* account gone */ }
    if (!kept) {
      setSaid(NOTHING); setProblem({ at: "save", text: saved === null ? "Your preview is still here. Try saving again."
        : "Your changes are still here, and the saved plan is unchanged. Try saving again." }); return;
    }
    setPlans({ ...plans, [sport]: plan }); go({ draft: null, choosing: false }, "Saved to this device.");
  };
  const decline = () => go({ draft: null, choosing: false }, saved ? "Your saved plan is unchanged." : "Nothing was saved.");
  const start = async (s: EnduranceSession) => {
    setStarting(true); tell("", true); const refusal = await store.start(sport, tz, enduranceName(s, sport));
    setProblem(refusal && { at: "start", text: refusal.message }); setStarting(false);
  };
  const other = SPORTS.find(([v]) => v !== sport)!;
  const waiting = works[other[0]].draft;
  const word = sport === "run" ? "running" : "cycling";
  return (
    <Disclosure title="Endurance plan" heading={2} open={open} onOpenChange={toggle}><Stack>
      <ChipGroup label="Sport">{SPORTS.map(([v, label]) => <Chip key={v} selected={sport === v} disabled={starting}
        onClick={() => { if (v !== sport) { setSport(v); tell("", true); } }}>{label}</Chip>)}</ChipGroup>
      {waiting && JSON.stringify(waiting) !== JSON.stringify(plans[other[0]]) && (
        <Aside>{`Your ${other[1].toLowerCase()} plan isn't saved yet. Switch back to save or decline it.`}</Aside>)}
      <h3 ref={heading} tabIndex={-1} className={H3_CLS}>
        {draft ? `Preview: 4 weeks of ${word}` : step === "saved" ? `4 weeks of ${word}` : `Plan 4 weeks of ${word}`}</h3>
      <StatusLine text={said.text} quiet={said.quiet} />
      {step === "choose" && <>
        <div className="flex flex-col gap-1"><span aria-hidden="true" className="text-caption text-muted">Start date</span>
          <DateField label="Start date" className="min-h-11 w-full px-3" value={work.start ?? today}
            today={today} onChange={(next) => change({ start: next })} /></div>
        {sport === "run" && <PaceFields work={work} problem={problem?.at === "pace" ? problem.text : null}
          onChange={(next) => { change(next); setProblem(null); }} />}
        <Aside>{`Three ${sport}s a week: one easy, one steady and one long.`}</Aside>
        <BtnRow><Button variant="secondary" onClick={preview}>Preview plan</Button>
          {saved && <Button variant="tertiary" onClick={decline}>Keep saved plan</Button>}</BtnRow>
      </>}
      {draft && <>
        <Week plan={draft} week={work.week ?? weekOf(draft, today)} onWeek={(week) => { change({ week }); setProblem(null); }}>
          {(s) => <>
            {s.kind !== "easy" && <div role="group" aria-label={`Effort for ${dayOf(s.date)}`} className="pill-in flex gap-1 p-1">
              {[false, true].map((easier) => <Chip key={String(easier)} selected={s.easier === easier} onClick={() => {
                if (s.easier === easier) return;
                change({ draft: toggleEasier(draft, s.id) });
                tell(`${enduranceName({ ...s, easier }, sport)} on ${dayOf(s.date)}.`, true);
              }}>{easier ? "Easier" : "As planned"}</Chip>)}</div>}
            {s.kind === "long" && <Disclosure variant="row" size="sm" title={`Move long ${sport}`}><Stack gap={2}>
              <DayChoice plan={draft} session={s} onMove={(date) => move(draft, s, date)} />
              {problem?.at === "move" && <AlertLine text={problem.text} />}
            </Stack></Disclosure>}
          </>}</Week>
        <PaceNote plan={draft} />
        <Aside>{saved ? `Saving replaces the ${word} plan on this device. Your recorded activities stay the same.`
          : "Nothing is saved yet."}</Aside>
        {problem?.at === "save" && <Notice tone="error" title="This plan couldn't be saved on this device">{problem.text}</Notice>}
        <BtnRow><Button variant="secondary" onClick={() => save(draft)}>Save to this device</Button>
          <Button variant="tertiary" onClick={decline}>{saved ? "Decline changes" : "Decline plan"}</Button></BtnRow>
      </>}
      {step === "saved" && saved && <>
        <Week plan={saved} week={work.week ?? weekOf(saved, today)} onWeek={(week) => change({ week })}
          action={(s) => <Button variant="secondary" disabled={starting} onClick={() => { void start(s); }}
            aria-label={`Start ${sport}: ${nameOf(s, sport)}, ${dayOf(s.date)}`}>{`Start ${sport}`}</Button>} />
        {problem?.at === "start" && <Notice tone="error" title={problem.text} />}
        <PaceNote plan={saved} />
        <BtnRow>
          <Button variant="tertiary" disabled={starting} onClick={() => go({ draft: saved })}>Change plan</Button>
          <Button variant="ghost" disabled={starting} onClick={() => go({
            choosing: true, start: saved.start < today ? null : saved.start,
            minutes: saved.paceSecondsPerKm === null ? "" : String(Math.floor(saved.paceSecondsPerKm / 60)),
            seconds: saved.paceSecondsPerKm === null ? "" : String(saved.paceSecondsPerKm % 60).padStart(2, "0"),
          })}>New plan</Button></BtnRow>
      </>}
    </Stack></Disclosure>);
}
function Week({ plan, week, onWeek, action, children }: {
  plan: Plan; week: number; onWeek: (w: number) => void;
  action?: (s: EnduranceSession) => ReactNode; children?: (s: EnduranceSession) => ReactNode;
}) {
  const [from, next] = [weekStart(plan, week), weekStart(plan, week + 1)];
  return <Stack gap={2}>
    <ChipGroup label="Week">{WEEKS.map((w) => <Chip key={w} aria-label={`Week ${w + 1}`}
      selected={w === week} onClick={() => onWeek(w)}>{w + 1}</Chip>)}</ChipGroup>
    <h4 className="m-0 text-caption font-semibold text-charcoal">{`${dayOf(from)} to ${dayOf(shiftCalendarDay(next, -1))}`}</h4>
    <ul className={LIST_CLS}>{plan.sessions.filter(({ date }) => date >= from && date < next).map((s) => (
      <li key={s.id} className="flex flex-col gap-2 py-2">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-caption text-muted">{dayOf(s.date)}</span>
            <span className="break-words text-body font-semibold text-charcoal">{enduranceName(s, plan.sport)}</span>
            <span className="break-words text-caption text-muted">{effortOf(s, plan)}</span>
          </div>{action?.(s)}
        </div>{children?.(s)}
      </li>))}</ul>
  </Stack>;
}
function DayChoice({ plan, session, onMove }: { plan: Plan; session: EnduranceSession; onMove: (date: string) => void }) {
  const from = weekStart(plan, weekOf(plan, session.date));
  return <div role="group" aria-label={`Day of the long ${plan.sport}`} className="grid grid-cols-4 gap-1">{DAYS.map((day) => {
    const date = shiftCalendarDay(from, day);
    const taken = plan.sessions.find((o) => o.id !== session.id && o.date === date);
    return <Chip key={date} selected={date === session.date} className={date === session.date ? "" : "chip-idle"}
      onClick={() => onMove(date)} aria-label={taken ? `${dayOf(date)}, has your ${nameOf(taken, plan.sport)}` : dayOf(date)}>
      <span className="block">{dayOf(date).split(",")[0]}</span>
      <span className={`block tabular-nums ${taken ? "line-through" : ""}`.trim()}>{Number(date.slice(8))}</span>
    </Chip>;
  })}</div>;
}
function PaceFields({ work, problem, onChange }: { work: Work; problem: string | null; onChange: (n: Partial<Work>) => void }) {
  const id = useId();
  const part = (k: "minutes" | "seconds", label: string) => <Field id={`${id}-${k}`} label={label} className="flex-1"
    inputMode="numeric" autoComplete="off" value={work[k]} onChange={(e) => onChange({ [k]: e.target.value })}
    aria-invalid={problem ? "true" : undefined} aria-describedby={problem ? `${id}-wrong` : undefined} />;
  return <div role="group" aria-labelledby={`${id}-pace`} className="flex flex-col gap-1">
    <span id={`${id}-pace`} className="text-caption text-charcoal">Your reference pace per km (optional)</span>
    <div className="flex items-start gap-2">{part("minutes", "Pace minutes")}{part("seconds", "Pace seconds")}</div>
    {problem && <p id={`${id}-wrong`} role="alert" className="m-0 text-caption text-alert">{problem}</p>}
    <Aside>Enter a pace you know. It is used for steady runs only.</Aside>
  </div>;
}
const PaceNote = ({ plan: { sport, paceSecondsPerKm: p } }: { plan: Plan }) => sport === "ride" ? <RideHint />
  : <Aside>{p === null ? "No reference pace entered. Steady runs go by effort."
    : `Reference pace ${clockText(p)} per km, entered by you. A single activity never changes it.`}</Aside>;
