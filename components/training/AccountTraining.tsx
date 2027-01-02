"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import "@/app/jados-train.css";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { type AccountHandle } from "@/lib/device/account";
import { localDateOf } from "@/lib/health/daily";
import { localIsoDate, todayIso } from "@/lib/settings/date";
import { keepPlanDate, readPlanDate } from "@/lib/training/device-prefs";
import { timeText, titleText } from "@/lib/training/figures";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import type { ProgramTemplate } from "@/lib/training/program-library";
import type { SessionKind } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import type { Equipment } from "@/lib/training/strength-program";
import { adjustedPlans } from "@/lib/training/routine-day";
import { countsFor, countsToday, type DayCard } from "@/lib/training/week-calendar";
import { useOnline } from "@/lib/use-online";
import CoachCorner, { CoachSheets } from "./coach/CoachCorner";
import NextMealRow from "./NextMeal";
import FromPost from "./FromPost";
import { focusAfter } from "./place";
import CardioLog from "./CardioLog";
import ProgramSheet from "./ProgramSheet";
import RunForm, { firstToLog } from "./RunForm";
import SessionMessages from "./SessionMessages";
import SessionView from "./SessionView";
import { isLive, type DistanceKind, type Refusal, type TrainingClient, type TrainingStore, type TrainingView } from "./store";
import FinishMoment from "./studio/FinishMoment";
import { AlertLine, preferredDistance, type ProgramUndo } from "./ui";
import { useCalendar } from "./useCalendar";
import { useRoutineCue } from "./useRoutineCue";
import { useToday } from "./useToday";
import { useTrainingStore } from "./useTrainingStore";
import { useWorkoutLog } from "./useWorkoutLog";
import MoreTraining from "./week/MoreTraining";
import PickProgram, { fittedProgram } from "./week/PickProgram";
import RaceHold from "./week/RaceHold";
import { StopPlans } from "./week/StopPlan";
import TrainWeek, { hasWeek, isRunning } from "./week/TrainWeek";
import type { DayAction } from "./week/WeekView";
import ProgramBuilder from "./ProgramBuilderLoader";
import Signals from "@/components/health-week/Signals";
import YourDay from "./YourDay";

