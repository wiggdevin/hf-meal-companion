"use client";
import { useState } from "react";
import { rememberTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import { fromMetres } from "@/lib/training/figures";
import { blockedMessage } from "@/lib/training/messages";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import SessionReview from "./SessionReview";
import { DistanceField, EffortField, parseDistance, parseEffort } from "./sets";
import { isLive, type TrainingStore } from "./store";
import LiveLift from "./studio/LiveLift";
import { SessionHeader, type LiveProps } from "./studio/session-controls";
import { preferredDistance } from "./ui";

type Typed = { text: string; baseRev: number; before: string; beforeUnit: DistanceUnit };
/** One session: live lift/run/ride, or finished/closed review. */
export default function SessionView({ store, held, onFinished, onDiscarded, onClose }: {
  store: TrainingStore; held: LocalTrainingSession; onFinished: () => void; onDiscarded: () => void; onClose: () => void;
}) {
  const { session, blocked } = held;
  const closed = blocked !== null && blockedMessage(blocked).way === "remove";
  if (!isLive(session) || closed) return <SessionReview store={store} session={held.recorded} conflicts={held.conflicts}
    readOnly={closed} synced={held.sync === "synced"} onClose={isLive(session) ? undefined : onClose} />;
  return session.kind === "lift" ? <LiveLift store={store} session={session} onFinished={onFinished} onDiscarded={onDiscarded} />
    : <LiveRun store={store} session={session} onFinished={onFinished} onDiscarded={onDiscarded} />;
}
function LiveRun({ store, session, onFinished, onDiscarded }: LiveProps) {
  const [unit, setUnit] = useState<DistanceUnit>(() => preferredDistance(store.h));
  const [typed, setTyped] = useState<Typed | null>(null);
  const [typedEffort, setTypedEffort] = useState<{ text: string; baseRev: number } | null>(null);
  const [said, setSaid] = useState("");
  const { distanceM, rpe } = session.details;
  const text = typed?.text ?? (distanceM === null ? "" : fromMetres(distanceM, unit));
  const distance = parseDistance(text, unit);
  const storedEffort = rpe === null ? "" : String(rpe);
  const effortText = typedEffort?.text ?? storedEffort;
  const effort = parseEffort(effortText);
  const edit = (next: string) => {
    const before = typed?.before ?? text; const beforeUnit = typed?.beforeUnit ?? unit;
    setTyped(next === before && unit === beforeUnit ? null : { text: next, before, beforeUnit, baseRev: typed?.baseRev ?? session.detailsRev });
  };
  const given = !typed && !typedEffort ? undefined : {
    details: { ...(typed && { distanceM: distance.value }), ...(typedEffort && { rpe: effort.value }) },
    baseRev: Math.min(typed?.baseRev ?? Infinity, typedEffort?.baseRev ?? Infinity),
  };
  return <><p role="status" className="sr-only">{said}</p>
    <SessionHeader store={store} session={session} onSaid={setSaid} onFinished={onFinished} onDiscarded={onDiscarded}
      finishDisabled={!distance.valid || !effort.valid} given={given}>
      <DistanceField id="live-distance" text={text} unit={unit} valid={distance.valid} onText={edit}
        onUnit={(n) => { setUnit(n); rememberTrainingPrefs(store.h, { distanceUnit: n }); }} />
      {session.kind === "ride" && <EffortField id="live-effort" text={effortText}
        onText={(n) => setTypedEffort(n === storedEffort ? null : { text: n, baseRev: typedEffort?.baseRev ?? session.detailsRev })} />}
    </SessionHeader></>;
}
