"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AccountHandle } from "@/lib/device/account";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { localIsoDate } from "@/lib/settings/date";
import { preferredDistance } from "@/components/training/ui";
import { gainText, liftLines, liftTotals } from "@/lib/training/day-brief";
import { distanceText, titleText } from "@/lib/training/figures";
import {
  detectMilestone, dismissMilestone, markMilestoneShown, patchMilestonePrefs, readMilestonePrefs,
  type MilestoneFrequency, type MilestonePrefs,
} from "@/lib/training/milestones";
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
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const formatHour = (h: number) => `${String(h).padStart(2, "0")}:00`;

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
  const ms = activeMs(session, new Date(endedAt));
  // Today's own session comes next while it is open: after another activity, or a lift that ran past midnight.
  const { planned, met } = workoutOf(c, c.today), next = nextCard(c, c.today);
  const after = planned && !met ? { name: planned.name, when: "today" } : next && { name: next.title, when: away(next.date, c.today).toLowerCase() || dayName(next.date, c.today) };
  const figures: [string, string][] = [ms < 60_000 ? [String(Math.round(ms / 1000)), "sec"] : [String(Math.round(ms / 60_000)), "min"],
    ...(totals ? [[String(totals.sets), totals.sets === 1 ? "set" : "sets"] as [string, string]] : []),
    ...(totals?.volume ? [[totals.volume, "lifted"] as [string, string]] : []),
    ...(!lift && session.details.distanceM !== null ? [[distanceText(session.details.distanceM, preferredDistance(h)), "covered"] as [string, string]] : [])];

  const [milestonePrefs, setMilestonePrefs] = useState<MilestonePrefs>(() => readMilestonePrefs(h));
  const [prefError, setPrefError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [minuteTick, setMinuteTick] = useState(0);
  // Keep quiet-hours evaluation fresh while the finish card stays open.
  useEffect(() => {
    const id = window.setInterval(() => setMinuteTick((t) => t + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);
  // Wait for history sync before awarding "First workout" so returning users on a fresh device do not get a false first-workout card.
  const historyReady = recent.length > 0 || held.sync === "synced";
  const milestone = useMemo(() => {
    void minuteTick;
    if (!arrived || !historyReady) return null;
    return detectMilestone(sessions, recent, milestonePrefs, new Date());
  }, [arrived, historyReady, sessions, recent, milestonePrefs, minuteTick]);
  const recordedId = useRef<string | null>(null);
  useEffect(() => {
    if (!milestone || recordedId.current === milestone.id) return;
    recordedId.current = milestone.id;
    // Record today's display for weekly cadence without immediately hiding the card already shown in this visit.
    markMilestoneShown(h, c.today);
  }, [h, c.today, milestone]);

  const updateMilestonePrefs = (patch: Partial<MilestonePrefs>) => {
    const saved = patchMilestonePrefs(h, patch);
    if (saved) {
      setMilestonePrefs(saved);
      setPrefError(null);
    } else {
      setPrefError("Couldn’t save milestone settings on this device.");
    }
  };
  const copyDraft = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Copied draft — paste in Community when ready.");
    } catch {
      setCopyStatus("Couldn’t copy automatically — select the preview text above.");
    }
  };

  return <section aria-label="Session finished" className="day-card finish-card">
    <div className="flex items-center gap-3"><p className="train-mono-overline m-0 min-w-0 flex-1">{`${titleText({ kind: session.kind, title: session.details.title })} · done`}</p>
      <Button variant="secondary" size="sm" onClick={onClose}>Done</Button></div>
    <div><h2 ref={heading} tabIndex={-1} className="finish-title m-0 outline-none">{gainText(lines)}</h2><RecordLine h={h} held={held} sessions={sessions} /></div>
    <ul className="finish-figures">{figures.map(([n, unit]) => <li key={unit}><strong>{n}</strong><span>{unit}</span></li>)}</ul>
    {lines.length > 0 && <ul className="finish-lines">{lines.slice(0, SHOWN).map((l) => <li key={l.key}>
      <span className="min-w-0 flex-1 break-words">{l.exercise}</span>
      <span className="finish-best"><strong>{l.best}</strong>{l.change && <span data-up={l.up || undefined}>{l.change}</span>}</span></li>)}
      {lines.length > SHOWN && <li>{`And ${lines.length - SHOWN} more below`}</li>}</ul>}
    {after && <p className="day-note m-0">{`Next: ${after.name}, ${after.when}.`}</p>}
    {milestone && (
      <div className="mt-1 flex flex-col gap-2 border-t border-hairline pt-3" role="region" aria-label="Milestone">
        <div className="flex items-center justify-between gap-2">
          <strong className="text-body-md font-semibold text-charcoal">{milestone.title}</strong>
          <Button variant="secondary" size="sm" onClick={() => {
            const next = dismissMilestone(h, milestone.id);
            if (next) {
              setMilestonePrefs(next);
              setPrefError(null);
              heading.current?.focus();
            } else {
              setPrefError("Couldn’t dismiss milestone on this device.");
            }
          }}>Dismiss</Button>
        </div>
        <p className="m-0 text-caption text-graphite">{milestone.summary}</p>
        <p className="m-0 text-tiny text-muted">Private by default. Nothing is shared unless you review and publish it yourself.</p>
        <Disclosure title="Preview private share draft" variant="row" size="sm">
          <div className="flex flex-col gap-2 pt-1">
            <p className="m-0 select-all text-caption text-charcoal">{milestone.shareDraft}</p>
            <p className="m-0 text-tiny text-muted">No health readings, weight, calories, or medications are included.</p>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" size="sm" onClick={() => void copyDraft(milestone.shareDraft)}>
                Copy share draft
              </Button>
              <Link href="/community" className="tap inline-flex min-h-11 items-center text-caption font-semibold text-charcoal underline underline-offset-2">
                Open Community to publish
              </Link>
            </div>
            {copyStatus && <p role="status" className="m-0 text-tiny text-graphite">{copyStatus}</p>}
          </div>
        </Disclosure>
      </div>
    )}
    <div className="border-t border-hairline pt-2">
      <Disclosure title="Milestone frequency & quiet hours" variant="row" size="sm">
        <div className="flex flex-col gap-2 pt-1 text-caption text-graphite">
          <label className="flex flex-col gap-1">
            Frequency
            <select className="min-h-11 rounded-xl border border-hairline bg-transparent px-3 text-body text-charcoal"
              value={milestonePrefs.frequency}
              onChange={(e) => updateMilestonePrefs({ frequency: e.target.value as MilestoneFrequency })}>
              <option value="all">Every milestone</option>
              <option value="weekly">At most once a week</option>
              <option value="off">Off</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              Quiet from
              <select className="min-h-11 rounded-xl border border-hairline bg-transparent px-3 text-body text-charcoal"
                value={milestonePrefs.quietStartHour}
                onChange={(e) => updateMilestonePrefs({ quietStartHour: Number(e.target.value) })}>
                {HOURS.map((hr) => <option key={hr} value={hr}>{formatHour(hr)}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              Quiet until
              <select className="min-h-11 rounded-xl border border-hairline bg-transparent px-3 text-body text-charcoal"
                value={milestonePrefs.quietEndHour}
                onChange={(e) => updateMilestonePrefs({ quietEndHour: Number(e.target.value) })}>
                {HOURS.map((hr) => <option key={hr} value={hr}>{formatHour(hr)}</option>)}
              </select>
            </label>
          </div>
          {prefError && <p role="alert" className="m-0 text-tiny text-alert">{prefError}</p>}
        </div>
      </Disclosure>
    </div>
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
