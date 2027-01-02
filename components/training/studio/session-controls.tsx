"use client";
import { useRef, useState, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Field from "@/components/ui/Field";
import { clockText, dayText, kindText, timeInput, timeText, titleText } from "@/lib/training/figures";
import { pastInstantAt } from "@/lib/training/past-instant";
import type { SessionDetails, TrainingSession } from "@/lib/training/schema";
import { activeMs, countSets, exerciseKey, liftedOf, liveSets, MAX_SESSION_MINUTES, setCount } from "@/lib/training/shared";
import { dateInZone } from "@/lib/zoned-time";
import type { Refusal, TrainingStore } from "../store";
import { BUSY } from "../sets";
import { BtnRow, Stack } from "../ui";
import { useElapsed } from "../useClock";

export type LiveProps = { store: TrainingStore; session: TrainingSession; onFinished: () => void; onDiscarded: () => void };
/** The tap, or the last thing recorded since in another tab: a pause or an end never begins before what was already done. */
const notBefore = (s: TrainingSession, tapped: string) => {
  const now = Date.now();
  return new Date(Math.max(Date.parse(tapped), ...s.history.map(({ op }) => Date.parse(op.at)).filter((t) => t <= now))).toISOString();
};
type Given = { details: Partial<SessionDetails>; baseRev: number };

export function finishText(s: TrainingSession): string {
  if (s.kind !== "lift") return `You can correct the ${kindText(s.kind).toLowerCase()} afterwards, but not continue it.`;
  const lifts = liftedOf(s), done = countSets(lifts), begun = new Set(lifts.map((x) => exerciseKey(x.exercise))), undone = liveSets(s).filter((x) => !x.done);
  // An exercise nobody began holds one waiting set, however many are planned: it is counted as an exercise, not as a set.
  const open = [...begun].reduce((n, key) => n + setCount(undone.filter((x) => exerciseKey(x.exercise) === key)), 0);
  const waiting = new Set(undone.map((x) => exerciseKey(x.exercise)).filter((key) => !begun.has(key))).size;
  const left = [open > 0 && `${open} not done`, waiting > 0 && `${waiting} ${waiting === 1 ? "exercise" : "exercises"} not started`].filter(Boolean).join(" and ");
  return `${done} ${done === 1 ? "set is" : "sets are"} done${left && `, ${left}`}. `
    + "You can correct the lift afterwards, but not continue it.";
}
/** Pause, finish and discard of one live session, with their questions. Shared by the lift bar and the run/ride card. */
export function useSessionControls({ store: base, session, onFinished, onDiscarded, given, finishDisabled = false, onSaid }: LiveProps & {
  given?: Given; finishDisabled?: boolean; onSaid: (t: string) => void;
}) {
  const [asking, setAsking] = useState<"finish" | "discard" | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const paused = session.status === "paused"; const noun = kindText(session.kind).toLowerCase();
  // Every write made on this screen goes through here, so it is never paused or ended over one that has yet to be stored or has just failed.
  const inFlight = useRef(new Set<Promise<Refusal>>());
  const [writing, setWriting] = useState(false);
  // From the tap on Pause or Finish until that is stored, nothing else is taken: it would come after the end and be dropped.
  const closing = useRef(false);
  const [held, setHeld] = useState(false);
  const store: TrainingStore = { ...base, change: async (...args) => {
    if (closing.current) return { code: "closing", message: `Not saved: the ${noun} was being paused or finished. Try again.` };
    const write = base.change(...args); inFlight.current.add(write); setWriting(true);
    try {
      const failed = await write;
      // The reason is on the page, behind this question: let it be read first.
      if (failed) setAsking((a) => (a === "finish" ? null : a));
      return failed;
    } finally { inFlight.current.delete(write); setWriting(inFlight.current.size > 0); }
  } };
  const afterWrites = async (work: (tapped: string) => Promise<void>, unsaved: () => void) => {
    if (closing.current) return;
    const tapped = new Date().toISOString(); closing.current = true; setHeld(true);
    try { if ((await Promise.all(inFlight.current)).every((failed) => failed === null)) await work(tapped); else unsaved(); }
    finally { closing.current = false; setHeld(false); }
  };
  const pause = () => afterWrites(async (tapped) => {
    const failed = await base.change(session.id, (s) => [{ type: paused ? "resume" : "pause", at: notBefore(s, tapped) }]);
    setRefusal(failed); if (!failed) onSaid(paused ? "Resumed." : "Paused.");
  }, () => setRefusal({ code: "unsaved", message: `Not ${paused ? "resumed" : "paused"}: your last change could not be saved.` }));
  const finish = async (endedAt?: string) => {
    if (finishDisabled) { setAsking(null); return; }
    await afterWrites(async (tapped) => {
      const failed = await base.end(session.id, (s) => ({ type: "finish", ...(endedAt ? { at: endedAt, endGiven: true } : { at: notBefore(s, tapped) }), ...given }));
      setAsking(null); setRefusal(failed); if (!failed) onFinished();
    }, () => setAsking(null));
  };
  const discard = async () => {
    setAsking(null); const failed = await base.end(session.id, { type: "discard" });
    setRefusal(failed); if (!failed) onDiscarded();
  };
  const sheets = <AnimatePresence>
    {asking === "finish" && <ConfirmSheet key="finish" title={`Finish this ${noun}?`} confirmLabel="Finish" cancelLabel="Keep going"
      busy={held} onConfirm={() => { void finish(); }} onCancel={() => setAsking(null)}>
      {writing ? "Saving your last change\u2026" : finishText(session)}</ConfirmSheet>}
    {asking === "discard" && <ConfirmSheet key="discard" title={`Discard this ${noun}?`} confirmLabel="Discard" destructive
      cancelLabel="Keep it" onConfirm={() => { void discard(); }} onCancel={() => setAsking(null)}>
      Nothing of it is kept as a workout. This can&apos;t be undone.</ConfirmSheet>}</AnimatePresence>;
  return { store, paused, held, noun, refusal, sheets, ask: (what: "finish" | "discard") => { if (!closing.current) setAsking(what); },
    pause: () => { void pause(); }, finishAt: (at: string) => { void finish(at); } };
}
type Controls = ReturnType<typeof useSessionControls>;
const useActiveSeconds = (session: TrainingSession) =>
  useElapsed((now) => Math.floor(activeMs(session, now) / 1000), session.status === "paused");
export const DiscardButton = ({ controls: c }: { controls: Controls }) =>
  <div><Button variant="ghost" onClick={() => c.ask("discard")}>{`Discard ${c.noun}`}</Button></div>;

/** The lift's one-line header: what it is, active time, Pause and Finish. Discard sits at the end of the screen. */
export function LiftBar({ session, controls: c }: { session: TrainingSession; controls: Controls }) {
  const seconds = useActiveSeconds(session); const tooLong = seconds > MAX_SESSION_MINUTES * 60;
  return <header className="lift-bar">
    <div className="flex min-w-0 flex-1 flex-col">
      <h1 className="m-0 truncate text-caption font-semibold text-charcoal">{titleText({ kind: session.kind, title: session.details.title })}</h1>
      <div className="flex items-baseline gap-1.5"><p role="timer" aria-label={c.paused ? "Active time, paused" : "Active time"} className="numeral m-0 text-numeral-md">{clockText(seconds)}</p>
        <span className="text-tiny text-muted">{c.paused ? "paused" : "active"}</span></div></div>
    {!tooLong && <><Button variant={c.paused ? "primary" : "secondary"} {...(c.held ? BUSY : {})} onClick={c.pause}>{c.paused ? "Resume" : "Pause"}</Button>
      <Button variant="secondary" {...(c.held ? BUSY : {})} onClick={() => c.ask("finish")}>Finish lift</Button></>}
    {tooLong && <div className="basis-full"><EndTime session={session} held={c.held} onEnd={c.finishAt} /></div>}
    {c.refusal && <p role="alert" className="m-0 basis-full text-caption">{c.refusal.message}</p>}
  </header>;
}

/** Header card of a live run or ride, with its own fields inside. */
export function SessionHeader({ children, ...p }: Parameters<typeof useSessionControls>[0] & { children?: ReactNode }) {
  const { session, finishDisabled = false } = p;
  const c = useSessionControls(p); const seconds = useActiveSeconds(session);
  return <>
    <CardFrame as="section" tone="ink" title={titleText({ kind: session.kind, title: session.details.title })}
      meta={`${c.paused ? "Paused" : "In progress"}. Started ${dayText(session.startedAt, session.tz)}, ${timeText(session.startedAt, session.tz)}`}>
      <div className="flex items-baseline gap-2">
        <p role="timer" className="numeral m-0 text-numeral-lg">{clockText(seconds)}</p>
        <span className="text-caption text-muted">{c.paused ? "active time, paused" : "active time"}</span></div>
      <Held held={c.held}>{children}</Held>{c.refusal && <p role="alert" className="m-0 text-caption">{c.refusal.message}</p>}
      {seconds > MAX_SESSION_MINUTES * 60 ? <EndTime session={session} disabled={finishDisabled} held={c.held} onEnd={c.finishAt} />
        : <BtnRow><Button variant={c.paused ? "primary" : "secondary"} {...(c.held ? BUSY : {})} onClick={c.pause}>{c.paused ? "Resume" : "Pause"}</Button>
          <Button variant="secondary" disabled={finishDisabled} {...(c.held ? BUSY : {})} onClick={() => c.ask("finish")}>{`Finish ${c.noun}`}</Button></BtnRow>}
      <DiscardButton controls={c} /></CardFrame>{c.sheets}</>;
}
/** Fields that go with the end take no more typing while it is being stored: it would be dropped. */
const Held = ({ held, children }: { held: boolean; children: ReactNode }) => <fieldset disabled={held} className="contents">{children}</fieldset>;
function EndTime({ session, disabled = false, held, onEnd }: { session: TrainingSession; disabled?: boolean; held: boolean; onEnd: (at: string) => void }) {
  // The set done last: sets that waited in a plan stand in its order, not in the order they were done.
  const last = liveSets(session).reduce((at, s) => (s.doneAt !== null && Date.parse(s.doneAt) > Date.parse(at) ? s.doneAt : at), session.startedAt);
  const [day, setDay] = useState(() => dateInZone(new Date(last), session.tz) ?? "");
  const [time, setTime] = useState(() => timeInput(new Date(last), session.tz));
  const end = day && time ? pastInstantAt(day, time, session.tz, new Date(), new Date(last), new Date(session.startedAt)) : null;
  return <Stack>
    <p className="m-0 text-caption">This has been open for more than a day. Enter when it really ended.</p>
    <Held held={held}><BtnRow>
      <Field id="end-day" label="Day it ended" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <Field id="end-time" label="Time it ended" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></BtnRow></Held>
    <div><Button variant="primary" disabled={disabled || held || !end}
      onClick={() => { if (end) onEnd(end.toISOString()); }}>Finish at this time</Button></div>
  </Stack>;
}
