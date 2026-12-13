"use client";

import { useState } from "react";
import { readTrainingPrefs, rememberTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import type { TrainingSession } from "@/lib/training/schema";
import { loadStore } from "@/lib/store";
import { DistanceField, parseDistance } from "./FigureFields";
import SessionHeader from "./SessionHeader";
import type { TrainingStore } from "./store";

/**
 * A run that is still open: one started on another device, or one this phone was closed on while it
 * was being logged. The distance is typed; nothing measures it.
 */
export default function LiveRun({ store, session, onFinished, onDiscarded }: {
  store: TrainingStore; session: TrainingSession; onFinished: () => void; onDiscarded: () => void;
}) {
  const [unit, setUnit] = useState<DistanceUnit>(() => preferredDistance(store));
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  const distance = parseDistance(text, unit);
  return <>
    <p role="status" className="sr-only">{said}</p>
    <SessionHeader store={store} session={session} onSaid={setSaid} onFinished={onFinished} onDiscarded={onDiscarded}
      finishDisabled={!distance.valid}
      details={distance.value === null ? {} : { distanceM: distance.value }}>
      <DistanceField id="live-distance" text={text} unit={unit} valid={distance.valid} onText={setText}
        onUnit={(next) => { setUnit(next); rememberTrainingPrefs(store.h, { distanceUnit: next }); }} />
    </SessionHeader>
  </>;
}

/** The unit last used on this phone, else the one that goes with the weight unit of the account. */
export function preferredDistance(store: TrainingStore): DistanceUnit {
  return readTrainingPrefs(store.h).distanceUnit ?? (loadStore().settings.weightUnit === "kg" ? "km" : "mi");
}
