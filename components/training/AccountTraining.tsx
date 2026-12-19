"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { AnimatePresence } from "motion/react";
import "@/app/jados-train.css";
import { useAcceptedRecipes } from "@/components/today/useAcceptedRecipes";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import Segmented, { tabId } from "@/components/ui/Segmented";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { LOG_QUEUED_EVENT } from "@/lib/log-commit-client";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { resolveDay } from "@/lib/resolve";
import { RULES_TO_REVIEW, RULES_UNCHECKED } from "@/lib/rule-mark";
import { localIsoDate, todayIso } from "@/lib/settings/date";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { nextMeal } from "@/lib/today/board";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { recordedLines, timeText, titleText } from "@/lib/training/figures";
import { blockedMessage, conflictMessage } from "@/lib/training/messages";
import { movementGuideFor } from "@/lib/training/movement-guide";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import { activeProgramProgress, parseProgramDoc, storedActiveProgram, subscribeActiveProgram } from "@/lib/training/program-client";
import { guideSummary, PROGRAM_LIBRARY, type ProgramTemplate } from "@/lib/training/program-library";
import { parseSchedule, plannedOn, storedSchedule, subscribeSchedule } from "@/lib/training/schedule";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import type { Equipment } from "@/lib/training/strength-program";
import type { RuleMark as RuleMarkValue } from "@/lib/types";
import { useOnline } from "@/lib/use-online";
import ActivityShares from "./ActivityShares";
import EndurancePlan from "./EndurancePlan";
import NutritionReview from "./NutritionReview";
import PrivateTracks from "./PrivateTracks";
import ProgramSheet from "./ProgramSheet";
import RecentSessions from "./RecentSessions";
import RideHint from "./RideHint";
import Routines from "./Routines";
import RunForm from "./RunForm";
import SessionView from "./SessionView";
import { isLive, type DistanceKind, type Refusal, type TrainingClient, type TrainingStore, type TrainingView } from "./store";
import StrengthProgram from "./StrengthProgram";
import TrainingInsights from "./TrainingInsights";
import { AlertLine, BtnRow, CuesList, equipLabel, LIST_CLS, MovementArt, preferredDistance, Stack } from "./ui";
import { useTrainingStore } from "./useTrainingStore";

const ProgramBuilder = dynamic(() => import("./ProgramBuilder"), { ssr: false });
type TrainTab = "programs" | "routines" | "endurance" | "history";
type Question = { title: string; body: string; confirmLabel: string; run: () => Promise<Refusal> };
const TAB_OPTIONS: { value: TrainTab; label: string }[] = [
  { value: "programs", label: "Programs" }, { value: "routines", label: "Routines" },
  { value: "endurance", label: "Runs & rides" }, { value: "history", label: "History" },
];
const RECIPES_UNREAD: RuleMarkValue = { verdict: "unknown", reason: "Your planned recipes could not be checked just now." };
const UNDO_NOTE = "This can't be undone.";
const discardUnreadable = (store: TrainingStore, id: string): Promise<Refusal> => store.discardUnreadable(id)
  .then((r) => (r?.code === "failed" ? { ...r, message: "Discarding it needs a connection. Try again when you are online." } : r));
