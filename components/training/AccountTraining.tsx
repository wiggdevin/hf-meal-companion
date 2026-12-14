"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type Ref } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Notice from "@/components/ui/Notice";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { timeText, titleText } from "@/lib/training/figures";
import { parseSchedule, plannedOn, storedSchedule, subscribeSchedule } from "@/lib/training/schedule";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { useOnline } from "@/lib/use-online";
import EndurancePlan from "./EndurancePlan";
import NextMealRow from "./NextMealRow";
import NutritionReview from "./NutritionReview";
import PrivateTracks from "./PrivateTracks";
import ActivityShares from "./ActivityShares";
import RecentSessions from "./RecentSessions";
import Routines from "./Routines";
import RideHint from "./RideHint";
import RunForm from "./RunForm";
import SessionMessages from "./SessionMessages";
import SessionView from "./SessionView";
import StrengthProgram from "./StrengthProgram";
import { isLive, type DistanceKind, type Refusal, type TrainingClient, type TrainingStore, type TrainingView } from "./store";
import { useTrainingStore } from "./useTrainingStore";

/**
 * The session to show: the one the person chose, else a live one. One that waits for another device
 * comes before that other device's, because it is the one in the hands of the person here.
 */
function shownSession(sessions: LocalTrainingSession[], chosen: string | null): LocalTrainingSession | null {
  const open = sessions.filter((s) => s.session.status !== "discarded");
  const live = open.filter((s) => isLive(s.session));
  return open.find((s) => s.session.id === chosen) ?? live.find((s) => s.blocked === "active_session") ?? live[0] ?? null;
}

