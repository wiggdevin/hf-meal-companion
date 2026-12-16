"use client";

import { useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { rememberTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import { fromMetres, timeInput } from "@/lib/training/figures";
import { pastInstantAt } from "@/lib/training/past-instant";
import type { TrainingSession } from "@/lib/training/schema";
import { DETAILS, refuseChanged } from "@/lib/training/shared";
import { dateInZone } from "@/lib/zoned-time";
import { DistanceField, EffortAndEnergy, parseDistance, parseEffort, parseEnergy } from "./FigureFields";
import type { Refusal, TimedOp, TrainingStore } from "./store";
import { preferredDistance } from "./units";

type Patch = Extract<TimedOp, { type: "details" }>["patch"];
const textOf = (n: number | null) => (n === null ? "" : String(n));

function fieldsOf(s: TrainingSession, unit: DistanceUnit) {
  const end = s.endedAt ?? s.startedAt;
  return {
    title: s.details.title ?? "", notes: s.details.notes ?? "", effort: textOf(s.details.rpe), energy: textOf(s.details.activeKcal),
    distance: s.details.distanceM === null ? "" : fromMetres(s.details.distanceM, unit),
    startDay: dateInZone(new Date(s.startedAt), s.tz) ?? "", startTime: timeInput(new Date(s.startedAt), s.tz),
    endDay: dateInZone(new Date(end), s.tz) ?? "", endTime: timeInput(new Date(end), s.tz),
  };
}

/** Corrects a finished session. Only what the person changed is sent, so an untouched time keeps its seconds. */
export default function DetailsForm({ store, session, onDone }: {
  store: TrainingStore; session: TrainingSession; onDone: () => void;
}) {
  const [seen] = useState(session);
  const [openedUnit] = useState<DistanceUnit>(() => preferredDistance(store.h));
  const [unit, setUnit] = useState(openedUnit);
  const [first] = useState(() => fieldsOf(session, openedUnit));
  const [now, setNow] = useState(first);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const metres = parseDistance(now.distance, unit);
  const effort = parseEffort(now.effort);
  const energy = parseEnergy(now.energy);
  const edit = (key: keyof typeof first) => (value: string) => setNow({ ...now, [key]: value });
  const changed = (...keys: (keyof typeof first)[]) => keys.some((key) => now[key] !== first[key]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setRefusal(null);
    const nowDate = new Date();
    const start = now.startDay && now.startTime ? pastInstantAt(now.startDay, now.startTime, session.tz, nowDate) : null;
    const end = now.endDay && now.endTime ? pastInstantAt(now.endDay, now.endTime, session.tz, nowDate) : null;
    if (start === null || end === null) { setProblem("Enter a day and a time for the start and the end."); return; }
    setProblem(null);
    const patch: Patch = {
      ...(changed("title") && { title: now.title.trim() || null }),
      ...(changed("notes") && { notes: now.notes.trim() || null }),
      ...(changed("effort") && { rpe: effort.value }),
      ...(changed("energy") && { activeKcal: energy.value }),
      ...((changed("distance") || (unit !== openedUnit && now.distance !== "")) && { distanceM: metres.value }),
      ...(changed("startDay", "startTime") && { startedAt: start.toISOString() }),
      ...(changed("endDay", "endTime") && { endedAt: end.toISOString() }),
    };
    if (Object.keys(patch).length === 0) { onDone(); return; }
    const failed = await store.change(session.id, (s) => {
      refuseChanged(seen.details, s.details, DETAILS);
      return [{ type: "details", baseRev: seen.detailsRev, patch }];
    });
    if (failed === null) onDone();
    else setRefusal(failed.code === "invalid"
      ? { ...failed, message: "The end has to be after the start, and neither can be in the future." } : failed);
  }
  const error = problem ?? refusal?.message;
  return <form className="flex flex-col gap-3 pt-3" onSubmit={(e) => { void save(e); }}>
    <Field id="details-title" label="Name (optional)" value={now.title} maxLength={120} onChange={(e) => edit("title")(e.target.value)} />
    {session.kind !== "lift" && <DistanceField id="details-distance" text={now.distance} unit={unit} valid={metres.valid}
      onText={edit("distance")} onUnit={(next) => { setUnit(next); rememberTrainingPrefs(store.h, { distanceUnit: next }); }} />}
    <EffortAndEnergy id="details" effort={now.effort} energy={now.energy} onEffort={edit("effort")} onEnergy={edit("energy")} />
    <div className="flex items-start gap-2">
      <Field id="details-start-day" label="Started on" type="date" className="flex-1" value={now.startDay}
        onChange={(e) => edit("startDay")(e.target.value)} />
      <Field id="details-start-time" label="Started at" type="time" value={now.startTime}
        onChange={(e) => edit("startTime")(e.target.value)} />
    </div>
    <div className="flex items-start gap-2">
      <Field id="details-end-day" label="Ended on" type="date" className="flex-1" value={now.endDay}
        onChange={(e) => edit("endDay")(e.target.value)} />
      <Field id="details-end-time" label="Ended at" type="time" value={now.endTime}
        onChange={(e) => edit("endTime")(e.target.value)} />
    </div>
    <Field id="details-notes" label="Notes (optional)" value={now.notes} maxLength={500} onChange={(e) => edit("notes")(e.target.value)} />
    {error && <p role="alert" className="m-0 text-caption text-alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" type="submit" disabled={!metres.valid || !effort.valid || !energy.valid}>Save details</Button>
      <Button variant="tertiary" onClick={onDone}>Cancel</Button>
    </div>
  </form>;
}