const shownSession = (sessions: LocalTrainingSession[], chosen: string | null) => {
  const open = sessions.filter((s) => s.session.status !== "discarded");
  const live = open.filter((s) => isLive(s.session));
  return open.find((s) => s.session.id === chosen) ?? live.find((s) => s.blocked === "active_session") ?? live[0] ?? null;
};
function countLast28Days(view: TrainingView): number {
  const cutoff = Date.now() - 28 * 86_400_000; const seen = new Set<string>();
  for (const s of view.sessions ?? []) if (s.session.status === "finished" && Date.parse(s.session.startedAt) >= cutoff) seen.add(s.session.id);
  for (const r of view.recent) if (Date.parse(r.startedAt) >= cutoff) seen.add(r.id);
  return seen.size;
}
/** Everything of one account's training: notices, live session, hero, breakdown, segmented panels, and recent list. */
export default function AccountTraining({ h, client, tabId }: { h: AccountHandle; client: TrainingClient; tabId?: string }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const { store, view } = useTrainingStore(h, client, { openSessionId: chosen, tabId });
  const [logging, setLogging] = useState<DistanceKind | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [startRefusal, setStartRefusal] = useState<Refusal>(null);
  const [activeTab, setActiveTab] = useState<TrainTab>("programs");
  const [builderOpen, setBuilderOpen] = useState(false);
  const scheduleRaw = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const programRaw = useSyncExternalStore(subscribeActiveProgram, storedActiveProgram, () => null);
  const activeProgram = useMemo(() => parseProgramDoc(programRaw), [programRaw]);
  const planned = useMemo(() => plannedOn(parseSchedule(scheduleRaw), todayIso()), [scheduleRaw]);
  const progress = useMemo(() => (activeProgram ? activeProgramProgress(activeProgram, todayIso()) : null), [activeProgram]);
  const logRun = useRef<HTMLButtonElement>(null);
  const logRide = useRef<HTMLButtonElement>(null);
  const wasLogging = useRef<DistanceKind | null>(null);
  useEffect(() => {
    if (wasLogging.current && !logging) (wasLogging.current === "ride" ? logRide : logRun).current?.focus();
    wasLogging.current = logging;
  }, [logging]);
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
  const open = async (id: string) => {
    const failed = await store.open(id);
    setRefusal(failed ? "That session can't be opened without a connection. Try again when you are online." : null);
    if (!failed) { setChosen(id); store.dismissEnded(id); setLogging(null); }
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = async (kind: "lift" | "ride", title: string | null) => setStartRefusal(await store.start(kind, tz, title));
  const startDay = async (d: ProgramDayDoc, eq: Equipment) => {
    if (d.kind === "run") { setLogging("run"); return; }
    setStartRefusal(await store.startRoutine(tz, d.name, d.exercises, eq === "bodyweight"));
  };
  if (view.unavailable) return <Notice tone="error" title="This phone's storage can't be read"
    action={{ label: "Try again", onClick: () => { void store.reload().then(() => store.sync(true)); } }}>
    Training sessions are kept there first, so none can be started until it works. Private browsing can cause this.</Notice>;
  if (!view.sessions) return null;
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
      {shown?.session.status === "finished" && <NextMealRow h={h} endedAt={shown.session.endedAt} />}
      {shown && <SessionView key={shown.session.id} store={store} held={shown}
        onFinished={() => setChosen(shown.session.id)} onDiscarded={() => setChosen(null)} onClose={() => setChosen(null)} />}
      {shown && <SendState store={store} held={shown} reached={view.reached} />}
      {!shown && logging && <RunForm kind={logging} store={store} tz={tz}
        onLogged={() => setLogging(null)} onCancel={() => setLogging(null)} />}
      {!shown && !logging && <>
        <TrainHero program={activeProgram} planned={planned} logRun={logRun} logRide={logRide} refusal={startRefusal}
          onStartDay={(d, e) => { void startDay(d, e); }} onStartPlanned={(n) => { void start("lift", n); }}
          onStartLift={() => { void start("lift", null); }} onStartRide={() => { void start("ride", null); }}
          onLog={setLogging} onPick={() => setActiveTab("programs")} onBuild={() => setBuilderOpen(true)} />
        {progress && <SessionBreakdown day={progress.todayDay} />}
      </>}
      <div hidden={shown !== null || logging !== null}>
        <TrainTabs h={h} store={store} view={view} tz={tz} unit={preferredDistance(h)} activeTab={activeTab}
          hidden={shown !== null || logging !== null} onTabChange={setActiveTab} activeProgram={activeProgram}
          onOpenBuilder={() => setBuilderOpen(true)} onProgramCommitted={() => setActiveTab("programs")}
          onStartDay={(d, e) => { void startDay(d, e); }} onOpenSession={(id) => { void open(id); }}
          onRetryRecent={() => { void store.sync(true); }} /></div>
      {liveId === null && activeTab !== "history" && <RecentSessions view={view}
        onOpen={(id) => { void open(id); }} onRetry={() => { void store.sync(true); }} />}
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
function SendState({ store, held, reached }: { store: TrainingStore; held: LocalTrainingSession; reached: boolean | null }) {
  const online = useOnline();
  if (held.sync === "conflict") return null;
  if (held.sync === "synced") return <p className="m-0 text-caption text-muted">Saved to your account.</p>;
  return <div className="flex flex-wrap items-center gap-2">
    <p className="m-0 min-w-0 flex-1 basis-48 text-caption text-muted">{online
      ? "Saved on this phone. Not sent to your account yet."
      : "You are offline. Saved on this phone, and sent when you are back online."}</p>
    {online && reached === false && <Button variant="ghost" onClick={() => { void store.sync(true); }}>Send now</Button>}
  </div>;
}
function TrainHero({ program, planned, logRun, logRide, refusal, onStartDay, onStartPlanned, onStartLift, onStartRide, onLog, onPick, onBuild }: {
  program: ProgramDoc | null; planned: string | null; logRun: Ref<HTMLButtonElement>; logRide: Ref<HTMLButtonElement>; refusal: Refusal;
  onStartDay: (d: ProgramDayDoc, e: Equipment) => void; onStartPlanned: (n: string) => void;
  onStartLift: () => void; onStartRide: () => void; onLog: (k: DistanceKind) => void; onPick: () => void; onBuild: () => void;
}) {
  const progress = program ? activeProgramProgress(program, todayIso()) : null;
  return <Stack>
    <section aria-label="Training program hero" className="media-card train-hero-card">
      <div className="media-card-bg train-hero-bg" aria-hidden="true">
        <MovementArt exercise={progress?.todayDay.exercises[0] ?? "Goblet squat"} size="stage" decorative className="train-hero-art-bg" /></div>
      <div className="media-card-layer flex items-center justify-between gap-2">
        <span className="glass-pill glass-pill-compact">
          {program && progress ? `PROGRAM / WEEK ${progress.week} OF ${program.weeks}` : "TRAINING / PROGRAMS"}</span>
        {program && <Button variant="ghost" size="sm" onClick={onBuild}>Edit</Button>}</div>
      <div className="media-card-layer flex flex-col gap-3">
        {program && progress ? <>
          <div className="flex flex-col gap-1"><p className="train-mono-meta m-0">{program.name}</p>
            <h2 className="train-hero-title m-0">{progress.todayDay.name}</h2></div>
          <div className="train-hero-stats"><span>{`${progress.todayDay.exercises.length} exercises`}</span>
            <span>{`~${progress.todayDay.minutes} min`}</span><span>{equipLabel(program.equipment)}</span></div>
          <BtnRow><Button variant="primary" size="lg" block
            onClick={() => onStartDay(progress.todayDay, program.equipment)}>{`Start ${progress.todayDay.name}`}</Button></BtnRow>
        </> : <>
          <div className="flex flex-col gap-1"><h2 className="train-hero-title m-0">Pick a program</h2>
            <p className="m-0 text-body opacity-70">Strength, hybrid run + lift, mobility, or 25-min circuits fitted to your week.</p></div>
          <BtnRow><Button variant="primary" size="lg" onClick={onPick}>Pick a program</Button>
            <Button variant="secondary" size="lg" onClick={onBuild}>Build mine with Dash</Button></BtnRow>
        </>}</div></section>
    <CardFrame as="section" size="sm" title="Train now"
      meta={planned === null ? "No watch needed" : "Today is a day of your training week"}>
      {!program && planned !== null && <Button variant="primary" size="lg" block
        onClick={() => onStartPlanned(planned)}><span className="truncate">{`Start ${planned}`}</span></Button>}
      <BtnRow>
        <Button variant={!program && planned === null ? "primary" : "secondary"} onClick={onStartLift}>Start lift</Button>
        <Button variant="secondary" onClick={onStartRide}>Start ride</Button>
        <Button ref={logRun} variant="secondary" onClick={() => onLog("run")}>Log run</Button>
        <Button ref={logRide} variant="secondary" onClick={() => onLog("ride")}>Log ride</Button></BtnRow>
      <RideHint />{refusal && <AlertLine text={refusal.message} />}</CardFrame>
  </Stack>;
}
function SessionBreakdown({ day }: { day: ProgramDayDoc }) {
  const guideText = guideSummary(day.guide);
  const equipmentItems = [...new Set(day.exercises.map((ex) => movementGuideFor(ex).equipmentLabel))];
  return <CardFrame as="section" title={`Today's session · ${day.name}`} meta="Program guide">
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
  return <Stack gap={4}>
    <Segmented label="Training sections" options={TAB_OPTIONS} value={activeTab} onChange={p.onTabChange} panel={panelId} />
    <div id={panelId} role="tabpanel" aria-labelledby={tabId(activeTab)} className="flex flex-col gap-4">
      {activeTab === "programs" && <>
        {!hidden && <ProgramLibrary h={h} activeProgram={activeProgram} onOpenBuilder={p.onOpenBuilder}
          onProgramCommitted={p.onProgramCommitted} onStartDay={p.onStartDay} />}
        <Stack gap={1}><p className="train-mono-overline m-0">Strength program (on this device)</p>
          <StrengthProgram store={store} tz={tz} /></Stack>
      </>}
      {activeTab === "routines" && <Routines store={store} tz={tz} />}
      {activeTab === "endurance" && <><EndurancePlan store={store} tz={tz} /><PrivateTracks h={h} /><ActivityShares h={h} /></>}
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
  return <section aria-label="Program library" className="flex flex-col gap-3">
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
            {active && progress && <span className="train-active-badge">{`Week ${progress.week} of ${activeProgram.weeks}`}</span>}</div>
        </div>
      </button>;
    })}</div>
    {selected && <ProgramSheet h={h} template={selected} onClose={() => setSelected(null)}
      onCommitted={onProgramCommitted} onStartDay={onStartDay} />}
  </section>;
}
function NextMealRow({ h, endedAt }: { h: AccountHandle; endedAt: string | null }) {
  const read = () => { const n = new Date(); return { store: loadStore(), today: todayIso(), minutes: n.getHours() * 60 + n.getMinutes() }; };
  const [day, setDay] = useState(() => ({ ...read(), pass: 0 }));
  useEffect(() => {
    const again = () => setDay((prev) => ({ ...read(), pass: prev.pass + 1 }));
    const tick = window.setInterval(() => setDay((prev) => ({ ...read(), pass: prev.pass })), 60_000);
    const vis = () => { if (document.visibilityState === "visible") again(); };
    const evs = [SYNCED_EVENT, LOG_QUEUED_EVENT, "focus"];
    evs.forEach((n) => window.addEventListener(n, again)); document.addEventListener("visibilitychange", vis);
    return () => { window.clearInterval(tick); evs.forEach((n) => window.removeEventListener(n, again));
      document.removeEventListener("visibilitychange", vis); };
  }, []);
  if (endedAt === null || localIsoDate(new Date(endedAt)) !== day.today) return null;
  if (resolveDay(day.store, day.today).targets === null) return null;
  return <NextMealBody h={h} day={day} />;
}
function NextMealBody({ h, day }: { h: AccountHandle; day: { store: ReturnType<typeof loadStore>; today: string; minutes: number; pass: number } }) {
  const { store, today, minutes, pass } = day;
  const access = useRecipeAccess();
  const { accepted, acceptedError } = useAcceptedRecipes(today, access.enabled);
  const [elig, setElig] = useState<{ ids?: ReadonlySet<string>; failed: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    loadEligibleLocalFoodIds(h, loadStore().foods).then(
      (ids) => { if (live && isCurrent(h)) setElig({ ids, failed: false }); },
      () => { if (live) setElig((held) => ({ ids: held?.ids, failed: true })); });
    return () => { live = false; };
  }, [h, pass]);
  const frame = { as: "section", size: "sm", "aria-label": "Next meal" } as const;
  if (!elig || access.loading || (access.enabled && accepted?.date !== today && acceptedError === null)) {
    return <CardFrame {...frame} title="Next meal" meta="Checking your plan" />;
  }
  const reviewed = store.settings.ruleReviewReady === true;
  const { args } = todayResolveInputs(store, today, {
    eligibleFoodIds: elig.ids, accepted, recipeAccessEnabled: access.enabled, ruleReviewReady: reviewed, });
  const { slots } = resolveDay(...args);
  const hold = !reviewed ? RULES_TO_REVIEW : elig.failed ? RULES_UNCHECKED
    : access.unavailable || acceptedError !== null ? RECIPES_UNREAD : null;
  const next = nextMeal(slots, minutes, hold);
  const words = next?.name ?? (slots.some((s) => s.meal) ? "Every planned meal is logged" : "Nothing planned yet");
  return <CardFrame {...frame} title={next ? `Next meal, ${clock12(next.time)}` : "Next meal"}>
    <div className="flex items-center gap-3">
      <p className="m-0 min-w-0 flex-1 break-words text-body text-charcoal">{words}</p>
      <Link href="/" className="inline-flex min-h-11 shrink-0 items-center px-2 text-body text-charcoal underline">Open Today</Link>
    </div><RuleMark mark={next?.mark} />
  </CardFrame>;
}
function SessionMessages({ store, sessions, unreadable, shownId }: {
  store: TrainingStore; sessions: LocalTrainingSession[]; unreadable: string | null; shownId: string | null;
}) {
  const [question, setQuestion] = useState<Question | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const run = async (work: () => Promise<Refusal>) => { setQuestion(null); setRefusal(await work()); };
  const unit = preferredDistance(store.h);
  return <>
    {refusal && <Notice tone="error" title="That didn't work" onDismiss={() => setRefusal(null)}>{refusal.message}</Notice>}
    {unreadable !== null && !sessions.some((s) => s.session.id === unreadable && s.blocked === "unreadable") && (
      <Notice tone="attention" title="A session in your account can't be read" action={{ label: "Discard it",
        onClick: () => setQuestion({ title: "Discard that session?", confirmLabel: "Discard",
          body: `It can't be opened on any device, and no new session can be saved to your account while it is there. ${UNDO_NOTE}`,
          run: () => discardUnreadable(store, unreadable) }) }}>
        It is still open and blocks a new one. Discard it to go on.</Notice>)}
    {sessions.map((held) => {
      const { session, blocked, conflicts, recorded } = held;
      const source = store.conflictSource(held);
      const message = blocked === null ? null : blockedMessage(blocked, source);
      const ask = (label: string, title: string, body: string, confirmLabel: string, work: () => Promise<Refusal>) =>
        ({ label, onClick: () => setQuestion({ title, body, confirmLabel, run: work }) });
      const action = message?.way === "remove"
        ? ask("Remove from this phone", "Remove this session from this phone?",
          "What is left of it here is gone after this. Your account is not changed.", "Remove", () => store.remove(session.id))
        : message?.way === "discard" ? (blocked === "unreadable"
          ? ask("Discard this session", "Discard this session?",
            `The copy in your account can't be opened. What was recorded on this phone is deleted too, so note down what you need first. ${UNDO_NOTE}`,
            "Discard", () => discardUnreadable(store, session.id))
          : ask("Discard this session", "Discard this session?", `Nothing of it is kept as a workout. ${UNDO_NOTE}`,
            "Discard", () => store.end(session.id, { type: "discard" }))) : undefined;
      const listed = message !== null && blocked !== "malformed" && (message.way === "remove" || blocked === "unreadable");
      const inList = new Set(message?.way === "remove" ? recorded.history.filter((e) => !e.refused).map((e) => e.op.opId) : []);
      const apart = blocked === "malformed" ? [] : conflicts.filter((c) => !inList.has(c.op.opId));
      const named = session.id !== shownId && blocked !== "malformed"
        ? ` (${titleText({ kind: session.kind, title: session.details.title })}, started ${timeText(session.startedAt, session.tz)})` : "";
      return <div key={session.id} className="contents">
        {message && <Notice tone="attention" title={`${message.title}${named}`} action={action}>{message.body}
          {listed && <span role="list" aria-label="Recorded on this phone" className="mt-2 flex flex-col gap-0.5 text-charcoal">
            {recordedLines(recorded, unit).map((line, i) => <span key={i} role="listitem" className="break-words">{line}</span>)}
          </span>}</Notice>}
        {apart.map((c) => {
          const { title, body } = conflictMessage(c, held, unit, source);
          return <Notice key={c.op.opId} tone="attention" title={`${title}${named}`} action={{ label: "OK",
            ariaLabel: `OK, hide: ${title}`,
            onClick: () => { void store.dismissConflict(session.id, c.op.opId).then(setRefusal); } }}>{body}</Notice>;
        })}
      </div>;
    })}
    <AnimatePresence>{question && <ConfirmSheet key="question" title={question.title} confirmLabel={question.confirmLabel} destructive
      onConfirm={() => { void run(question.run); }} onCancel={() => setQuestion(null)}>{question.body}</ConfirmSheet>}</AnimatePresence>
  </>;
}
