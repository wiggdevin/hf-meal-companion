"use client";

import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { clockText } from "@/lib/training/figures";
import type { TrainingSession } from "@/lib/training/schema";
import { restRemainingMs } from "@/lib/training/session";
import type { TrainingStore } from "./store";
import { useClock } from "./useClock";

const EXTRA_SECONDS = 30;
const MAX_REST_SECONDS = 3600;
const secondsLeft = (s: Pick<TrainingSession, "rest">, now: Date) => Math.ceil(restRemainingMs(s, now) / 1000);

/**
 * The rest after a set. The end of it is a stored instant, so the time left is right after a lock or a
 * reload. Only its end is announced; the running number is a `timer`, which screen readers leave quiet.
 */
export default function RestTimer({ store, session }: { store: TrainingStore; session: TrainingSession }) {
  const left = useClock((now) => secondsLeft(session, now));
  const over = session.rest !== null && left === 0;
  const add = () => store.change(session.id, (s, now) => [{ type: "rest_start",
    seconds: Math.min(MAX_REST_SECONDS, secondsLeft(s, now) + EXTRA_SECONDS) }]);
  const skip = () => store.change(session.id, (s) => (s.rest === null ? [] : [{ type: "rest_clear" }]));
  return <>
    <p role="status" className="sr-only">{over ? "Rest is over." : ""}</p>
    {session.rest !== null && <CardFrame size="sm" tone="ink">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 basis-28 flex-col">
          <span className="text-caption text-muted">{over ? "Rest is over" : "Rest left"}</span>
          <p role="timer" aria-label="Rest left" className="numeral m-0 text-numeral-md">{clockText(left)}</p>
        </div>
        <Button variant="secondary" aria-label={`Add ${EXTRA_SECONDS} seconds of rest`} onClick={() => { void add(); }}>
          {`+${EXTRA_SECONDS} s`}</Button>
        <Button variant="secondary" onClick={() => { void skip(); }}>{over ? "Hide" : "Skip rest"}</Button>
      </div>
    </CardFrame>}
  </>;
}
