"use client";

import { localIsoDate } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Tag from "@/components/ui/Tag";
import type { ChallengeMetricKind, SocialChallengeView } from "@/lib/social/types";

export const METRICS: Record<ChallengeMetricKind, { label: string; one: string; many: string }> = {
  sessions: { label: "Workouts", one: "workout", many: "workouts" },
  consistency_learning: { label: "Active days", one: "active day", many: "active days" },
  distance_km: { label: "Distance (km)", one: "km", many: "km" },
};
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

/** One challenge of a club: its dates, and for who is in it what they did so far. Their count is theirs alone until they show it. */
export default function ChallengeRow({ challenge: ch, canJoin, busy, onToggle, onShowCount, onSeeCount }: {
  challenge: SocialChallengeView; canJoin: boolean; busy: boolean; onToggle: () => void;
  onShowCount: (shown: boolean) => void;
  /** Goes to where the counts are, when this row has none. */
  onSeeCount?: () => void;
}) {
  const { count, target } = ch, { label, one, many } = METRICS[ch.metricKind], today = localIsoDate(0);
  const amount = (n: number) => `${n} ${n === 1 ? one : many}`;
  const reached = count !== undefined && target !== null && count.done >= target;
  const showOrHide = count?.shown ? "Hide my count" : "Show my count";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="text-caption font-medium text-charcoal">{ch.title}</span>
          <span className="text-tiny text-muted">
            {target === null ? label : `Goal: ${amount(target)}`} · {day(ch.startsOn)} to {day(ch.endsOn)}
            {today < ch.startsOn ? " · Not started" : today > ch.endsOn ? " · Ended" : ""} · {ch.participantCount} joined
          </span>
        </div>
        <Button variant={ch.joined ? "secondary" : "tertiary"} size="sm" aria-label={`${ch.joined ? "Leave" : "Join"} challenge ${ch.title}`}
          disabled={!canJoin || busy} onClick={onToggle}>{ch.joined ? "Leave" : "Join"}</Button>
      </div>
      {ch.joined && !count && onSeeCount && (
        <Button variant="ghost" size="sm" className="self-start" aria-label={`See your count in ${ch.title}`} onClick={onSeeCount}>See your count</Button>
      )}
      {ch.joined && count && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-caption text-charcoal">You: {target === null ? amount(count.done) : `${count.done} of ${amount(target)}`}</span>
            {reached && <Tag tone="sage">Goal reached</Tag>}
          </div>
          {target !== null && (
            <div className="h-2 overflow-hidden rounded-full bg-fog" role="progressbar" aria-label={`Your count in ${ch.title}`}
              aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(count.done, target)} aria-valuetext={`${count.done} of ${amount(target)}`}>
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (count.done / target) * 100)}%` }} />
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <span className="text-tiny text-muted">
              {count.shown ? "The others in this challenge see your count." : "Only you see your count."}
            </span>
            {/* Not `disabled` while it is saved: that takes the keyboard away from the button. */}
            <Button variant="tertiary" size="sm" className="shrink-0" aria-label={`${showOrHide} in ${ch.title}`}
              aria-disabled={busy || undefined} onClick={() => { if (!busy) onShowCount(!count.shown); }}>{showOrHide}</Button>
          </div>
          {count.others.length > 0 && (
            <Disclosure title="Others in this challenge" count={count.others.length}>
              <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={`Counts in ${ch.title}`}>
                {count.others.map((o) => (
                  <li key={o.publicProfileId} className="flex justify-between gap-3 text-caption text-charcoal">
                    <span className="min-w-0 truncate">{o.displayName} <span className="text-muted">@{o.handle}</span></span>
                    <span className="shrink-0">{amount(o.done)}</span>
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
        </div>
      )}
    </div>
  );
}
