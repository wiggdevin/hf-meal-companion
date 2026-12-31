"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AccountHandle } from "@/lib/device/account";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import { localIsoDate } from "@/lib/settings/date";
import { preferredDistance } from "@/components/training/ui";
import { liftLines, liftTotals } from "@/lib/training/day-brief";
import { distanceText, titleText } from "@/lib/training/figures";
import { readRecord } from "@/lib/training/prior-client";
import type { TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs, isRefusedSession } from "@/lib/training/shared";
import { nextCard, workoutOf, type Calendar } from "@/lib/training/week-calendar";
import { unitsOf } from "../HistoryButton";
import { away, dayName } from "../week/WeekView";

type Props = { h: AccountHandle; held: LocalTrainingSession; sessions: readonly LocalTrainingSession[]; recent: readonly TrainingSummary[];
  c: Calendar;
  /** The session ended just now, on this screen: the page moves here. Reopened from history, it stays put. */
  arrived: boolean; onClose: () => void };
const SHOWN = 3;
/** The first thing after a session that ended today: what was done, how it compares, and which session is next. */
export default function FinishMoment(props: Props) {
  const { session } = props.held;
  if (isRefusedSession(props.held) || session.status !== "finished" || session.endedAt === null
    || localIsoDate(new Date(session.endedAt)) !== props.c.today) return null;
  return <Moment {...props} endedAt={session.endedAt} />;
}
function Moment({ h, held, sessions, recent, c, arrived, onClose, endedAt }: Props & { endedAt: string }) {
  const session = held.session; const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (arrived) heading.current?.focus(); }, [arrived]);
  const lift = session.kind === "lift";
  const totals = lift ? liftTotals(session) : null;
  const lines = useMemo(() => (lift ? liftLines(session, sessions, recent) : []), [lift, session, sessions, recent]);
  const gains = lines.filter((l) => l.up).length;
  const ms = activeMs(session, new Date(endedAt));
  // Today's own session comes next while it is open: after another activity, or a lift that ran past midnight.
  const { planned, met } = workoutOf(c, c.today), next = nextCard(c, c.today);
  const after = planned && !met ? { name: planned.name, when: "today" } : next && { name: next.title, when: away(next.date, c.today).toLowerCase() || dayName(next.date, c.today) };
  const figures: [string, string][] = [ms < 60_000 ? [String(Math.round(ms / 1000)), "sec"] : [String(Math.round(ms / 60_000)), "min"],
    ...(totals ? [[String(totals.sets), totals.sets === 1 ? "set" : "sets"] as [string, string]] : []),
    ...(totals?.volume ? [[totals.volume, "lifted"] as [string, string]] : []),
    ...(!lift && session.details.distanceM !== null ? [[distanceText(session.details.distanceM, preferredDistance(h)), "covered"] as [string, string]] : [])];
  return <section aria-label="Session finished" className="day-card finish-card">
    <div className="flex items-center gap-3"><p className="train-mono-overline m-0 min-w-0 flex-1">{`${titleText({ kind: session.kind, title: session.details.title })} · done`}</p>
      <Button variant="secondary" size="sm" onClick={onClose}>Done</Button></div>
    <div><h2 ref={heading} tabIndex={-1} className="finish-title m-0 outline-none">{gains > 0 ? `Stronger on ${gains === 1 ? lines.find((l) => l.up)!.exercise : `${gains} lifts`}` : "That's in the bank"}</h2><RecordLine h={h} held={held} sessions={sessions} /></div>
    <ul className="finish-figures">{figures.map(([n, unit]) => <li key={unit}><strong>{n}</strong><span>{unit}</span></li>)}</ul>
    {lines.length > 0 && <ul className="finish-lines">{lines.slice(0, SHOWN).map((l) => <li key={l.key}>
      <span className="min-w-0 flex-1 break-words">{l.exercise}</span>
      <span className="finish-best"><strong>{l.best}</strong>{l.change && <span data-up={l.up || undefined}>{l.change}</span>}</span></li>)}
      {lines.length > SHOWN && <li>{`And ${lines.length - SHOWN} more below`}</li>}</ul>}
    {after && <p className="day-note m-0">{`Next: ${after.name}, ${after.when}.`}</p>}
  </section>;
}
/** The account is asked once it holds every finished session of this phone, because one that still waits here could be the better one, and
 *  again after a correction: until that is answered nothing is said. */
function RecordLine({ h, held, sessions }: Pick<Props, "h" | "held" | "sessions">) {
  const { id, rev, kind } = held.session, [got, setGot] = useState<{ rev: number; line: string | null } | null>(null);
  const sent = kind !== "ride" && sessions.every((x) => x.sync === "synced" || x.session.status !== "finished" || isRefusedSession(x));
  const line = sent && got?.rev === rev ? got.line : null;
  useEffect(() => {
    if (!sent) return; let live = true;
    readRecord(h, unitsOf(h), id).then((next) => { if (live) setGot({ rev, line: next }); }, () => undefined);
    return () => { live = false; };
  }, [h, id, rev, sent]);
  return <AutoHeight><p role="status" className={line ? "day-note m-0 pt-2" : "sr-only"}>{line}</p></AutoHeight>;
}
