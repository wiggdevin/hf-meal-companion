"use client";
import { useEffect, useMemo, useRef } from "react";
import type { AccountHandle } from "@/lib/device/account";
import Button from "@/components/ui/Button";
import { localDateOf } from "@/lib/health/daily";
import { localIsoDate } from "@/lib/settings/date";
import { preferredDistance } from "@/components/training/ui";
import { useRecovery } from "@/components/training/useFoodToday";
import { foodMoved, liftLines, liftTotals, SHORT_NIGHT_MIN, sleepText, workoutAfter, workoutOn } from "@/lib/training/day-brief";
import { distanceText, titleText } from "@/lib/training/figures";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs, isRefusedSession } from "@/lib/training/shared";
import { loadStore } from "@/lib/store";
import { resolveDay } from "@/lib/resolve";

type Props = { h: AccountHandle; held: LocalTrainingSession; sessions: readonly LocalTrainingSession[]; program: ProgramDoc | null; today: string;
  /** The session ended just now, on this screen: the page moves here. Reopened from history, it stays put. */
  arrived: boolean; onClose: () => void };
const SHOWN = 3;
/** The first thing after a session that ended today: what was done, how it compares, and what it means for food and rest. */
export default function FinishMoment(props: Props) {
  const { session } = props.held;
  if (isRefusedSession(props.held) || session.status !== "finished" || session.endedAt === null
    || localIsoDate(new Date(session.endedAt)) !== props.today) return null;
  return <Moment {...props} endedAt={session.endedAt} />;
}
function Moment({ h, held, sessions, program, today, arrived, onClose, endedAt }: Props & { endedAt: string }) {
  const session = held.session; const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (arrived) heading.current?.focus(); }, [arrived]);
  const lift = session.kind === "lift";
  const totals = lift ? liftTotals(session) : null;
  const lines = useMemo(() => (lift ? liftLines(session, sessions) : []), [lift, session, sessions]);
  const gains = lines.filter((l) => l.up).length;
  const ms = activeMs(session, new Date(endedAt));
  // A lift that ran past midnight belongs to yesterday, so what comes next may be today's.
  const todays = localDateOf(session.startedAt, session.tz) < today ? workoutOn(program, null, today) : null;
  const after = todays ? { name: todays.name, when: "today" } : workoutAfter(program, today);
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
    {resolveDay(loadStore(), today).targets !== null && <Food h={h} today={today} synced={held.sync === "synced"} />}
    {after && <p className="day-note m-0">{`Next: ${after.name}, ${after.when}.`}</p>}
  </section>;
}
function Food({ h, today, synced }: { h: AccountHandle; today: string; synced: boolean }) {
  const { sleep, dynamic } = useRecovery(h, today, String(synced));
  const moved = synced ? foodMoved(dynamic) : null;
  return <>{moved && <p className="day-note m-0">{moved}</p>}
    {sleep !== null && sleep < SHORT_NIGHT_MIN && <p className="day-note m-0">{`You slept ${sleepText(sleep)} last night. An early night will help you recover.`}</p>}</>;
}