/** Everything of one account's training: the messages, the live or opened session, the start card and the list. */
export default function AccountTraining({ h, client }: { h: AccountHandle; client: TrainingClient }) {
  const { store, view } = useTrainingStore(h, client);
  const [chosen, setChosen] = useState<string | null>(null);
  const [logging, setLogging] = useState<DistanceKind | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const logRun = useRef<HTMLButtonElement>(null);
  const logRide = useRef<HTMLButtonElement>(null);
  const wasLogging = useRef<DistanceKind | null>(null);
  // The form took the keyboard with it; closed, it gives it back to the button that opened it.
  useEffect(() => {
    if (wasLogging.current && !logging) (wasLogging.current === "ride" ? logRide : logRun).current?.focus();
    wasLogging.current = logging;
  }, [logging]);
  const sessions = view.sessions ?? [];
  const shown = shownSession(sessions, chosen);
  const live = shown !== null && isLive(shown.session);
  const liveId = live ? shown.session.id : null;
  // A session that ends elsewhere takes its long form, the keyboard and the scroll place with it, so
  // the person goes to the line that says why instead of staying at whatever moved up under them.
  const ended = useRef<HTMLDivElement>(null);
  const lastLive = useRef<string | null>(null);
  useEffect(() => {
    if (liveId !== null) { lastLive.current = liveId; return; }
    if (lastLive.current === null || !view.ended.includes(lastLive.current)) return;
    lastLive.current = null;
    if (document.activeElement === null || document.activeElement === document.body) ended.current?.focus();
  }, [liveId, view.ended]);

  const open = async (id: string) => {
    const failedToOpen = await store.open(id);
    setRefusal(failedToOpen === null ? null : "That session can't be opened without a connection. Try again when you are online.");
    if (failedToOpen === null) { setChosen(id); store.dismissEnded(id); setLogging(null); }
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const craft = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_CRAFT_DEMO === "1"
    && process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:57321";
  if (view.unavailable) return <Notice tone="error" title="This phone's storage can't be read"
    action={{ label: "Try again", onClick: () => { void store.reload().then(() => store.sync(true)); } }}>
    Training sessions are kept there first, so none can be started until it works. Private browsing can cause this.</Notice>;
  if (view.sessions === null) return null;
  return <section aria-label="Training sessions" className="flex flex-col gap-4">
    <SessionMessages store={store} sessions={sessions} unreadable={view.unreadable} shownId={shown?.session.id ?? null} />
    {refusal && <Notice tone="error" title={refusal} onDismiss={() => setRefusal(null)} />}
    {view.ended.length > 0 && <div ref={ended} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      {view.ended.map((id) => <EndedElsewhere key={id} view={view} id={id} shown={shown?.session.id === id}
        onOpen={() => { void open(id); }} onDismiss={() => store.dismissEnded(id)} />)}</div>}
    {sessions.filter((s) => isLive(s.session) && s !== shown).map(({ session }) => <Notice key={session.id} tone="info"
      title={`${titleText({ kind: session.kind, title: session.details.title })} in progress, started ${timeText(session.startedAt, session.tz)}`}
      action={{ label: "Open it", onClick: () => setChosen(session.id) }}>
      This session is open as well. Open it to go on with it, finish it or discard it.</Notice>)}

    {shown?.session.status === "finished" && <NextMealRow h={h} endedAt={shown.session.endedAt} />}
    {shown !== null && <SessionView key={shown.session.id} store={store} held={shown}
      onFinished={() => setChosen(shown.session.id)} onDiscarded={() => setChosen(null)} onClose={() => setChosen(null)} />}
    {shown !== null && <SendState store={store} held={shown} reached={view.reached} />}

    {shown === null && logging && <RunForm kind={logging} store={store} tz={tz}
      onLogged={() => setLogging(null)} onCancel={() => setLogging(null)} />}
    {shown === null && !logging && <StartCard store={store} tz={tz} logRun={logRun} logRide={logRide} rides={craft} onLog={setLogging} />}
    {/* The local prototype only: docs/plans/2026-12-13-craft-spine.md. */}
    {process.env.NODE_ENV === "development" && shown === null && !logging && <Routines store={store} tz={tz} />}
    {/* Keep an unsaved preview while another form is open. An account change unmounts this entire screen. */}
    {craft &&
      <div hidden={shown !== null || logging !== null}>
        <div className="flex flex-col gap-4">
          <StrengthProgram store={store} tz={tz} />
          <EndurancePlan store={store} tz={tz} />
          <PrivateTracks h={h} />
          <ActivityShares h={h} />
          <NutritionReview h={h} />
        </div>
      </div>}
    {!live && <RecentSessions view={view} onOpen={(id) => { void open(id); }} onRetry={() => { void store.sync(true); }} />}
  </section>;
}

/** A session that was live here ended on another device. Say which way, when it is known. */
function EndedElsewhere({ view, id, shown, onOpen, onDismiss }: {
  view: TrainingView; id: string; shown: boolean; onOpen: () => void; onDismiss: () => void;
}) {
  const finished = view.recent.some((r) => r.id === id)
    || view.sessions?.some((s) => s.session.id === id && s.session.status === "finished");
  return <Notice tone="info" onDismiss={onDismiss}
    title={finished ? "Your session was finished on your other device" : "Your session was ended on your other device"}
    action={finished && !shown ? { label: "See what was recorded", onClick: onOpen } : undefined} />;
}

/** Where the session is kept right now, in one line. */
function SendState({ store, held, reached }: { store: TrainingStore; held: LocalTrainingSession; reached: boolean | null }) {
  const online = useOnline();
  if (held.sync === "conflict") return null; // its own message says it
  if (held.sync === "synced") return <p className="m-0 text-caption text-muted">Saved to your account.</p>;
  return <div className="flex flex-wrap items-center gap-2">
    <p className="m-0 min-w-0 flex-1 basis-48 text-caption text-muted">{online
      ? "Saved on this phone. Not sent to your account yet."
      : "You are offline. Saved on this phone, and sent when you are back online."}</p>
    {online && reached === false && <Button variant="ghost" onClick={() => { void store.sync(true); }}>Send now</Button>}
  </div>;
}

function StartCard({ store, tz, logRun, logRide, rides, onLog }: {
  store: TrainingStore; tz: string; logRun: Ref<HTMLButtonElement>; logRide: Ref<HTMLButtonElement>;
  rides: boolean; onLog: (kind: DistanceKind) => void;
}) {
  const schedule = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const planned = plannedOn(parseSchedule(schedule), todayIso());
  const [refusal, setRefusal] = useState<Refusal>(null);
  const start = async (kind: "lift" | "ride", title: string | null) => setRefusal(await store.start(kind, tz, title));
  return <CardFrame as="section" title="Train now"
    meta={planned === null ? "No watch needed" : "Today is a day of your training week"}>
    {planned !== null && <Button variant="primary" size="lg" block onClick={() => { void start("lift", planned); }}>
      <span className="truncate">{`Start ${planned}`}</span></Button>}
    <div className="flex flex-wrap gap-2">
      <Button variant={planned === null ? "primary" : "secondary"} onClick={() => { void start("lift", null); }}>Start lift</Button>
      {rides && <Button variant="secondary" onClick={() => { void start("ride", null); }}>Start ride</Button>}
      <Button ref={logRun} variant="secondary" onClick={() => onLog("run")}>Log run</Button>
      {rides && <Button ref={logRide} variant="secondary" onClick={() => onLog("ride")}>Log ride</Button>}
    </div>
    {rides && <RideHint />}
    {refusal && <p role="alert" className="m-0 text-caption text-alert">{refusal.message}</p>}
  </CardFrame>;
}
