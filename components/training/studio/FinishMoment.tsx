"use client";
import { useMemo } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { localIsoDate, todayIso } from "@/lib/settings/date";
import { preferredDistance } from "@/components/training/ui";
import { useRecovery } from "@/components/training/useFoodToday";
import { foodMoved, liftLines, liftTotals, SHORT_NIGHT_MIN, sleepText, workoutAfter } from "@/lib/training/day-brief";
import { distanceText, titleText } from "@/lib/training/figures";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { activeMs } from "@/lib/training/shared";
import { loadStore } from "@/lib/store";
import { resolveDay } from "@/lib/resolve";

type Props = { h: AccountHandle; held: LocalTrainingSession; sessions: readonly LocalTrainingSession[]; program: ProgramDoc | null };
/** The first thing after a session that ended today: what was done, how it compares, and what it means for food and rest. */
export default function FinishMoment(props: Props) {
  const { session } = props.held;
  if (session.status !== "finished" || session.endedAt === null || localIsoDate(new Date(session.endedAt)) !== todayIso()) return null;
  return <Moment {...props} endedAt={session.endedAt} />;
}
function Moment({ h, held, sessions, program, endedAt }: Props & { endedAt: string }) {
  const session = held.recorded; const today = todayIso();
  const lift = session.kind === "lift";
  const totals = lift ? liftTotals(session) : null;
  const lines = useMemo(() => (lift ? liftLines(session, sessions) : []), [lift, session, sessions]);
  const gains = lines.filter((l) => l.up).length;
  const minutes = Math.max(1, Math.round(activeMs(session, new Date(endedAt)) / 60_000));
  const after = workoutAfter(program, today);
  const figures: [string, string][] = [[String(minutes), "min"],
    ...(totals ? [[String(totals.sets), totals.sets === 1 ? "set" : "sets"] as [string, string]] : []),
    ...(totals?.volume ? [[totals.volume, "lifted"] as [string, string]] : []),
    ...(!lift && session.details.distanceM !== null ? [[distanceText(session.details.distanceM, preferredDistance(h)), "covered"] as [string, string]] : [])];
  return <section aria-label="Session finished" className="day-card finish-card">
    <p className="train-mono-overline m-0">{`${titleText({ kind: session.kind, title: session.details.title })} · done`}</p>
    <h2 className="finish-title m-0">{gains > 0 ? `Stronger on ${gains === 1 ? lines.find((l) => l.up)!.exercise : `${gains} lifts`}` : "That's in the bank"}</h2>
    <ul className="finish-figures">{figures.map(([n, unit]) => <li key={unit}><strong>{n}</strong><span>{unit}</span></li>)}</ul>
    {lines.length > 0 && <ul className="finish-lines">{lines.map((l) => <li key={l.exercise}>
      <span className="min-w-0 flex-1 break-words">{l.exercise}</span>
      <span className="finish-best"><strong>{l.best}</strong>{l.change && <span data-up={l.up || undefined}>{l.change}</span>}</span></li>)}</ul>}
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
