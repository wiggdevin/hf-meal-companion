"use client";

import { useEffect, useId, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import { dayText, distanceText, kindText, lengthText, timeText, titleText, UNKNOWN } from "@/lib/training/figures";
import type { TrainingConflict } from "@/lib/training/local-entries";
import type { TrainingSession } from "@/lib/training/schema";
import { activeMs, exerciseKey, liveSets } from "@/lib/training/shared";
import { useOnline } from "@/lib/use-online";
import DetailsForm from "./DetailsForm";
import ImportLinkRow from "./ImportLinkRow";
import NextTime from "./NextTime";
import { setsByExercise } from "./set-draft";
import SetRow from "./SetRow";
import { distanceConflictOf, type Refusal, type TrainingStore } from "./store";
import { preferredDistance } from "./units";

function Figure({ label, value }: { label: string; value: string }) {
  return <div className="flex min-w-0 items-baseline justify-between gap-3 py-2">
    <dt className="text-caption text-muted">{label}</dt>
    <dd className="m-0 break-words text-right text-body text-charcoal">{value}</dd>
  </div>;
}

/** What was recorded, as it was recorded. A figure nobody gave reads "Unknown"; nothing is worked out for it. */
export default function SessionReview({ store, session, conflicts = [], readOnly, synced = true, onClose }: {
  store: TrainingStore; session: TrainingSession; conflicts?: TrainingConflict[]; readOnly: boolean; synced?: boolean;
  /** Absent for a session that stays on the screen until it is removed. */
  onClose?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<Refusal>(null);
  const [reconnectTick, setReconnectTick] = useState(0);
  const online = useOnline();
  const prevOnline = useRef(online);
  const panel = useId();
  const { details, tz } = session;
  const sets = liveSets(session);
  const groups = setsByExercise(session);
  const end = session.endedAt;
  const active = end === null ? null : activeMs(session, new Date(end));
  const paused = end === null || active === null ? 0 : Date.parse(end) - Date.parse(session.startedAt) - active;
  const ends = end === null ? "" : dayText(end, tz) === dayText(session.startedAt, tz) ? timeText(end, tz) : `${dayText(end, tz)}, ${timeText(end, tz)}`;
  const unit = preferredDistance(store.h);
  const distConflict = readOnly ? null : distanceConflictOf(session, conflicts);

  // When a finished review stays open across an offline->online transition, trigger a single fresh
  // session read. `ImportLinkRow` already reloads on `useOnline()` false->true, so `reconnectTick`
  // only increments when an `"online"` event arrives without `navigator.onLine` changing.
  const onlineRef = useRef(online);
  useEffect(() => {
    if (readOnly || session.status !== "finished") {
      onlineRef.current = online;
      prevOnline.current = online;
      return;
    }
    const wasOffline = !prevOnline.current;
    onlineRef.current = online;
    prevOnline.current = online;
    if (wasOffline && online) {
      void store.refreshSession(session.id);
    }
  }, [online, readOnly, session.id, session.status, store]);

  useEffect(() => {
    if (readOnly || session.status !== "finished") return;
    const onOnline = () => {
      // If `navigator.onLine` just transitioned false->true, the `online` effect above already
      // triggers `store.refreshSession` and `ImportLinkRow`'s own `useOnline()` reloads once.
      if (!onlineRef.current) return;
      setReconnectTick((n) => n + 1);
      void store.refreshSession(session.id);
    };
    window.addEventListener("online", onOnline);
    return () => { window.removeEventListener("online", onOnline); };
  }, [readOnly, session.id, session.status, store]);

  const chooseDistance = async (choice: "keep_theirs" | "use_mine") => {
    if (!distConflict) return;
    setResolving(true);
    setResolveError(null);
    const failed = await store.resolveDistanceConflict(session.id, distConflict.opId, choice, distConflict.mineM);
    setResolving(false);
    setResolveError(failed);
  };

  return <>
    {distConflict && <CardFrame as="section" size="sm" title={`Two distances were entered for this ${kindText(session.kind).toLowerCase()}`}>
      <p className="m-0 text-caption text-graphite">
        Your account holds {distanceText(distConflict.theirsM, unit)}, while this device entered{" "}
        {distanceText(distConflict.mineM, unit)}. Choose which distance to keep.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={resolving} onClick={() => { void chooseDistance("keep_theirs"); }}>
          {`Keep ${distanceText(distConflict.theirsM, unit)}`}
        </Button>
        <Button variant="primary" disabled={resolving} onClick={() => { void chooseDistance("use_mine"); }}>
          {`Use ${distanceText(distConflict.mineM, unit)}`}
        </Button>
      </div>
      {resolveError && <p role="alert" className="m-0 text-caption text-alert">{resolveError.message}</p>}
    </CardFrame>}
    <CardFrame as="section" title={titleText({ kind: session.kind, title: details.title })}
      meta={`${kindText(session.kind)}, ${dayText(session.startedAt, tz)}`}
      aside={onClose && <Button variant="ghost" onClick={onClose}>Close</Button>}>
      <dl className="m-0 flex flex-col divide-y divide-hairline">
        <Figure label="Time" value={end === null ? `${timeText(session.startedAt, tz)} to unknown` : `${timeText(session.startedAt, tz)} to ${ends}`} />
        <Figure label="Active time" value={active === null ? UNKNOWN : lengthText(active)} />
        {paused >= 1000 && <Figure label="Paused" value={lengthText(paused)} />}
        {session.kind !== "lift" ? <Figure label="Distance" value={distanceText(details.distanceM, unit)} />
          : <Figure label="Sets done" value={String(sets.filter((s) => s.done).length)} />}
        <Figure label="Effort" value={details.rpe === null ? UNKNOWN : `${details.rpe} of 10`} />
        <Figure label="Active energy" value={details.activeKcal === null ? UNKNOWN : `${Math.round(details.activeKcal)} kcal`} />
        {details.notes && <Figure label="Notes" value={details.notes} />}
      </dl>
      {!readOnly && <div>
        <Button variant="secondary" aria-expanded={editing} aria-controls={panel} onClick={() => setEditing(!editing)}>
          {editing ? "Close details" : "Correct details"}</Button>
        <DisclosurePanel id={panel} open={editing} keepMounted={false}>
          <DetailsForm store={store} session={session} onDone={() => setEditing(false)} />
        </DisclosurePanel>
      </div>}
      {!readOnly && session.kind === "lift" && session.status === "finished"
        && <NextTime store={store} session={session} synced={synced} />}
      {!readOnly && session.status === "finished" && <ImportLinkRow key={session.id} h={store.h} session={session} synced={synced} refreshKey={reconnectTick} />}
    </CardFrame>
    {groups.map(({ name, sets: rows }) => <CardFrame key={exerciseKey(name)} as="section" size="sm" title={name}>
      <ol className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
        {rows.map((set) => <SetRow key={set.id} store={store} session={session} set={set} readOnly={readOnly} />)}
      </ol>
    </CardFrame>)}
  </>;
}
