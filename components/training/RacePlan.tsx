"use client";
import { useEffect, useId, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { loadConstraints } from "@/lib/constraints-client";
import type { AccountHandle } from "@/lib/device/account";
import { fetchProfileInstances } from "@/lib/profile/instances-client";
import { AdultOnlyError, paceAllowed, targetEligibility } from "@/lib/profile/rate-eligibility";
import { loadStore } from "@/lib/store";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { programOver, RACE_IDS, type RaceId } from "@/lib/training/active-program";
import { dayText, parseFigure, toMetres } from "@/lib/training/figures";
import { setProgramDayCount, WEEKDAY_SHORT, type ProgramDoc } from "@/lib/training/program-builder";
import { planRace, raceProgram, raceSteps, RACES, ranLately, type NoRace } from "@/lib/training/race-plan";
import type { ScheduleCount } from "@/lib/training/schedule";
import type { Trained } from "@/lib/training/trained";
import { AlertLine, Aside, BtnRow, H3_CLS, LIST_CLS, OptionPills, preferredDistance, RowText, SheetDialog, Stack, useFocusOnStep, useProgramCommit, type ProgramUndo } from "./ui";
import { fittedProgram } from "./week/PickProgram";

type Form = { race: RaceId; date: string; weekly: string; longest: string; runs: ScheduleCount; lifts: 0 | 1 | 2 };
/** Why this account gets no plan that builds up: what holds the pace of its food plan holds this too. Null: that could not be read, and then there is no plan either. */
async function readHold(h: AccountHandle, today: string): Promise<{ hold: string | null } | null> {
  try {
    const [constraints, { instances }] = await Promise.all([loadConstraints({ account: h }), fetchProfileInstances(h)]);
    if (!constraints) return null;
    const found = targetEligibility({ conditions: constraints.profile.conditions, profiles: instances, birthYear: loadStore().settings.birthYear, onDate: today });
    return { hold: found.minor ? new AdultOnlyError().message : paceAllowed(found) ? null
      : "Because of a health answer in your profile, this app does not build up your running. Ask your doctor how much suits you. You can still log every run." };
  } catch { return null; }
}
const RUNS = ([2, 3, 4] as const).map((n) => ({ value: n as ScheduleCount, label: `${n} runs` }));
const LIFTS = ([0, 1, 2] as const).map((n) => ({ value: n, label: ["None", "1 day", "2 days"][n] }));
const dayOf = (date: string) => dayText(`${date}T12:00:00Z`, "UTC");

/** Asks for the race and for what the person runs now, and shows every week before anything is saved. */
export default function RacePlan({ h, today, held, trained, sessionsLast28Days, onAdded, onClose }: {
  h: AccountHandle; today: string; /** The one on Train now, also when its weeks are behind. */ held: ProgramDoc | null; trained: readonly Trained[]; sessionsLast28Days: number | null;
  onAdded: (doc: ProgramDoc, undo: ProgramUndo) => void; onClose: () => void;
}) {
  const id = useId(), [unit] = useState(() => preferredDistance(h)), [lately] = useState(() => ranLately(trained, today));
  const typed = (metres: number | undefined) => (metres ? String(Math.floor((metres / toMetres(1, unit)) * 2) / 2) : "");
  const [form, setForm] = useState<Form>(() => {
    const race = held?.race, count = (kind: "run" | "lift") => held?.days.filter((d) => d.kind === kind).length;
    return { race: race?.id ?? "10k", date: race && race.date > today ? race.date : "", weekly: typed(lately?.weekly), longest: typed(lately?.longest),
      runs: race ? count("run") as ScheduleCount : 3, lifts: race ? count("lift") as Form["lifts"] : 1 };
  });
  const [checked, setChecked] = useState<{ hold: string | null } | null>(), [doc, setDoc] = useState<ProgramDoc | null>(null);
  const [wrong, setWrong] = useState<string | null>(null), [none, setNone] = useState<NoRace | null>(null);
  const { committing, error, commit } = useProgramCommit(h);
  const check = () => { setChecked(undefined); void readHold(h, today).then(setChecked); };
  useEffect(() => { let live = true; void readHold(h, today).then((found) => { if (live) setChecked(found); }); return () => { live = false; }; }, [h, today]);
  useFocusOnStep(doc !== null, () => document.getElementById(`${id}-step`));
  const change = (next: Partial<Form>) => { setForm({ ...form, ...next }); setWrong(null); setNone(null); };
  const see = (next: Partial<Form> = {}) => {
    const now = { ...form, ...next }, [weekly, longest] = [now.weekly, now.longest].map((t) => parseFigure(t, { min: 0, max: 500 }).value);
    setForm(now); setNone(null); setWrong(null);
    if (!now.date || now.date <= today) { setWrong("Choose the day of the race."); return; }
    if (weekly === null || longest === null) { setWrong(`Enter both distances in ${unit}, like 20.`); return; }
    const ask = { ...now, unit, weekly: toMetres(weekly, unit), longest: toMetres(longest, unit) }, plan = planRace(ask, today);
    if ("reason" in plan) setNone(plan); else setDoc(raceProgram(ask, plan, setProgramDayCount(fittedProgram(h, "hybrid-run-lift", today, sessionsLast28Days, held), 4)));
  };
  const figure = (key: "weekly" | "longest", label: string) => <Field id={`${id}-${key}`} label={`${label}, in ${unit}`} inputMode="decimal" autoComplete="off" value={form[key]}
    hint={lately ? "From the runs of your last 4 weeks. Change it if it is off." : undefined} onChange={(e) => change({ [key]: e.target.value })} />;
  return <SheetDialog title="Train for a race" titleId={`${id}-title`} onClose={onClose}>
    {checked === null ? <Notice tone="error" title="Your health answers could not be read" action={{ label: "Try again", onClick: check }}>They are checked before a plan is made. Check your connection.</Notice>
      : checked?.hold ? <Notice tone="info" title="No race plan for now">{checked.hold}</Notice> : doc ? <Stack gap={4}>
        <div><h3 id={`${id}-step`} tabIndex={-1} className={H3_CLS}>{`${doc.name}, ${dayOf(doc.race!.date)}`}</h3>
          <Aside>{`${doc.weeks} weeks from ${dayOf(doc.schedule.start)}. ${doc.days.map((d) => `${WEEKDAY_SHORT[d.weekday]} ${d.name}`).join(", ")}.`}</Aside></div>
        <ol className={LIST_CLS} aria-label="Week by week">{raceSteps(doc, unit).map(({ week, title, detail }) =>
          <li key={week} className="flex items-baseline justify-between gap-3 py-2"><RowText title={title} meta={detail} /><span className="shrink-0 text-tiny text-muted">{`Week ${week}`}</span></li>)}</ol>
        <Aside>Run by feel: no run here asks for a pace. This is general advice, not medical advice. If you have a health condition or something hurts, ask a doctor first.</Aside>
        {held && !programOver(held, today) && <Aside>{`It takes the place of ${held.name}. You can undo that.`}</Aside>}
        {error && <Notice tone="error" title={error}>Tap the button again to finish. Nothing is added twice.</Notice>}
        <BtnRow><Button variant="primary" size="lg" status={committing ? "pending" : "idle"} onClick={() => { void commit(doc, (saved, undo) => { onAdded(saved, undo); onClose(); }); }}>Start this plan</Button>
          <Button variant="tertiary" size="lg" disabled={committing} onClick={() => setDoc(null)}>Change answers</Button></BtnRow>
      </Stack> : <Stack gap={4}>
        <h3 id={`${id}-step`} tabIndex={-1} className={H3_CLS}>Your race and your running now</h3>
        <OptionPills label="Race" options={RACE_IDS.map((value) => ({ value, label: RACES[value].label }))} value={form.race} onChange={(race) => change({ race })} />
        <Field id={`${id}-date`} label="Race day" type="date" min={shiftCalendarDay(today, 1)} value={form.date} onChange={(e) => change({ date: e.target.value })} />
        {figure("weekly", "What you run in a week now")}{figure("longest", "Your longest run lately")}
        <Stack gap={1}><span className="text-caption text-muted">Runs a week</span><OptionPills label="Runs a week" options={RUNS} value={form.runs} onChange={(runs) => change({ runs })} /></Stack>
        <Stack gap={1}><span className="text-caption text-muted">Strength days a week</span><OptionPills label="Strength days a week" options={LIFTS} value={form.lifts} onChange={(lifts) => change({ lifts })} /></Stack>
        {wrong && <AlertLine text={wrong} />}
        {none && <Notice tone="attention" title="There is no safe plan for that">{none.reason}</Notice>}
        {(none?.from || none?.instead) && <BtnRow>{none.from && <Button onClick={() => see({ date: none.from! })}>{`Race on ${dayOf(none.from)}`}</Button>}
          {none.instead && <Button onClick={() => see({ race: none.instead! })}>{`Train for a ${RACES[none.instead].name.toLowerCase()}`}</Button>}</BtnRow>}
        <Button variant="primary" size="lg" block disabled={checked === undefined} onClick={() => see()}>See my plan</Button>
      </Stack>}
  </SheetDialog>;
}
