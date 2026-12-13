"use client";

import { useState, useSyncExternalStore } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull, isAccountReady, type AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { timeText, titleText } from "@/lib/training/figures";
import { accountEpoch, parseSchedule, plannedOn, storedSchedule, subscribeSchedule } from "@/lib/training/schedule";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { useOnline } from "@/lib/use-online";
import RecentSessions from "./RecentSessions";
import SessionMessages from "./SessionMessages";
import { isLive, type Refusal, type TrainingStore, type TrainingView } from "./store";
import { useScreens } from "./useScreens";
import { useTrainingStore } from "./useTrainingStore";

const readyEpoch = () => (isAccountReady() ? accountEpoch() : undefined);

/**
 * Training sessions on Train: start one, go on with the live one, look back at a finished one. It
 * reads this phone first and stands on its own, so it works with no health data and no connection.
 * Keyed by the sign-in: another account gets a new screen, with nothing of the one before.
 */
export default function TrainingArea() {
  const epoch = useSyncExternalStore(subscribeSchedule, readyEpoch, () => undefined);
  const h = epoch === undefined ? null : currentAccountOrNull();
  return h === null ? null : <AccountTraining key={epoch} h={h} />;
}

/**
 * The session to show: the one the person chose, else a live one. One that waits for another device
 * comes before that other device's, because it is the one in the hands of the person here.
 */
function shownSession(sessions: LocalTrainingSession[], chosen: string | null): LocalTrainingSession | null {
  const open = sessions.filter((s) => s.session.status !== "discarded");
  const live = open.filter((s) => isLive(s.session));
  return open.find((s) => s.session.id === chosen) ?? live.find((s) => s.blocked === "active_session") ?? live[0] ?? null;
}

function AccountTraining({ h }: { h: AccountHandle }) {
  const { store, view } = useTrainingStore(h);
  const { screens, failed, retry } = useScreens();
  const [chosen, setChosen] = useState<string | null>(null);
  const [logging, setLogging] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  /** The live session last on the screen, so its end on another device can be told. */
  const [followed, setFollowed] = useState<string | null>(null);
  const sessions = view.sessions ?? [];
  const shown = shownSession(sessions, chosen);
  const live = shown !== null && isLive(shown.session);
  if (live && followed !== shown.session.id) setFollowed(shown.session.id);
  const gone = followed !== null && !sessions.some((s) => s.session.id === followed) ? followed : null;

  const open = async (id: string) => {
    const failedToOpen = await store.open(id);
    setRefusal(failedToOpen === null ? null : "That session can't be opened without a connection. Try again when you are online.");
    if (failedToOpen === null) { setChosen(id); setFollowed(null); setLogging(false); }
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  if (view.unavailable) return <Notice tone="error" title="This phone's storage can't be read"
    action={{ label: "Try again", onClick: () => { void store.reload(); } }}>
    Training sessions are kept there first, so none can be started until it works. Private browsing can cause this.</Notice>;
  if (view.sessions === null) return null;
  return <section aria-label="Training sessions" className="flex flex-col gap-4">
    <SessionMessages store={store} sessions={sessions} unreadable={view.unreadable} shownId={shown?.session.id ?? null} />
    {refusal && <Notice tone="error" title={refusal} onDismiss={() => setRefusal(null)} />}
    {gone && <EndedElsewhere view={view} id={gone} onOpen={() => { void open(gone); }} onDismiss={() => setFollowed(null)} />}
    {sessions.filter((s) => isLive(s.session) && s !== shown).map(({ session }) => <Notice key={session.id} tone="info"
      title={`${titleText({ kind: session.kind, title: session.details.title })} in progress, started ${timeText(session.startedAt, session.tz)}`}
      action={{ label: "Open it", onClick: () => setChosen(session.id) }}>
      This session is open as well. Open it to go on with it, finish it or discard it.</Notice>)}

    {(shown !== null || logging) && screens === null && (failed
      ? <Notice tone="attention" title="This screen isn't on your phone yet" action={{ label: "Try again", onClick: retry }}>
        What you recorded is safe on this phone. Connect once to load the screen.</Notice>
      : <div className="shell" aria-hidden="true"><div className="surface h-40" /></div>)}
    {shown !== null && screens !== null && <screens.SessionView key={shown.session.id} store={store} held={shown}
      onFinished={() => { setChosen(shown.session.id); setFollowed(null); }}
      onDiscarded={() => { setChosen(null); setFollowed(null); }} onClose={() => setChosen(null)} />}
    {shown !== null && <SendState store={store} held={shown} reached={view.reached} />}

    {shown === null && logging && screens !== null && <screens.RunForm store={store} tz={tz}
      onLogged={() => setLogging(false)} onCancel={() => setLogging(false)} />}
    {shown === null && !logging && <StartCard store={store} tz={tz} onLogRun={() => setLogging(true)} />}
    {!live && <RecentSessions view={view} onOpen={(id) => { void open(id); }} onRetry={() => { void store.sync(true); }} />}
  </section>;
}

/** The session that was on the screen ended on another device. Say which way, when the account knows. */
function EndedElsewhere({ view, id, onOpen, onDismiss }: {
  view: TrainingView; id: string; onOpen: () => void; onDismiss: () => void;
}) {
  const finished = view.recent.some((r) => r.id === id);
  return <Notice tone="info" onDismiss={onDismiss}
    title={finished ? "Your session was finished on your other device" : "Your session was ended on your other device"}
    action={finished ? { label: "See what was recorded", onClick: onOpen } : undefined} />;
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

function StartCard({ store, tz, onLogRun }: { store: TrainingStore; tz: string; onLogRun: () => void }) {
  const schedule = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const planned = plannedOn(parseSchedule(schedule), todayIso());
  const [refusal, setRefusal] = useState<Refusal>(null);
  const start = async (title: string | null) => setRefusal(await store.start("lift", tz, title));
  return <CardFrame as="section" title="Train now"
    meta={planned === null ? "No watch needed" : "Today is a day of your training week"}>
    {planned !== null && <Button variant="primary" size="lg" block onClick={() => { void start(planned); }}>
      <span className="truncate">{`Start ${planned}`}</span></Button>}
    <div className="flex flex-wrap gap-2">
      <Button variant={planned === null ? "primary" : "secondary"} onClick={() => { void start(null); }}>Start lift</Button>
      <Button variant="secondary" onClick={onLogRun}>Log run</Button>
    </div>
    {refusal && <p role="alert" className="m-0 text-caption text-alert">{refusal.message}</p>}
  </CardFrame>;
}
