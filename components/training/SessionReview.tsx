"use client";

import { useId, useState } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { DisclosurePanel } from "@/components/ui/Disclosure";
import { dayText, distanceText, kindText, lengthText, timeText, titleText, UNKNOWN } from "@/lib/training/figures";
import type { TrainingSession } from "@/lib/training/schema";
import { activeMs, exerciseKey, liveSets } from "@/lib/training/shared";
import DetailsForm from "./DetailsForm";
import ImportLinkRow from "./ImportLinkRow";
import NextTime from "./NextTime";
import { setsByExercise } from "./set-draft";
import SetRow from "./SetRow";
import type { TrainingStore } from "./store";
import { preferredDistance } from "./units";

function Figure({ label, value }: { label: string; value: string }) {
  return <div className="flex min-w-0 items-baseline justify-between gap-3 py-2">
    <dt className="text-caption text-muted">{label}</dt>
    <dd className="m-0 break-words text-right text-body text-charcoal">{value}</dd>
  </div>;
}

/** What was recorded, as it was recorded. A figure nobody gave reads "Unknown"; nothing is worked out for it. */
export default function SessionReview({ store, session, readOnly, synced = true, onClose }: {
  store: TrainingStore; session: TrainingSession; readOnly: boolean; synced?: boolean;
  /** Absent for a session that stays on the screen until it is removed. */
  onClose?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const panel = useId();
  const { details, tz } = session;
  const sets = liveSets(session);
  const groups = setsByExercise(session);
  const end = session.endedAt;
  const active = end === null ? null : activeMs(session, new Date(end));
  const paused = end === null || active === null ? 0 : Date.parse(end) - Date.parse(session.startedAt) - active;
  const ends = end === null ? "" : dayText(end, tz) === dayText(session.startedAt, tz) ? timeText(end, tz) : `${dayText(end, tz)}, ${timeText(end, tz)}`;

  return <>
    <CardFrame as="section" title={titleText({ kind: session.kind, title: details.title })}
      meta={`${kindText(session.kind)}, ${dayText(session.startedAt, tz)}`}
      aside={onClose && <Button variant="ghost" onClick={onClose}>Close</Button>}>
      <dl className="m-0 flex flex-col divide-y divide-hairline">
        <Figure label="Time" value={end === null ? `${timeText(session.startedAt, tz)} to unknown` : `${timeText(session.startedAt, tz)} to ${ends}`} />
        <Figure label="Active time" value={active === null ? UNKNOWN : lengthText(active)} />
        {paused >= 1000 && <Figure label="Paused" value={lengthText(paused)} />}
        {session.kind !== "lift" ? <Figure label="Distance" value={distanceText(details.distanceM, preferredDistance(store.h))} />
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
      {/* The local prototype only: docs/plans/2026-12-13-craft-spine.md. The route refuses anything else too. */}
      {process.env.NODE_ENV === "development" && !readOnly && session.kind === "lift" && session.status === "finished"
        && <NextTime store={store} session={session} synced={synced} />}
      {!readOnly && session.status === "finished" && <ImportLinkRow key={session.id} h={store.h} session={session} synced={synced} />}
    </CardFrame>
    {groups.map(({ name, sets: rows }) => <CardFrame key={exerciseKey(name)} as="section" size="sm" title={name}>
      <ol className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
        {rows.map((set) => <SetRow key={set.id} store={store} session={session} set={set} readOnly={readOnly} />)}
      </ol>
    </CardFrame>)}
  </>;
}
