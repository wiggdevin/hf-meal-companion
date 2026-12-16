"use client";

import { useState, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Field from "@/components/ui/Field";
import { clockText, dayText, kindText, timeInput, timeText, titleText } from "@/lib/training/figures";
import { pastInstantAt } from "@/lib/training/past-instant";
import type { SessionDetails, TrainingSession } from "@/lib/training/schema";
import { activeMs, liveSets, MAX_SESSION_MINUTES } from "@/lib/training/shared";
import { dateInZone } from "@/lib/zoned-time";
import type { Refusal, TrainingStore } from "./store";
import { useElapsed } from "./useClock";

const DAY_SECONDS = MAX_SESSION_MINUTES * 60;

function finishText(session: TrainingSession): string {
  if (session.kind !== "lift") return `You can correct the ${kindText(session.kind).toLowerCase()} afterwards, but not continue it.`;
  const sets = liveSets(session);
  const done = sets.filter((s) => s.done).length;
  const open = sets.length - done;
  return `${done} ${done === 1 ? "set is" : "sets are"} done${open > 0 ? `, and ${open} not done` : ""}. `
    + "You can correct the lift afterwards, but not continue it.";
}

/** The live session: what it is, how long it has run, and pause, finish and discard. */
export default function SessionHeader({ store, session, given, finishDisabled = false, onSaid, onFinished, onDiscarded, children }: {
  store: TrainingStore; session: TrainingSession;
  /** What the person entered for the session itself, and the copy of it they saw. It goes with the finish. */
  given?: { details: Partial<SessionDetails>; baseRev: number };
  finishDisabled?: boolean;
  /** One sentence for a screen reader after a change. */
  onSaid: (text: string) => void;
  onFinished: () => void; onDiscarded: () => void; children?: ReactNode;
}) {
  const [asking, setAsking] = useState<"finish" | "discard" | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const paused = session.status === "paused";
  const seconds = useElapsed((now) => Math.floor(activeMs(session, now) / 1000), paused);
  const noun = kindText(session.kind).toLowerCase();

  async function pause() {
    const failed = await store.change(session.id, () => [{ type: paused ? "resume" : "pause" }]);
    setRefusal(failed);
    if (failed === null) onSaid(paused ? "Resumed." : "Paused.");
  }
  async function finish(at?: string) {
    setAsking(null);
    if (finishDisabled) return;
    const failed = await store.end(session.id, { type: "finish", ...(at ? { at, endGiven: true } : {}), ...given });
    setRefusal(failed);
    if (failed === null) onFinished();
  }
  async function discard() {
    setAsking(null);
    const failed = await store.end(session.id, { type: "discard" });
    setRefusal(failed);
    if (failed === null) onDiscarded();
  }

  return <>
    <CardFrame as="section" tone="ink" title={titleText({ kind: session.kind, title: session.details.title })}
    meta={`${paused ? "Paused" : "In progress"}. Started ${dayText(session.startedAt, session.tz)}, ${timeText(session.startedAt, session.tz)}`}>
    <div className="flex items-baseline gap-2">
      <p role="timer" className="numeral m-0 text-numeral-lg">{clockText(seconds)}</p>
      <span className="text-caption text-muted">{paused ? "active time, paused" : "active time"}</span>
    </div>
    {children}
    {refusal && <p role="alert" className="m-0 text-caption">{refusal.message}</p>}
    {seconds > DAY_SECONDS ? <EndTime session={session} disabled={finishDisabled} onEnd={(at) => { void finish(at); }} />
      : <div className="flex flex-wrap gap-2">
        <Button variant={paused ? "primary" : "secondary"} onClick={() => { void pause(); }}>{paused ? "Resume" : "Pause"}</Button>
        <Button variant="secondary" disabled={finishDisabled} onClick={() => setAsking("finish")}>{`Finish ${noun}`}</Button>
      </div>}
    <div><Button variant="ghost" onClick={() => setAsking("discard")}>{`Discard ${noun}`}</Button></div>
    </CardFrame>
    {/* Beside the card, not in it: a card keeps its layers to itself, so the cards after it would cover the sheet. */}
    <AnimatePresence>
      {asking === "finish" && <ConfirmSheet key="finish" title={`Finish this ${noun}?`} confirmLabel="Finish"
        cancelLabel="Keep going" onConfirm={() => { void finish(); }} onCancel={() => setAsking(null)}>{finishText(session)}</ConfirmSheet>}
      {asking === "discard" && <ConfirmSheet key="discard" title={`Discard this ${noun}?`} confirmLabel="Discard" destructive
        cancelLabel="Keep it" onConfirm={() => { void discard(); }} onCancel={() => setAsking(null)}>
        Nothing of it is kept as a workout. This can&apos;t be undone.</ConfirmSheet>}
    </AnimatePresence>
  </>;
}

/** A session left open for more than a day has to say when it really ended. */
function EndTime({ session, disabled, onEnd }: { session: TrainingSession; disabled: boolean; onEnd: (at: string) => void }) {
  const last = liveSets(session).findLast((s) => s.doneAt !== null)?.doneAt ?? session.startedAt;
  const [day, setDay] = useState(() => dateInZone(new Date(last), session.tz) ?? "");
  const [time, setTime] = useState(() => timeInput(new Date(last), session.tz));
  const end = day && time ? pastInstantAt(day, time, session.tz, new Date()) : null;
  return <div className="flex flex-col gap-3">
    <p className="m-0 text-caption">This has been open for more than a day. Enter when it really ended.</p>
    <div className="flex flex-wrap gap-2">
      <Field id="end-day" label="Day it ended" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <Field id="end-time" label="Time it ended" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
    </div>
    <div><Button variant="primary" disabled={disabled || end === null}
      onClick={() => { if (end) onEnd(end.toISOString()); }}>Finish at this time</Button></div>
  </div>;
}
