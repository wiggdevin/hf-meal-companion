"use client";

import { useState } from "react";
import { rememberTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import { fromMetres } from "@/lib/training/figures";
import type { TrainingSession } from "@/lib/training/schema";
import { DistanceField, parseDistance } from "./FigureFields";
import SessionHeader from "./SessionHeader";
import type { TrainingStore } from "./store";
import { preferredDistance } from "./units";

/** A distance being typed: on which copy of the session, and what the field showed before, in which unit. */
type Typed = { text: string; baseRev: number; before: string; beforeUnit: DistanceUnit };

/**
 * A run that is still open: one started on another device, or one this phone was closed on while it
 * was being logged. The distance is typed; nothing measures it. One that another device gave is in the
 * field until the person types, and a newer one is never replaced by what was typed before it came.
 */
export default function LiveRun({ store, session, onFinished, onDiscarded }: {
  store: TrainingStore; session: TrainingSession; onFinished: () => void; onDiscarded: () => void;
}) {
  const [unit, setUnit] = useState<DistanceUnit>(() => preferredDistance(store.h));
  const [typed, setTyped] = useState<Typed | null>(null);
  const [said, setSaid] = useState("");
  const { distanceM } = session.details;
  const text = typed?.text ?? (distanceM === null ? "" : fromMetres(distanceM, unit));
  const distance = parseDistance(text, unit);
  const edit = (next: string) => {
    const before = typed?.before ?? text;
    const beforeUnit = typed?.beforeUnit ?? unit;
    setTyped(next === before && unit === beforeUnit ? null : { text: next, before, beforeUnit, baseRev: typed?.baseRev ?? session.detailsRev });
  };
  return <>
    <p role="status" className="sr-only">{said}</p>
    <SessionHeader store={store} session={session} onSaid={setSaid} onFinished={onFinished} onDiscarded={onDiscarded}
      finishDisabled={!distance.valid}
      given={typed === null ? undefined : { details: { distanceM: distance.value }, baseRev: typed.baseRev }}>
      <DistanceField id="live-distance" text={text} unit={unit} valid={distance.valid} onText={edit}
        onUnit={(next) => { setUnit(next); rememberTrainingPrefs(store.h, { distanceUnit: next }); }} />
    </SessionHeader>
  </>;
}