const RacePlan = dynamic(() => import("./RacePlan"), { ssr: false });
/** A longer name does not fit on a button, and it stands right above it. */
const LONG_NAME = 24;
const shownSession = (sessions: LocalTrainingSession[], chosen: string | null) => {
  const open = sessions.filter((s) => s.session.status !== "discarded");
  const live = open.filter((s) => isLive(s.session));
  return open.find((s) => s.session.id === chosen) ?? live.find((s) => s.blocked === "active_session") ?? live[0] ?? null;
};
/** Null while the account has not answered: then "none" would be a guess. */
function countLast28Days(view: TrainingView): number | null {
  const cutoff = Date.now() - 28 * 86_400_000; const seen = new Set<string>();
  for (const s of view.sessions ?? []) if (s.session.status === "finished" && Date.parse(s.session.startedAt) >= cutoff) seen.add(s.session.id);
  for (const r of view.recent) if (Date.parse(r.startedAt) >= cutoff) seen.add(r.id);
  return seen.size || (view.reached ? 0 : null);
}
/** Everything of one account's training: notices, a live session, the week with its program, and one row for the rest. */
export default function AccountTraining({ h, client, tabId }: { h: AccountHandle; client: TrainingClient; tabId?: string }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [arrived, setArrived] = useState<string | null>(null); // Finished here, just now.
  const { store, view } = useTrainingStore(h, client, { openSessionId: chosen, tabId });
  const [logging, setLogging] = useState<{ kind: DistanceKind; title: string | null; day?: string } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [startRefusal, setStartRefusal] = useState<{ why: Refusal; inMore: boolean } | null>(null);
  const [sheet, setSheet] = useState<{ template: ProgramTemplate; start: ProgramDoc; onClosed?: () => void } | null>(null);
  const [added, setAdded] = useState<{ doc: ProgramDoc; undo: ProgramUndo; undone?: Awaited<ReturnType<ProgramUndo>> } | null>(null); // With one tap: said on the page, with the way back.
  const [picked, setPicked] = useState<string | null>(null); // The day on the calendar. Null is today, also after midnight.
  const [builderOpen, setBuilderOpen] = useState(false), [raceOpen, setRaceOpen] = useState(false);
  const today = useToday();
  if (picked === today) setPicked(null); // The day that was chosen has come, and goes with midnight like any today.
  const workoutLog = useWorkoutLog(h, today), plans = useCalendar(h, { ...view, ...workoutLog }, today), distanceUnit = preferredDistance(h);
  const { cue, notice, checking, read, limit } = useRoutineCue(h, plans.program, today, view);
  const calendar = useMemo(() => ({ ...adjustedPlans(plans, read), distanceUnit }), [plans, read, distanceUnit]);
  const { program: activeProgram } = calendar;
  const [cardioForm, setCardioForm] = useState("");
  const [savedCardio, setSavedCardio] = useState("");
  const confirmation = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (savedCardio) confirmation.current?.focus(); }, [savedCardio]);
  const cardio = !checking && cue?.mode !== "rest" && cue?.cardio?.minutes && cue.date === today
    ? { title: cue.title ?? "Cardio", minutes: cue.cardio.minutes } : null;
  const cardioId = cardio ? JSON.stringify([today, cardio.title]) : "";
  const cardioKey = cardio ? JSON.stringify([cardioId, cardio.minutes]) : "";
  const logged = cardio && (savedCardio === cardioId || workoutLog.workouts?.some(w =>
    w.modality === "endurance" && w.title === cardio.title && localDateOf(w.start, w.tz) === today));
  const sessions = view.sessions ?? [];
  const shown = shownSession(sessions, chosen !== null && !view.ended.includes(chosen) ? chosen : null);
  const liveId = shown && isLive(shown.session) ? shown.session.id : null;
  // The date of the program that the lift on screen counts for. Once the account has told of every session it stays that one, also after a reload.
  const planDate = shown && liveId ? countsFor(calendar, { kind: shown.session.kind, name: shown.session.details.title, date: localDateOf(shown.session.startedAt, shown.session.tz) })[0] ?? null : null;
  useEffect(() => { if (!checking && liveId && planDate && view.reached && readPlanDate(h, liveId) === null) keepPlanDate(h, liveId, planDate); }, [h, liveId, planDate, view.reached, checking]);
  const ended = useRef<HTMLDivElement>(null);
  const lastLive = useRef<string | null>(null);
  useEffect(() => {
    if (liveId !== null) { lastLive.current = liveId; return; }
    if (lastLive.current && view.ended.includes(lastLive.current)) {
      lastLive.current = null;
      if (!document.activeElement || document.activeElement === document.body) ended.current?.focus();
    }
  }, [liveId, view.ended]);
  // A start, a log, a discard or a close swaps the week and what takes its place, and the pressed button goes with the one that left. Last of
  // these, so what already took the focus keeps it.
  const session = useRef<HTMLDivElement>(null), main = useRef<HTMLButtonElement>(null), startLift = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null), lastShown = useRef<string | null | undefined>(undefined);
  const pickHeading = useRef<HTMLHeadingElement>(null);
  const shownId = shown?.session.id ?? logging?.kind ?? null, loaded = view.sessions !== null;
  useEffect(() => {
    const before = lastShown.current; if (!loaded || before === shownId) return;
    lastShown.current = shownId; if (before === undefined || logging && shownId === logging.kind) return;
    const from = opener.current; if (shownId === null) opener.current = null;
    // "More" is hidden and not removed: what was pressed there holds the focus until the browser takes it away.
    const at = document.activeElement?.closest("[hidden]") ? document.activeElement : document.body;
    focusAfter(at, shownId !== null ? session.current : from instanceof HTMLElement && from.isConnected ? from : main.current ?? startLift.current);
  }, [loaded, shownId, logging]);
  // The button that started a program, or took it back, went with what it changed.
  useEffect(() => { if (added) focusAfter(document.body, added.undone ? pickHeading.current ?? main.current : main.current ?? startLift.current); }, [added]);
  const remember = (from: Element | null = document.activeElement) => { opener.current = from === document.body ? null : from; }; // A phone does not focus what is tapped, so a button names itself.
  /** What was finished here just now ends at today's card; anything else goes back to the day where it was opened. */
  const close = () => { if (shown && arrived === shown.session.id) { opener.current = null; setPicked(null); } setChosen(null); setArrived(null); };
  const open = async (id: string) => {
    const from = document.activeElement, failed = await store.open(id);
    setRefusal(failed ? "That session can't be opened without a connection. Try again when you are online." : null);
    if (!failed) { opener.current = from === document.body ? null : from; setChosen(id); setArrived(null); setStartRefusal(null); store.dismissEnded(id); setLogging(null); }
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const begin = async (going: Promise<Refusal>, inMore = false) => { setAdded(null); setStartRefusal(null); const why = await going; setStartRefusal(why && { why, inMore }); };
  const start = (kind: SessionKind, title: string | null, from?: Element) => { remember(from); return begin(store.start(kind, tz, title), from !== undefined); };
  const log = (kind: DistanceKind, title: string | null, { day, from }: { day?: string; from?: Element } = {}) => { remember(from); setAdded(null); setStartRefusal(null); setLogging({ kind, title, day }); };
  const startDay = async (d: ProgramDayDoc, eq: Equipment, date = today) => {
    if (d.kind === "run") { await start("run", d.name); return; }
    const projected = read?.changes.get(date);
    const travel = projected?.kind==="lift" && projected.name===d.name && projected.exercises.length>0 &&
      projected.exercises.every((e,i)=>e.bodyweightOnly && e.name===d.exercises[i]) && projected.exercises.length===d.exercises.length;
    remember(); await begin(store.startRoutine(tz, d.name, d.exercises, eq === "bodyweight" || travel, date));
  };
  const lately = countLast28Days(view);
  /** The button of a day. A run or a ride that is over can be logged there as well: for a day behind on that day, else for today. */
  const action = (day: DayCard): DayAction | null => {
    if (day.state === "done" && day.sessionId !== null) return { label: "See what you did", main: false, onPress: () => { void open(day.sessionId!); } };
    if ((cue?.mode === "rest" || checking) && (day.date >= today || day.kind === "lift")) return null;
    if (day.date === today && cue?.cardio && day.kind === null) {
      if (!cardioKey || logged || day.state === "done") return null;
      return { label: "Log cardio", main: true, onPress: () => setCardioForm(cardioKey) };
    }
    if (day.state === "rest") return day.date === today ? { label: day.title === "Rest" ? "Lift anyway" : "Start a lift", main: false, onPress: () => { void start("lift", null); } } : null;
    const slot = calendar.slots.find((x) => x.date === day.date && x.day.name === day.title);
    // Known from the workout log only. Its sets can still be written down on the day.
    if (day.state === "done") return slot && day.kind === "lift" && day.date === today ? { label: "Lift anyway", main: false, onPress: () => { void startDay(slot.day, activeProgram!.equipment, slot.date); } } : null;
    const isMain = day.state === "now", kind = day.kind ?? "lift", past = day.date < today, counts = isMain || countsToday(calendar, day);
    const onLog = kind !== "lift" && (past ? day.date >= firstToLog(today) : counts) ? () => log(kind, day.title, { day: past ? day.date : undefined }) : undefined;
    if (!counts) return onLog ? { main: false, label: `Log this ${kind}`, onPress: onLog } : null;
    return { main: isMain, label: !isMain ? "Do it today" : kind !== "lift" ? `Start ${kind}` : day.title.length <= LONG_NAME ? `Start ${day.title}` : "Start this workout", onLog,
      onPress: () => { if (slot) void startDay(slot.day, activeProgram!.equipment, slot.date); else void start(kind, day.title); } };
  };
  const running = isRunning(calendar), week = hasWeek(calendar), stopped = () => setAdded(null); // "Is your program now" is over.
  const held = useRef<Element | null>(null); // The last thing here that had the keyboard.
  // A closed sheet, or a week that is finished, can take that away: the keyboard then goes to the page's next button.
  useEffect(() => { if (!sheet && !builderOpen && !raceOpen && held.current?.isConnected === false) focusAfter(document.body, main.current ?? pickHeading.current); }, [running, sheet, builderOpen, raceOpen]);
  const coach = <CoachCorner h={h} store={store} tz={tz} />;
  const food = <YourDay h={h} view={view} c={calendar} />;
  const problem = (inMore: boolean) => startRefusal?.inMore === inMore && startRefusal.why ? <AlertLine text={startRefusal.why.message} /> : null;
  // In the place of the week while nothing is planned, and under a week that is planned by hand.
  const picker = !running && <section aria-label="Pick a program" className="flex flex-col gap-4">
    <h2 ref={pickHeading} tabIndex={-1} className="m-0 text-title font-semibold text-charcoal outline-none">{activeProgram ? `${activeProgram.name} is finished. What next?` : "Pick a program"}</h2>
    <PickProgram h={h} today={today} main={!week} mainRef={week ? undefined : main} over={activeProgram} sessionsLast28Days={lately} onAdded={(doc, undo) => { setAdded({ doc, undo }); setPicked(null); }}
      onChange={(template, doc) => setSheet({ template, start: doc })} />
    <Button className="self-start" onClick={() => setRaceOpen(true)}>Train for a race</Button></section>;
  if (view.unavailable) return <Notice tone="error" title="This phone's storage can't be read"
    action={{ label: "Try again", onClick: () => { void store.reload().then(() => store.sync(true)); } }}>
    Training sessions are kept there first, so none can be started until it works. Private browsing can cause this.</Notice>;
  if (!view.sessions) return null;
  return (
    <section aria-label="Training sessions" className="flex flex-col gap-4" onFocus={(e) => { held.current = e.target; }}>
      {notice && !logging && (!shown || liveId) && <div className="text-caption text-graphite">
        <span role="status">{notice}</span>{" "}
        <Link className="text-link underline" href="/routine#training">Review routine</Link>
      </div>}
      {cardio && !shown && !logging && (logged
        ? <p role="status" tabIndex={-1} ref={confirmation} className="m-0 text-caption text-graphite">{cardio.title} logged today.</p>
        : <>
          {!week && <Button variant="primary" onClick={() => setCardioForm(cardioKey)}>Log cardio</Button>}
          {cardioForm === cardioKey && <CardioLog h={h} today={today} {...cardio} tz={tz} onCancel={() => setCardioForm("")}
            onSaved={() => { setSavedCardio(cardioId); setCardioForm(""); }} />}
        </>)}
      {!week && !shown && !logging && !!cue?.targets.length && cue.title &&
        <Button variant="primary" onClick={() => { remember(); void begin(store.startRoutine(tz, cue.title!, cue.targets.map(t=>t.goal.name),false,today)); }}>
          Start {cue.title}
        </Button>}
      {read && !logging && (!shown || liveId) &&
        <Disclosure title="Today’s recovery readings" variant="row" keepMounted={false}>
          <Signals days={read.readings} today={today} guidance={notice ?? read.summary} />
        </Disclosure>}
      <SessionMessages store={store} sessions={sessions} unreadable={view.unreadable} shownId={shown?.session.id ?? null} />
      {refusal && <Notice tone="error" title={refusal} onDismiss={() => setRefusal(null)} />}
      {view.ended.length > 0 && <div ref={ended} tabIndex={-1} className="flex flex-col gap-4 outline-none">{view.ended.map((id) => (
        <EndedElsewhere key={id} view={view} id={id} shown={shown?.session.id === id}
          onOpen={() => { void open(id); }} onDismiss={() => store.dismissEnded(id)} />))}</div>}
      {sessions.filter((s) => isLive(s.session) && s !== shown).map(({ session }) => <Notice key={session.id} tone="info"
        title={`${titleText({ kind: session.kind, title: session.details.title })} in progress, started ${timeText(session.startedAt, session.tz)}`}
        action={{ label: "Open it", onClick: () => setChosen(session.id) }}>
        This session is open as well. Open it to go on with it, finish it or discard it.</Notice>)}
      {shown && <FinishMoment key={`done:${shown.session.id}`} h={h} held={shown} sessions={sessions} recent={view.recent} c={calendar} arrived={arrived === shown.session.id} onClose={close} />}
      {shown?.session.status === "finished" && <NextMealRow h={h} held={shown} />}
      {shown && <div key={shown.session.id} ref={session} tabIndex={-1} role="group" className="flex flex-col gap-4 outline-none"
        aria-label={titleText({ kind: shown.session.kind, title: shown.session.details.title })}><SessionView limit={limit} planned={!!activeProgram && (planDate===today || activeProgram.days.some(d=>d.guide.mode==="lift" && d.guide.targets))} cue={cue} store={store} held={shown} planDate={planDate}
        onFinished={() => { setChosen(shown.session.id); setArrived(shown.session.id); }} onDiscarded={() => setChosen(null)}
        onClose={close} /></div>}
      {shown && <SendState store={store} held={shown} reached={view.reached} announce={arrived === shown.session.id} />}
      {!shown && logging && <RunForm {...logging} store={store} tz={tz}
        onLogged={(id, end, began) => { setLogging(null); if (localIsoDate(end) === todayIso()) { setChosen(id); setArrived(id); } else if (week) { opener.current = null; setPicked(localIsoDate(began)); } }} onCancel={() => setLogging(null)} />}
      <CoachSheets h={h} />
      <FromPost h={h} store={store} live={liveId !== null} free={!shown && !logging} onStart={() => { remember(); setAdded(null); setStartRefusal(null); }}
        fitted={(id) => fittedProgram(h, id, today, lately, activeProgram)} onProgram={setSheet} next={() => main.current ?? pickHeading.current ?? startLift.current} />
      {added && <Notice tone={!added.undone ? "success" : added.undone.undid === "part" ? "attention" : "info"} title={added.undone?.message ?? `${added.doc.name} is your program now`}
        onDismiss={() => setAdded(null)} action={added.undone && !added.undone.again ? undefined : { label: "Undo", onClick: () => { void added.undo().then((undone) => setAdded((now) => (now === added || (!now && undone.undid === "part") ? { ...added, undone } : now))); } }} />}
      {!shown && !logging && <>
        {running && activeProgram!.race && <RaceHold h={h} c={calendar} />}
        {week ? <TrainWeek cue={cue} h={h} c={calendar} selected={picked ?? today} onSelect={(date) => setPicked(date === today ? null : date)} action={action} mainRef={main} onChange={() => (activeProgram?.race ? setRaceOpen : setBuilderOpen)(true)}
          problem={problem(false)} coach={coach} food={food} /> : coach}
        <StopPlans h={h} c={calendar} program={running ? activeProgram!.name : null} onStopped={stopped} />{picker}{!week && food}
      </>}
      <div hidden={shown !== null || logging !== null}>
        <MoreTraining h={h} store={store} view={view} workouts={workoutLog.workouts} tz={tz} runningId={running ? activeProgram!.templateId : null} onRace={() => setRaceOpen(true)} startLift={startLift} problem={problem(true)} onStart={(kind, from) => { void start(kind, null, from); }}
          onLog={(kind, from) => log(kind, null, { from })} onProgram={(template) => setSheet({ template, start: fittedProgram(h, template.id, today, lately, activeProgram) })} onHelp={() => setBuilderOpen(true)}
          onOpenSession={(id) => { void open(id); }} /></div>
      {sheet && <ProgramSheet h={h} {...sheet} running={running && activeProgram!.templateId === sheet.template.id ? activeProgram!.name : null} onStopped={stopped} onClose={() => { sheet.onClosed?.(); setSheet(null); }} onCommitted={() => { setAdded(null); setPicked(null); }} onStartDay={read?.away || cue?.mode === "rest" || checking ? undefined : (d, e) => { void startDay(d, e); }} />}
      {raceOpen && <RacePlan h={h} today={today} held={activeProgram} trained={calendar.trained} sessionsLast28Days={lately} onAdded={(doc, undo) => { setAdded({ doc, undo }); setPicked(null); }} onClose={() => setRaceOpen(false)} />}
      {builderOpen && <ProgramBuilder variant="sheet" h={h} sessionsLast28Days={lately} onDone={() => { setAdded(null); setPicked(null); }} onClose={() => setBuilderOpen(false)}
        onStartDay={read?.away || cue?.mode==="rest" || checking ? undefined : (d, e) => { void startDay(d, e); }} />}</section>);
}
function EndedElsewhere({ view, id, shown, onOpen, onDismiss }: {
  view: TrainingView; id: string; shown: boolean; onOpen: () => void; onDismiss: () => void;
}) {
  const local = view.sessions?.find((s) => s.session.id === id);
  const finished = view.recent.some((r) => r.id === id) || local?.session.status === "finished";
  const meta = view.endedMeta[id];
  const where = meta?.source === "other_tab" ? "in another tab on this device" : "on your other device";
  const hasConflict = Boolean(meta?.hadConflict) || (local?.conflicts.length ?? 0) > 0;
  return <Notice tone="info" onDismiss={onDismiss}
    title={finished ? `Your session was finished ${where}` : `Your session was ended ${where}`}
    action={finished && !shown ? { label: "See what was recorded", onClick: onOpen } : undefined}>
    {hasConflict ? "Your unresolved edits from this phone are listed above so you can review or dismiss them." : undefined}</Notice>;
}
function SendState({ store, held, reached, announce }: { store: TrainingStore; held: LocalTrainingSession; reached: boolean | null; announce: boolean }) {
  const online = useOnline();
  if (held.sync === "conflict") return null;
  const saved = held.sync === "synced";
  // One line that stays in place, so a change of its words is read out. Only for the session just finished: a live lift saves after every set.
  return <div className="flex flex-wrap items-center gap-2">
    <p role={announce ? "status" : undefined} className="m-0 min-w-0 flex-1 basis-48 text-caption text-muted">{saved ? "Saved to your account." : online
      ? "Saved on this phone. Not sent to your account yet."
      : "You are offline. Saved on this phone, and sent when you are back online."}</p>
    {!saved && online && reached === false && <Button variant="ghost" onClick={() => { void store.sync(true); }}>Send now</Button>}
  </div>;
}
