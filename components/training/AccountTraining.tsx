"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from "react";
import "@/app/jados-train.css";
import { flushSync } from "react-dom";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import Segmented, { tabId } from "@/components/ui/Segmented";
import { activeProgramProgress, parseProgramDoc, programOver, storedActiveProgram, subscribeActiveProgram, workoutAfter, workoutOn } from "@/lib/training/active-program";
import { type AccountHandle } from "@/lib/device/account";
import { localIsoDate, todayIso } from "@/lib/settings/date";
import { useToday } from "./useToday";
import { finishedOn, todaysWorkout } from "@/lib/training/day-brief";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { timeText, titleText } from "@/lib/training/figures";
import { movementGuideFor } from "@/lib/training/movement-guide";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import { guideSummary, PROGRAM_LIBRARY, type ProgramTemplate } from "@/lib/training/program-library";
import { parseSchedule, plannedOn, storedSchedule, subscribeSchedule } from "@/lib/training/schedule";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import type { Equipment } from "@/lib/training/strength-program";
import { dayInWeek } from "@/lib/training/week-plan";
import { useOnline } from "@/lib/use-online";
import { focusAfter } from "./place";
import ActivityShares from "./ActivityShares";
import CoachCorner, { CoachingRow, CoachSheets } from "./coach/CoachCorner";
import EndurancePlan from "./EndurancePlan";
import NextMealRow from "./NextMeal";
import NutritionReview from "./NutritionReview";
import PrivateTracks from "./PrivateTracks";
import ProgramSheet from "./ProgramSheet";
import RecentSessions from "./RecentSessions";
import RideHint from "./RideHint";
import Routines from "./Routines";
import RunForm from "./RunForm";
import SessionMessages from "./SessionMessages";
import SessionView from "./SessionView";
import { isLive, type DistanceKind, type Refusal, type TrainingClient, type TrainingStore, type TrainingView } from "./store";
import StrengthProgram from "./StrengthProgram";
import TrainingInsights from "./TrainingInsights";
import { AlertLine, BtnRow, CuesList, equipLabel, LIST_CLS, MovementArt, preferredDistance, Stack } from "./ui";
import { useTrainingStore } from "./useTrainingStore";
import FinishMoment from "./studio/FinishMoment";
import YourDay from "./YourDay";

