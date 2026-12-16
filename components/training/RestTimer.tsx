"use client";

import { useState, type CSSProperties } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { clockText } from "@/lib/training/figures";
import type { TrainingSession } from "@/lib/training/schema";
import { restRemainingMs } from "@/lib/training/shared";
import type { Refusal, TrainingStore } from "./store";
import { useCountdown } from "./useClock";

const EXTRA_SECONDS = 30;
const MAX_REST_SECONDS = 3600;
const RING_RADIUS = 46;
const secondsLeft = (s: Pick<TrainingSession, "rest">, now: Date) => Math.ceil(restRemainingMs(s, now) / 1000);

/**
 * The rest after a set, rendered as a `.ring-timer` (Blueprint §2.6).
 * The end of it is a stored instant, so the time left is right after a lock or a reload;
 * monotonic deltas keep it counting down if the wall clock jumps backwards. Only its end is
 * announced; the running number is a `timer`, which screen readers leave quiet.
 */
export default function RestTimer({ store, session }: { store: TrainingStore; session: TrainingSession }) {
  const restKey = session.rest ? `${session.rest.endsAt}:${session.rest.seconds}` : "";
  const maxMs = session.rest ? session.rest.seconds * 1000 : 0;
  const rawRemainingMs = (now: Date) => (session.rest === null ? 0 : Date.parse(session.rest.endsAt) - now.getTime());
  const left = useCountdown(rawRemainingMs, restKey, maxMs);
  const over = session.rest !== null && left === 0;
  const progress = session.rest && session.rest.seconds > 0
    ? Math.max(0, Math.min(1, left / session.rest.seconds))
    : 0;
  const ringStyle = { "--p": progress } as CSSProperties;
  const [refusal, setRefusal] = useState<Refusal>(null);
  const add = async () => setRefusal(await store.change(session.id, (s, now) => {
    const baseLeft = s.rest?.endsAt === session.rest?.endsAt ? Math.min(secondsLeft(s, now), left) : secondsLeft(s, now);
    return [{ type: "rest_start", seconds: Math.min(MAX_REST_SECONDS, Math.max(0, baseLeft) + EXTRA_SECONDS) }];
  }));
  const skip = async () => setRefusal(await store.change(session.id,
    (s) => (s.rest === null ? [] : [{ type: "rest_clear" }])));

  return <>
    <p role="status" className="sr-only">{over ? "Rest is over." : ""}</p>
    {session.rest !== null && <CardFrame size="sm" tone="ink">
      <div className="train-rest-ring-row">
        <div className="timer-ring" style={ringStyle}>
          <svg viewBox="0 0 104 104" aria-hidden="true">
            <circle className="timer-ring-track" cx="52" cy="52" r={RING_RADIUS} />
            <circle className="timer-ring-progress" cx="52" cy="52" r={RING_RADIUS} />
          </svg>
          <div className="timer-ring-readout">
            <span className="text-tiny text-muted">{over ? "Rest is over" : "Rest left"}</span>
            <p role="timer" aria-label="Rest left" className="numeral m-0 text-numeral-md">{clockText(left)}</p>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            aria-label={`+${EXTRA_SECONDS} s, add ${EXTRA_SECONDS} seconds of rest`}
            onClick={() => { void add(); }}
          >
            {`+${EXTRA_SECONDS} s`}
          </Button>
          <Button variant="secondary" onClick={() => { void skip(); }}>
            {over ? "Hide" : "Skip rest"}
          </Button>
        </div>
      </div>
      {refusal && <p role="alert" className="m-0 text-caption">{refusal.message}</p>}
    </CardFrame>}
  </>;
}
