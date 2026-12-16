"use client";

import { useState } from "react";
import { rememberTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import { fromMetres } from "@/lib/training/figures";
import type { TrainingSession } from "@/lib/training/schema";
import { DistanceField, EffortField, parseDistance, parseEffort } from "./FigureFields";
import SessionHeader from "./SessionHeader";
import type { TrainingStore } from "./store";
import { preferredDistance } from "./units";

/** A distance being typed: on which copy of the session, and what the field showed before, in which unit. */
type Typed = { text: string; baseRev: number; before: string; beforeUnit: DistanceUnit };

/**
 * A run or ride that is still open. The distance is typed, and of a ride the effort too; nothing measures
 * them. A figure that another device gave is in its field until the person types, and a newer one is never
 * replaced by what was typed before it came.
 */
export default function LiveRun({ store, session, onFinished, onDiscarded }: {
  store: TrainingStore; session: TrainingSession; onFinished: () => void; onDiscarded: () => void;
}) {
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
    const before = typed?.before ?? text;
    const beforeUnit = typed?.beforeUnit ?? unit;
    setTyped(next === before && unit === beforeUnit ? null : { text: next, before, beforeUnit, baseRev: typed?.baseRev ?? session.detailsRev });
  };
  const editEffort = (next: string) => setTypedEffort(next === storedEffort ? null
    : { text: next, baseRev: typedEffort?.baseRev ?? session.detailsRev });
  // Both go with one finish, so the older copy counts: a newer figure from another device is never replaced.
  const given = typed === null && typedEffort === null ? undefined : {
    details: { ...(typed && { distanceM: distance.value }), ...(typedEffort && { rpe: effort.value }) },
    baseRev: Math.min(typed?.baseRev ?? Infinity, typedEffort?.baseRev ?? Infinity),
  };
  return <>
    <p role="status" className="sr-only">{said}</p>
    <SessionHeader store={store} session={session} onSaid={setSaid} onFinished={onFinished} onDiscarded={onDiscarded}
      finishDisabled={!distance.valid || !effort.valid} given={given}>
      <DistanceField id="live-distance" text={text} unit={unit} valid={distance.valid} onText={edit}
        onUnit={(next) => { setUnit(next); rememberTrainingPrefs(store.h, { distanceUnit: next }); }} />
      {session.kind === "ride" && <EffortField id="live-effort" text={effortText} onText={editEffort} />}
    </SessionHeader>
  </>;
}