const ProgramBuilder = dynamic(() => import("./ProgramBuilder"), { ssr: false });
const LIBRARY_ID = "train-program-library";
type TrainTab = "programs" | "routines" | "endurance" | "history";
const TAB_OPTIONS: { value: TrainTab; label: string }[] = [
  { value: "programs", label: "Programs" }, { value: "routines", label: "Routines" },
  { value: "endurance", label: "Runs & rides" }, { value: "history", label: "History" },
];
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
/** Everything of one account's training: notices, live session, hero, breakdown, segmented panels, and recent list. */
export default function AccountTraining({ h, client, tabId }: { h: AccountHandle; client: TrainingClient; tabId?: string }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [arrived, setArrived] = useState<string | null>(null); // Finished here, just now.
  const { store, view } = useTrainingStore(h, client, { openSessionId: chosen, tabId });
  const [logging, setLogging] = useState<DistanceKind | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [startRefusal, setStartRefusal] = useState<Refusal>(null);
  const [activeTab, setActiveTab] = useState<TrainTab>("programs");
  const [builderOpen, setBuilderOpen] = useState(false);
  const scheduleRaw = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const programRaw = useSyncExternalStore(subscribeActiveProgram, storedActiveProgram, () => null);
  const activeProgram = useMemo(() => parseProgramDoc(programRaw), [programRaw]);
  const today = useToday();
  const planned = useMemo(() => plannedOn(parseSchedule(scheduleRaw), today), [scheduleRaw, today]);
  const progress = useMemo(() => (activeProgram ? activeProgramProgress(activeProgram, today) : null), [activeProgram, today]);
  const logRun = useRef<HTMLButtonElement>(null);
  const logRide = useRef<HTMLButtonElement>(null);
  const wasLogging = useRef<DistanceKind | null>(null);
  useEffect(() => {
    if (logging) { wasLogging.current = logging; return; }
    // The finish of a run just logged keeps the focus until it is closed; then the button it came from has it again.
    if (wasLogging.current === null || arrived !== null) return;
    (wasLogging.current === "ride" ? logRide : logRun).current?.focus(); wasLogging.current = null;
  }, [logging, arrived]);
  const sessions = view.sessions ?? [];
  const shown = shownSession(sessions, chosen !== null && !view.ended.includes(chosen) ? chosen : null);
  const liveId = shown && isLive(shown.session) ? shown.session.id : null;
  const ended = useRef<HTMLDivElement>(null);
  const lastLive = useRef<string | null>(null);
  useEffect(() => {
    if (liveId !== null) { lastLive.current = liveId; return; }
    if (lastLive.current && view.ended.includes(lastLive.current)) {
      lastLive.current = null;
      if (!document.activeElement || document.activeElement === document.body) ended.current?.focus();
    }
  }, [liveId, view.ended]);
  // A start, a discard or a close swaps this list and the session, and the pressed button goes with the one that left. Last of these, so
  // what already took the focus keeps it.
  const session = useRef<HTMLDivElement>(null), startLift = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null), lastShown = useRef<string | null | undefined>(undefined);
  const shownId = shown?.session.id ?? null, loaded = view.sessions !== null;
  useEffect(() => {
    const before = lastShown.current; if (!loaded || before === shownId) return;
    lastShown.current = shownId; if (before === undefined || logging) return;
    const from = opener.current; if (shownId === null) opener.current = null;
    // The tabs are hidden and not removed: what was pressed there holds the focus until the browser takes it away.
    const at = document.activeElement?.closest("[hidden]") ? document.activeElement : document.body;
    focusAfter(at, shownId !== null ? session.current : from instanceof HTMLElement && from.isConnected ? from : startLift.current);
  }, [loaded, shownId, logging]);
  const open = async (id: string) => {
    const from = document.activeElement, failed = await store.open(id);
    setRefusal(failed ? "That session can't be opened without a connection. Try again when you are online." : null);
    if (!failed) { opener.current = from === document.body ? null : from; setChosen(id); setArrived(null); store.dismissEnded(id); setLogging(null); }
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = async (kind: "lift" | "ride", title: string | null) => setStartRefusal(await store.start(kind, tz, title));
  const startDay = async (d: ProgramDayDoc, eq: Equipment, date = today) => {
    if (d.kind === "run") { setLogging("run"); return; }
    setStartRefusal(await store.startRoutine(tz, d.name, d.exercises, eq === "bodyweight", date));
  };
  const pickProgram = () => {
    flushSync(() => setActiveTab("programs")); // From another tab the library has to be there before it can be shown.
    const library = document.getElementById(LIBRARY_ID); library?.focus({ preventScroll: true }); library?.scrollIntoView?.({ block: "start" });
  };
  if (view.unavailable) return <Notice tone="error" title="This phone's storage can't be read"
    action={{ label: "Try again", onClick: () => { void store.reload().then(() => store.sync(true)); } }}>
    Training sessions are kept there first, so none can be started until it works. Private browsing can cause this.</Notice>;
  if (!view.sessions) return null;
  const onPlan = workoutOn(activeProgram, null, today);
  const due = !onPlan ? "later" : todaysWorkout(onPlan, finishedOn(today, view.sessions, view.recent)).met ? "done" : "now";
  // The next workout can be one of the week after this one, and asks for what that week asks for.
  const after = due === "later" ? workoutAfter(activeProgram, today) : null, nextWeek = activeProgram && after ? activeProgramProgress(activeProgram, after.date).week : progress?.week;
  return (
    <section aria-label="Training sessions" className="flex flex-col gap-4">
      <SessionMessages store={store} sessions={sessions} unreadable={view.unreadable} shownId={shown?.session.id ?? null} />
      {refusal && <Notice tone="error" title={refusal} onDismiss={() => setRefusal(null)} />}
      {view.ended.length > 0 && <div ref={ended} tabIndex={-1} className="flex flex-col gap-4 outline-none">{view.ended.map((id) => (
        <EndedElsewhere key={id} view={view} id={id} shown={shown?.session.id === id}
          onOpen={() => { void open(id); }} onDismiss={() => store.dismissEnded(id)} />))}</div>}
      {sessions.filter((s) => isLive(s.session) && s !== shown).map(({ session }) => <Notice key={session.id} tone="info"
        title={`${titleText({ kind: session.kind, title: session.details.title })} in progress, started ${timeText(session.startedAt, session.tz)}`}
        action={{ label: "Open it", onClick: () => setChosen(session.id) }}>
        This session is open as well. Open it to go on with it, finish it or discard it.</Notice>)}
      {shown && <FinishMoment key={`done:${shown.session.id}`} h={h} held={shown} sessions={sessions} recent={view.recent} program={activeProgram}
        planned={planned} today={today} arrived={arrived === shown.session.id} onClose={() => { setChosen(null); setArrived(null); }} />}
      {shown?.session.status === "finished" && <NextMealRow h={h} held={shown} />}
      {shown && <div key={shown.session.id} ref={session} tabIndex={-1} role="group" className="flex flex-col gap-4 outline-none"
        aria-label={titleText({ kind: shown.session.kind, title: shown.session.details.title })}><SessionView store={store} held={shown}
        onFinished={() => { setChosen(shown.session.id); setArrived(shown.session.id); }} onDiscarded={() => setChosen(null)}
        onClose={() => { setChosen(null); setArrived(null); }} /></div>}
      {shown && <SendState store={store} held={shown} reached={view.reached} announce={arrived === shown.session.id} />}
      {!shown && logging && <RunForm kind={logging} store={store} tz={tz}
        onLogged={(id, end) => { setLogging(null); if (localIsoDate(end) === todayIso()) { setChosen(id); setArrived(id); } }} onCancel={() => setLogging(null)} />}
      <CoachSheets h={h} />
      {!shown && !logging && <>
        <YourDay h={h} view={view} program={activeProgram} planned={planned} />
        <CoachCorner h={h} store={store} tz={tz} />
        <TrainHero program={activeProgram} due={due} next={after?.when ?? null} planned={planned} startLift={startLift} logRun={logRun} logRide={logRide} refusal={startRefusal}
          onStartDay={(d, e) => { void startDay(d, e, after?.date); }} onStartPlanned={(n) => { void start("lift", n); }}
          onStartLift={() => { void start("lift", null); }} onStartRide={() => { void start("ride", null); }}
          onLog={setLogging} onPick={pickProgram} onBuild={() => setBuilderOpen(true)} />
        {progress && (due !== "later" || today < activeProgram!.schedule.start || after) && <SessionBreakdown day={dayInWeek(activeProgram!, progress.todayDay, nextWeek!)}
          today={due !== "later"} />}
      </>}
      <div hidden={shown !== null || logging !== null}>
        <TrainTabs h={h} store={store} view={view} tz={tz} unit={preferredDistance(h)} activeTab={activeTab}
          hidden={shown !== null || logging !== null} onTabChange={setActiveTab} activeProgram={activeProgram}
          onOpenBuilder={() => setBuilderOpen(true)} onProgramCommitted={() => setActiveTab("programs")}
          onStartDay={(d, e) => { void startDay(d, e); }} onOpenSession={(id) => { void open(id); }}
          onRetryRecent={() => { void store.sync(true); }} /></div>
      {liveId === null && activeTab !== "history" && <RecentSessions view={view}
        onOpen={(id) => { void open(id); }} onRetry={() => { void store.sync(true); }} />}
      {liveId === null && logging === null && <CoachingRow h={h} />}
      {builderOpen && <ProgramBuilder variant="sheet" h={h} sessionsLast28Days={countLast28Days(view)}
        onDone={() => setActiveTab("programs")} onClose={() => setBuilderOpen(false)}
        onStartDay={(d, e) => { void startDay(d, e); }} />}</section>);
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
function TrainHero({ program, due, next, planned, startLift, logRun, logRide, refusal, onStartDay, onStartPlanned, onStartLift, onStartRide, onLog, onPick, onBuild }: {
  program: ProgramDoc | null; due: "now" | "done" | "later"; next: string | null; planned: string | null; startLift: Ref<HTMLButtonElement>; logRun: Ref<HTMLButtonElement>; logRide: Ref<HTMLButtonElement>; refusal: Refusal;
  onStartDay: (d: ProgramDayDoc, e: Equipment) => void; onStartPlanned: (n: string) => void;
  onStartLift: () => void; onStartRide: () => void; onLog: (k: DistanceKind) => void; onPick: () => void; onBuild: () => void;
}) {
  const over = program !== null && programOver(program, todayIso());
  const progress = program && !over ? activeProgramProgress(program, todayIso()) : null;
  return <Stack>
    <section aria-label="Training program hero" className="media-card train-hero-card">
      <div className="media-card-bg train-hero-bg" aria-hidden="true">
        <MovementArt exercise={progress?.todayDay.exercises[0] ?? "Goblet squat"} size="stage" decorative className="train-hero-art-bg" /></div>
      <div className="media-card-layer flex items-center justify-between gap-2">
        <span className="glass-pill glass-pill-compact">
          {program && progress ? `PROGRAM / WEEK ${progress.week} OF ${program.weeks}` : over ? "PROGRAM / FINISHED" : "TRAINING / PROGRAMS"}</span>
        {progress && <Button variant="ghost" size="sm" onClick={onBuild}>Edit</Button>}</div>
      <div className="media-card-layer flex flex-col gap-3">
        {program && progress ? <>
          <div className="flex flex-col gap-1"><p className="train-mono-meta m-0">{next ? `Next, ${next}` : program.name}</p>
            <h2 className="train-hero-title m-0">{progress.todayDay.name}</h2></div>
          <div className="train-hero-stats"><span>{`${progress.todayDay.exercises.length} exercises`}</span>
            <span>{`~${progress.todayDay.minutes} min`}</span><span>{equipLabel(program.equipment)}</span></div>
          <BtnRow><Button variant={due === "now" ? "primary" : "secondary"} size="lg" block
            onClick={() => onStartDay(progress.todayDay, program.equipment)}>{due === "done" ? `Do ${progress.todayDay.name} again` : next ? "Start early" : `Start ${progress.todayDay.name}`}</Button></BtnRow>
        </> : <>
          <div className="flex flex-col gap-1">{over && <p className="train-mono-meta m-0">{program.name}</p>}
            <h2 className="train-hero-title m-0">{over ? "Your program is finished" : "Pick a program"}</h2>
            <p className="m-0 text-body opacity-70">{over ? `Its ${program.weeks} weeks are over. What comes next?`
              : "Strength, hybrid run + lift, mobility, or 25-min circuits fitted to your week."}</p></div>
          <BtnRow><Button variant={over && planned !== null ? "secondary" : "primary"} size="lg" onClick={onPick}>{over ? "Pick the next one" : "Pick a program"}</Button>
            <Button variant="secondary" size="lg" onClick={onBuild}>Build mine with Dash</Button></BtnRow>
        </>}</div></section>
    <CardFrame as="section" size="sm" title="Train now"
      meta={(progress ? due === "later" : planned === null) ? "No watch needed" : "Today is a day of your training week"}>
      {!progress && planned !== null && <Button variant="primary" size="lg" block
        onClick={() => onStartPlanned(planned)}><span className="truncate">{`Start ${planned}`}</span></Button>}
      <BtnRow>
        <Button ref={startLift} variant={!program && planned === null ? "primary" : "secondary"} onClick={onStartLift}>Start lift</Button>
        <Button variant="secondary" onClick={onStartRide}>Start ride</Button>
        <Button ref={logRun} variant="secondary" onClick={() => onLog("run")}>Log run</Button>
        <Button ref={logRide} variant="secondary" onClick={() => onLog("ride")}>Log ride</Button></BtnRow>
      <RideHint />{refusal && <AlertLine text={refusal.message} />}</CardFrame>
  </Stack>;
}
function SessionBreakdown({ day, today }: { day: ProgramDayDoc; today: boolean }) {
  const guideText = guideSummary(day.guide);
  const equipmentItems = [...new Set(day.exercises.map((ex) => movementGuideFor(ex).equipmentLabel))];
  return <CardFrame as="section" title={`${today ? "Today's" : "Next"} session · ${day.name}`} meta="Program guide">
    <div className="flex flex-col gap-1.5"><span className="train-mono-overline">What you need</span>
      <div className="train-equip-strip">{equipmentItems.map((i) => <span key={i} className="train-equip-tag">{i}</span>)}</div></div>
    <ol className={LIST_CLS}>{day.exercises.map((ex) => {
      const info = movementGuideFor(ex);
      return <li key={ex} className="train-breakdown-row">
        <div className="flex items-center gap-3">
          <span className="train-breakdown-thumb"><MovementArt exercise={ex} size="md" /></span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <strong className="break-words text-body font-semibold text-charcoal">{ex}</strong>
            <span className="text-caption text-muted">{`${guideText}${info.side === "each" ? " · each side" : ""}`}</span>
            <span className="text-tiny text-muted">{info.equipmentLabel}</span></div></div>
        <Disclosure variant="row" size="sm" title={`How to · ${ex}`}><CuesList cues={info.cues} /></Disclosure>
      </li>;
    })}</ol>
  </CardFrame>;
}
function TrainTabs(p: {
  h: AccountHandle; store: TrainingStore; view: TrainingView; tz: string; unit: DistanceUnit; activeTab: TrainTab; hidden: boolean;
  onTabChange: (t: TrainTab) => void; activeProgram: ProgramDoc | null; onOpenBuilder: () => void;
  onProgramCommitted: (d: ProgramDoc) => void; onStartDay: (d: ProgramDayDoc, e: Equipment) => void;
  onOpenSession: (id: string) => void; onRetryRecent: () => void;
}) {
  const { h, store, view, tz, unit, activeTab, hidden, activeProgram } = p;
  const panelId = "train-tab-panel";
  // These three hold what is being typed, so a look at another tab only hides them. They read nothing until they are opened.
  const kept = (tab: TrainTab, panel: ReactNode) => <div hidden={activeTab !== tab}>{panel}</div>;
  return <Stack gap={4}>
    <Segmented label="Training sections" options={TAB_OPTIONS} value={activeTab} onChange={p.onTabChange} panel={panelId} />
    <div id={panelId} role="tabpanel" aria-labelledby={tabId(activeTab)} className="flex flex-col gap-4">
      {activeTab === "programs" && !hidden && <ProgramLibrary h={h} activeProgram={activeProgram} onOpenBuilder={p.onOpenBuilder}
        onProgramCommitted={p.onProgramCommitted} onStartDay={p.onStartDay} />}
      {kept("programs", <Stack gap={1}><p className="train-mono-overline m-0">Strength program (on this device)</p>
        <StrengthProgram store={store} tz={tz} /></Stack>)}
      {kept("routines", <Routines store={store} tz={tz} shown={activeTab === "routines"} />)}
      {kept("endurance", <EndurancePlan store={store} tz={tz} />)}
      {activeTab === "endurance" && <><PrivateTracks h={h} /><ActivityShares h={h} /></>}
      {activeTab === "history" && <><TrainingInsights view={view} unit={unit} />
        <RecentSessions view={view} onOpen={p.onOpenSession} onRetry={p.onRetryRecent} /><NutritionReview h={h} /></>}</div>
  </Stack>;
}
function ProgramLibrary({ h, activeProgram, onOpenBuilder, onProgramCommitted, onStartDay }: {
  h: AccountHandle; activeProgram: ProgramDoc | null; onOpenBuilder: () => void;
  onProgramCommitted: (d: ProgramDoc) => void; onStartDay: (d: ProgramDayDoc, e: Equipment) => void;
}) {
  const [selected, setSelected] = useState<ProgramTemplate | null>(null);
  const progress = activeProgram ? activeProgramProgress(activeProgram, todayIso()) : null;
  return <section id={LIBRARY_ID} tabIndex={-1} aria-label="Program library" className="flex scroll-mt-[calc(var(--safe-top)+16px)] flex-col gap-3 outline-none">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-col gap-0.5"><p className="train-mono-overline m-0">TRAINING / PROGRAMS</p>
        <h2 className="m-0 text-title font-semibold text-charcoal">Curated programs</h2></div>
      <Button variant="secondary" size="sm" onClick={onOpenBuilder}>Help me pick</Button></div>
    <div className="train-program-grid">{PROGRAM_LIBRARY.map((t) => {
      const active = activeProgram?.templateId === t.id;
      return <button key={t.id} type="button" className="train-program-card"
        data-active={active ? "true" : undefined} onClick={() => setSelected(t)}>
        <div className="train-program-card-art"><span className="glass-pill glass-pill-compact">{t.badge}</span>
          <MovementArt exercise={t.coverExercise} size="lg" decorative /></div>
        <div className="train-program-card-body">
          <p className="train-mono-meta m-0">{`${t.weeks} WEEKS · ${t.defaultDays} DAYS · ${t.minutesRange}`}</p>
          <h3 className="m-0 text-body-md font-semibold">{t.name}</h3>
          <p className="m-0 text-caption opacity-70">{t.tagline}</p>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-tiny opacity-70">
            <span>{`${t.level} · ${t.equipment.length === 2 ? "Dumbbells or bodyweight" : equipLabel(t.equipment[0])}`}</span>
            {active && progress && <span className="train-active-badge">
              {programOver(activeProgram, todayIso()) ? "Finished" : `Week ${progress.week} of ${activeProgram.weeks}`}</span>}</div>
        </div>
      </button>;
    })}</div>
    {selected && <ProgramSheet h={h} template={selected} onClose={() => setSelected(null)}
      onCommitted={onProgramCommitted} onStartDay={onStartDay} />}
  </section>;
}
