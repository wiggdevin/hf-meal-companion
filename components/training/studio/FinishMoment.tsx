"use client";
import { useEffect, useMemo, useRef } from "react";
import { workoutAfter, workoutOn } from "@/lib/training/active-program";
import type { AccountHandle } from "@/lib/device/account";
import Button from "@/components/ui/Button";
import { localIsoDate } from "@/lib/settings/date";
import { preferredDistance } from "@/components/training/ui";
import { finishedOn, liftLines, liftTotals, todaysWorkout } from "@/lib/training/day-brief";
import { distanceText, titleText } from "@/lib/training/figures";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { TrainingSummary } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs, isRefusedSession } from "@/lib/training/shared";

type Props = { h: AccountHandle; held: LocalTrainingSession; sessions: readonly LocalTrainingSession[]; recent: readonly TrainingSummary[];
  program: ProgramDoc | null; planned: string | null; today: string;
  /** The session ended just now, on this screen: the page moves here. Reopened from history, it stays put. */
  arrived: boolean; onClose: () => void };
const SHOWN = 3;
/** The first thing after a session that ended today: what was done, how it compares, and which session is next. */
export default function FinishMoment(props: Props) {
  const { session } = props.held;
  if (isRefusedSession(props.held) || session.status !== "finished" || session.endedAt === null
    || localIsoDate(new Date(session.endedAt)) !== props.today) return null;
  return <Moment {...props} endedAt={session.endedAt} />;
}
function Moment({ h, held, sessions, recent, program, planned, today, arrived, onClose, endedAt }: Props & { endedAt: string }) {
  const session = held.session; const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (arrived) heading.current?.focus(); }, [arrived]);
  const lift = session.kind === "lift";
  const totals = lift ? liftTotals(session) : null;
  const lines = useMemo(() => (lift ? liftLines(session, sessions, recent) : []), [lift, session, sessions, recent]);
  const gains = lines.filter((l) => l.up).length;
  const ms = activeMs(session, new Date(endedAt));
  // Today's own session comes next while it is open: after another activity, or a lift that ran past midnight.
  const day = todaysWorkout(workoutOn(program, planned, today), finishedOn(today, sessions, recent));
  const after = day.planned && !day.met ? { name: day.planned.name, when: "today" } : workoutAfter(program, today);
  const figures: [string, string][] = [ms < 60_000 ? [String(Math.round(ms / 1000)), "sec"] : [String(Math.round(ms / 60_000)), "min"],
    ...(totals ? [[String(totals.sets), totals.sets === 1 ? "set" : "sets"] as [string, string]] : []),
    ...(totals?.volume ? [[totals.volume, "lifted"] as [string, string]] : []),
    ...(!lift && session.details.distanceM !== null ? [[distanceText(session.details.distanceM, preferredDistance(h)), "covered"] as [string, string]] : [])];
  return <section aria-label="Session finished" className="day-card finish-card">
    <div className="flex items-center gap-3"><p className="train-mono-overline m-0 min-w-0 flex-1">{`${titleText({ kind: session.kind, title: session.details.title })} · done`}</p>
      <Button variant="secondary" size="sm" onClick={onClose}>Done</Button></div>
    <h2 ref={heading} tabIndex={-1} className="finish-title m-0 outline-none">{gains > 0 ? `Stronger on ${gains === 1 ? lines.find((l) => l.up)!.exercise : `${gains} lifts`}` : "That's in the bank"}</h2>
    <ul className="finish-figures">{figures.map(([n, unit]) => <li key={unit}><strong>{n}</strong><span>{unit}</span></li>)}</ul>
    {lines.length > 0 && <ul className="finish-lines">{lines.slice(0, SHOWN).map((l) => <li key={l.key}>
      <span className="min-w-0 flex-1 break-words">{l.exercise}</span>
      <span className="finish-best"><strong>{l.best}</strong>{l.change && <span data-up={l.up || undefined}>{l.change}</span>}</span></li>)}
      {lines.length > SHOWN && <li>{`And ${lines.length - SHOWN} more below`}</li>}</ul>}
    {after && <p className="day-note m-0">{`Next: ${after.name}, ${after.when}.`}</p>}
  </section>;
}
