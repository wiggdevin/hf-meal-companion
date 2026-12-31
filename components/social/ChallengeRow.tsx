"use client";

import { useEffect, useState } from "react";
import { getChallengeCounts, localIsoDate, socialErrMsg } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import type { ChallengeCount, ChallengeMetricKind, SocialChallengeView } from "@/lib/social/types";

export const METRICS: Record<ChallengeMetricKind, { label: string; one: string; many: string }> = {
  sessions: { label: "Workouts", one: "workout", many: "workouts" },
  consistency_learning: { label: "Active days", one: "active day", many: "active days" },
  distance_km: { label: "Distance (km)", one: "km", many: "km" },
};
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const amount = (kind: ChallengeMetricKind, n: number) => `${n} ${n === 1 ? METRICS[kind].one : METRICS[kind].many}`;
/** What the viewer has to know about who sees their count. Null: a change was not answered, so it says the careful thing. */
const whoSees = (shown: boolean | null) => shown === null ? "That may not have been saved. The others may see your count."
  : shown ? "The others in this challenge see your count and your name."
    : "Only you see your count. If you show it, everyone in this challenge sees it with your name, also who joins later.";

/** The counts that others show. They are read when someone opens the list. */
function OthersCounts({ challenge: ch }: { challenge: SocialChallengeView }) {
  const [read, setRead] = useState<{ counts: ChallengeCount[]; more: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    getChallengeCounts(ch.id).then((r) => { if (live) { setRead(r); setError(null); } })
      .catch((c) => { if (live) setError(socialErrMsg(c, "Could not load the counts.")); });
    return () => { live = false; };
  }, [ch.id, attempt]);
  if (error) return <Notice tone="error" title={error} action={{ label: "Try again", onClick: () => { setError(null); setAttempt((n) => n + 1); } }} />;
  if (!read) return <p className="m-0 text-caption text-muted" role="status">Loading the counts…</p>;
  if (!read.counts.length) return <p className="m-0 text-caption text-graphite">Nobody shows a count right now.</p>;
  return <>
    <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={`Counts in ${ch.title}`}>
      {read.counts.map((o) => (
        <li key={o.publicProfileId} className="flex justify-between gap-3 text-caption text-charcoal">
          <span className="min-w-0 truncate">{o.displayName} <span className="text-muted">@{o.handle}</span></span>
          <span className="shrink-0">{amount(ch.metricKind, o.done)}</span>
        </li>
      ))}
    </ul>
    {read.more && <p className="m-0 pt-1 text-tiny text-muted">These are the first 30 people who joined.</p>}
  </>;
}

/** One challenge of a club: its dates, and for who is in it what they did so far. Their count is theirs alone until they show it. */
export default function ChallengeRow({ challenge: ch, canJoin, busy, onToggle, onShowCount, onSeeCount, onReport }: {
  challenge: SocialChallengeView; canJoin: boolean; busy: boolean; onToggle: () => void;
  onShowCount: (shown: boolean) => void;
  /** Goes to the page of the club, where the counts are. Without it, this row stands there. */
  onSeeCount?: () => void;
  onReport?: () => void;
}) {
  const { done, shown, othersShown = 0 } = ch, target = ch.target ?? null, today = localIsoDate(0);
  const showOrHide = shown === false ? "Show my count" : "Hide my count";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="break-words text-caption font-medium text-charcoal">{ch.title}</span>
          <span className="text-tiny text-muted">
            {target === null ? METRICS[ch.metricKind].label : `Goal: ${amount(ch.metricKind, target)}`} · {day(ch.startsOn)} to {day(ch.endsOn)}
            {today < ch.startsOn ? " · Not started" : today > ch.endsOn ? " · Ended" : ""} · {ch.participantCount} joined
          </span>
        </div>
        <Button variant={ch.joined ? "secondary" : "tertiary"} size="sm" aria-label={`${ch.joined ? "Leave" : "Join"} challenge ${ch.title}`}
          disabled={!canJoin || busy} onClick={onToggle}>{ch.joined ? "Leave" : "Join"}</Button>
      </div>
      {ch.joined && (onSeeCount ? (
        <Button variant="ghost" size="sm" className="self-start" aria-label={`See your count in ${ch.title}`} onClick={onSeeCount}>See your count</Button>
      ) : shown !== undefined && <>
        {done === null && <p className="m-0 text-caption text-graphite">Your workouts could not be counted right now. Open the club again later.</p>}
        {typeof done === "number" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-caption text-charcoal">You: {target === null ? amount(ch.metricKind, done) : `${done} of ${amount(ch.metricKind, target)}`}</span>
            {target !== null && done >= target && <Tag tone="sage">Goal reached</Tag>}
          </div>
        )}
        {typeof done === "number" && target !== null && (
          <div className="h-2 overflow-hidden rounded-full bg-fog" role="progressbar" aria-label={`Your count in ${ch.title}`}
            aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(done, target)} aria-valuetext={`${done} of ${amount(ch.metricKind, target)}`}>
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (done / target) * 100)}%` }} />
          </div>
        )}
        <p className="m-0 text-tiny text-muted" aria-live="polite">{whoSees(shown)}</p>
        {/* Not `disabled` while it is saved: that takes the keyboard away from the button. */}
        <Button variant="tertiary" size="sm" className="self-start" aria-label={`${showOrHide} in ${ch.title}`}
          aria-disabled={busy || undefined} onClick={() => { if (!busy) onShowCount(shown === false); }}>{showOrHide}</Button>
        {othersShown > 0 && done !== undefined && (
          <Disclosure title="Counts the others show" count={othersShown} keepMounted={false}><OthersCounts key={othersShown} challenge={ch} /></Disclosure>
        )}
      </>)}
      {onReport && <Button variant="ghost" size="sm" className="self-start" aria-label={`Report challenge ${ch.title}`} onClick={onReport}>Report</Button>}
    </div>
  );
}
