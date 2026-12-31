"use client";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import { clockText, sideText } from "@/lib/training/figures";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { liveSets, refuseChanged, refuseUnlessActive, restRemainingMs, SET_FIGURES, setNumber } from "@/lib/training/shared";
import { playTone } from "@/lib/training/tone";
import type { Refusal, TrainingStore } from "../store";
import { useCountdown } from "../useClock";

/** Reps left in the tank and the effort they stand for on the 1 to 10 scale the set keeps. */
const RESERVE: readonly [label: string, spoken: string, rpe: number][] = [
  ["0", "No more reps", 10], ["1", "1 more rep", 9], ["2", "2 more reps", 8], ["3", "3 more reps", 7], ["4+", "4 or more reps", 6]];
const restLeftSec = (s: Pick<TrainingSession, "rest">, now: Date) => Math.ceil(restRemainingMs(s, now) / 1000);
/** What began the rest: the last completion that started one, unless that rest was put away. Adding 30 s begins no new one. */
const restOrigin = (session: TrainingSession) => session.history.findLast(({ op, before }) => op.type === "rest_clear"
  || (op.type === "set_complete" && op.restSeconds !== undefined && before !== null))?.op;
/** The set this rest follows, or null once it is removed or undone: the rating never moves to an earlier set. */
function restedSet(session: TrainingSession): TrainingSet | null {
  const from = restOrigin(session);
  const id = session.rest?.setId ?? (from?.type === "set_complete" ? from.setId : null);
  return liveSets(session).find((s) => s.id === id && s.done) ?? null;
}

/** The rest between sets: time left, 30 s more or straight on, and how hard the last set was. Says once when it is over. */
export default function RestPanel({ store, session, sound, onSaid, onAway }: {
  store: TrainingStore; session: TrainingSession; /** The switch for the sound. */ sound?: ReactNode; onSaid: (t: string) => void; /** Told which button put the rest away. */ onAway: (pressed: Element) => void;
}) {
  const { h } = store; const { rest } = session; const paused = session.status === "paused";
  const left = useCountdown((now) => (rest ? Date.parse(rest.endsAt) - now.getTime() : 0),
    rest ? `${rest.endsAt}:${rest.seconds}` : "", rest ? rest.seconds * 1000 : 0);
  const over = rest !== null && left === 0;
  const progress = rest && rest.seconds > 0 ? Math.max(0, Math.min(1, left / rest.seconds)) : 0;
  const [refusal, setRefusal] = useState<Refusal>(null);
  const counted = useRef(false);
  useEffect(() => {
    if (rest && !over) counted.current = true;
    else if (over && counted.current) {
      counted.current = false; tapFeedback("select"); if (!paused) void playTone(h, Date.parse(rest.endsAt)); }
  }, [h, rest, over, paused]);
  const away = useRef<Element | null>(null);
  useEffect(() => { if (!rest && away.current) { onAway(away.current); away.current = null; } }, [rest, onAway]);
  // The rest on screen, also when it was made longer a moment ago. One begun since in another tab, even by the same set, is left as it is.
  const sameRest = (s: TrainingSession) => s.rest !== null && restOrigin(s)?.opId === restOrigin(session)?.opId;
  const add = async () => setRefusal(await store.change(session.id, (s, now) => {
    refuseUnlessActive(s); if (!sameRest(s)) return [];
    const base = s.rest?.endsAt === rest?.endsAt ? Math.min(restLeftSec(s, now), left) : restLeftSec(s, now);
    return [{ type: "rest_start", seconds: Math.min(3600, Math.max(0, base) + 30) }];
  }));
  const skip = async (pressed: Element) => {
    let gone = false; away.current = pressed;
    const failed = await store.change(session.id, (s) => {
      refuseUnlessActive(s); gone = sameRest(s); return gone ? [{ type: "rest_clear" }] : []; });
    setRefusal(failed); if (failed || !gone) away.current = null;
  };
  const last = restedSet(session); const own = useRef<{ id: string; rev: number; rpe: number } | null>(null);
  const rate = async (set: TrainingSet, rpe: number, spoken: string) => {
    tapFeedback("light");
    const failed = await store.change(session.id, (s) => {
      refuseUnlessActive(s); const now = s.sets.find((x) => x.id === set.id); const mine = own.current;
      // A quick second tap comes before the screen shows the first one: that is this panel's own answer, not a change made elsewhere.
      const seen = mine && mine.id === set.id && mine.rev === now?.rev && mine.rpe === now.rpe ? { ...set, rev: mine.rev, rpe: mine.rpe } : set;
      refuseChanged(seen, now, SET_FIGURES); if (now?.rpe === rpe) return [];
      own.current = { id: set.id, rev: seen.rev + 1, rpe };
      return [{ type: "set_update", setId: set.id, baseRev: seen.rev, patch: { rpe } }]; });
    setRefusal(failed); if (!failed) onSaid(`${spoken} left. Effort ${rpe} saved with the set.`);
  };
  return <><p role="status" className="sr-only">{over ? "Rest is over." : ""}</p>
    {rest && <div className="lift-rest">
      <div className="lift-ring" style={{ "--p": progress } as CSSProperties}>
        <span className="lift-stage-meta">{over ? "Time to lift" : "Rest"}</span>
        <p role="timer" aria-label="Rest left" className="lift-ring-time m-0">{clockText(left)}</p></div>
      {!paused && <div className="flex flex-wrap justify-center gap-2">
        <Button variant="secondary" aria-label="+30 s, add 30 seconds of rest" onClick={() => { void add(); }}>+30 s</Button>
        <Button variant="secondary" onClick={(e) => { void skip(e.currentTarget); }}>{over ? "Hide" : "Skip rest"}</Button>{sound}</div>}
      {last && !paused && <div className="lift-reserve" role="group" aria-label="How many more reps could you have done?">
        <p className="m-0 text-caption">{`${[`${last.exercise}, set ${setNumber(session, last.id)}`, sideText(last.side)].filter(Boolean).join(", ")}: how many more could you have done?`}</p>
        <div className="flex gap-1.5">{RESERVE.map(([label, spoken, rpe]) => <button key={rpe} type="button" aria-label={spoken}
          aria-pressed={last.rpe === rpe} onClick={() => { void rate(last, rpe, spoken); }}>{label}</button>)}</div></div>}
      {refusal && <p role="alert" className="m-0 text-caption">{refusal.message}</p>}
    </div>}</>;
}
