"use client";
import { useState } from "react";
import { keepRunDraft, readRunDraft, rememberTrainingPrefs, type RunDraft } from "@/lib/training/device-prefs";
import { fromMetres } from "@/lib/training/figures";
import { blockedMessage } from "@/lib/training/messages";
import type { RecoveryLimit, RoutineCue } from "@/lib/training/routine-day";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import SessionReview from "./SessionReview";
import { DistanceField, EffortField, parseDistance, parseEffort, TREADMILL, TreadmillChip } from "./sets";
import { isLive, type TrainingStore } from "./store";
import LiveLift from "./studio/LiveLift";
import { SessionHeader, type LiveProps } from "./studio/session-controls";
import { preferredDistance } from "./ui";

/** One session: live lift/run/ride, or finished/closed review. */
export default function SessionView({ store, held, cue, planned, limit, planDate, onFinished, onDiscarded, onClose }: {
  store: TrainingStore; held: LocalTrainingSession; planned?: boolean; limit?: RecoveryLimit; cue?: RoutineCue | null; planDate?: string | null; onFinished: () => void; onDiscarded: () => void; onClose: () => void;
}) {
  const { session, blocked } = held;
  const closed = blocked !== null && blockedMessage(blocked).way === "remove";
  if (!isLive(session) || closed) return <SessionReview store={store} session={held.recorded} conflicts={held.conflicts}
    readOnly={closed} synced={held.sync === "synced"} onClose={isLive(session) ? undefined : onClose} />;
  return session.kind === "lift" ? <LiveLift planned={planned} limit={limit} cue={cue} store={store} session={session} planDate={planDate} onFinished={onFinished} onDiscarded={onDiscarded} />
    : <LiveRun store={store} session={session} onFinished={onFinished} onDiscarded={onDiscarded} />;
}
function LiveRun({ store, session, onFinished, onDiscarded }: LiveProps) {
  const { h } = store;
  const [kept] = useState(() => readRunDraft(h, session.id));
  const [draft, setDraft] = useState<RunDraft>(() => kept ?? { unit: preferredDistance(h), distance: null, effort: null });
  const { unit } = draft;
  // A figure that comes back after a reload gives way to a newer one from another device; it counts again once it is typed again.
  const counts = <T extends { baseRev: number }>(part: T | null, back?: T | null) => (part && part === back && part.baseRev < session.detailsRev ? null : part);
  const typed = counts(draft.distance, kept?.distance), typedEffort = counts(draft.effort, kept?.effort), typedNotes = counts(draft.notes ?? null, kept?.notes);
  // Kept on this phone as it is typed: a reload, or a look at another screen, loses nothing.
  const change = (patch: Partial<RunDraft>) => { const next = { ...draft, ...patch }; setDraft(next); keepRunDraft(h, session.id, next); };
  const [said, setSaid] = useState("");
  const { distanceM, rpe, notes } = session.details;
  const text = typed?.text ?? (distanceM === null ? "" : fromMetres(distanceM, unit));
  const distance = parseDistance(text, unit);
  const storedEffort = rpe === null ? "" : String(rpe);
  const effortText = typedEffort?.text ?? storedEffort;
  const effort = parseEffort(effortText);
  const edit = (next: string) => {
    const before = typed?.before ?? text; const beforeUnit = typed?.beforeUnit ?? unit;
    change({ distance: next === before && unit === beforeUnit ? null : { text: next, before, beforeUnit, baseRev: typed?.baseRev ?? session.detailsRev } });
  };
  const given = !typed && !typedEffort && !typedNotes ? undefined : {
    details: { ...(typed && { distanceM: distance.value }), ...(typedEffort && { rpe: effort.value }), ...(typedNotes && { notes: typedNotes.text }) },
    baseRev: Math.min(...[typed, typedEffort, typedNotes].map((part) => part?.baseRev ?? Infinity)),
  };
  return <><p role="status" className="sr-only">{said}</p>
    <SessionHeader store={store} session={session} onSaid={setSaid} onFinished={onFinished} onDiscarded={onDiscarded}
      finishDisabled={!distance.valid || !effort.valid} given={given}>
      <DistanceField id="live-distance" text={text} unit={unit} valid={distance.valid} onText={edit}
        onUnit={(n) => { change({ unit: n }); rememberTrainingPrefs(h, { distanceUnit: n }); }} />
      {session.kind === "run" && notes === null && <TreadmillChip on={typedNotes !== null}
        onChange={(on) => change({ notes: on ? { text: TREADMILL, baseRev: session.detailsRev } : null })} />}
      {session.kind === "ride" && <EffortField id="live-effort" text={effortText}
        onText={(n) => change({ effort: n === storedEffort ? null : { text: n, baseRev: typedEffort?.baseRev ?? session.detailsRev } })} />}
    </SessionHeader></>;
}
