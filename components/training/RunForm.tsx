"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { rememberTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import { kindText, parseFigure, timeInput } from "@/lib/training/figures";
import { pastInstantAt } from "@/lib/training/past-instant";
import { MAX_SESSION_MINUTES } from "@/lib/training/shared";
import { dateInZone } from "@/lib/zoned-time";
import { DistanceField, EffortAndEnergy, parseDistance, parseEffort, parseEnergy } from "./FigureFields";
import RideHint from "./RideHint";
import { ChipGroup } from "./SetFields";
import type { DistanceKind, Refusal, TrainingStore } from "./store";
import { preferredDistance } from "./units";

const seconds = (hours: string, minutes: string, secs: string): number | null => {
  const parts = [parseFigure(hours, { min: 0, max: 24, step: 1 }), parseFigure(minutes, { min: 0, max: 1440, step: 1 }),
    parseFigure(secs, { min: 0, max: 59, step: 1 })];
  return parts.every((p) => p.valid) ? (parts[0].value ?? 0) * 3600 + (parts[1].value ?? 0) * 60 + (parts[2].value ?? 0) : null;
};

/** What is wrong with the time of the run or ride, or null. The length is real time, also across a clock change. */
function timeError(noun: string, length: number | null, end: Date | null, now: Date): string | null {
  if (length === null) return "Enter whole numbers for the time.";
  if (length > MAX_SESSION_MINUTES * 60) return `A ${noun} can be one day at most.`;
  if (end === null) return `Enter when the ${noun} ended.`;
  return end.getTime() > now.getTime() ? "That end time has not come yet." : null;
}

/** A run or ride that is over, entered by hand: distance, time, and when it ended. */
export default function RunForm({ kind = "run", store, tz, onLogged, onCancel }: {
  kind?: DistanceKind; store: TrainingStore; tz: string; onLogged: () => void; onCancel: () => void;
}) {
  const noun = kindText(kind).toLowerCase();
  /** The minute the form was opened: the end it offers, and a moment, not a clock time that can come twice. */
  const [opened] = useState(() => new Date(Math.floor(Date.now() / 60_000) * 60_000));
  const [unit, setUnit] = useState<DistanceUnit>(() => preferredDistance(store.h));
  const [distance, setDistance] = useState("");
  const [time, setTime] = useState({ hours: "", minutes: "", seconds: "" });
  const [yesterday, setYesterday] = useState(false);
  const [typedEnd, setTypedEnd] = useState<string | null>(null);
  const [effort, setEffort] = useState("");
  const [energy, setEnergy] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const metres = parseDistance(distance, unit);
  const rpe = parseEffort(effort);
  const kcal = parseEnergy(energy);
  const heading = useRef<HTMLSpanElement>(null);
  // The button that opened the form is gone, so the keyboard and a screen reader go on here.
  useEffect(() => { heading.current?.focus(); }, []);
  const ended = typedEnd ?? timeInput(opened, tz);
  const length = seconds(time.hours, time.minutes, time.seconds);

  async function save(event: FormEvent) {
    event.preventDefault();
    const now = new Date();
    const today = dateInZone(now, tz);
    const end = typedEnd === null && !yesterday ? opened : today === null || ended === "" ? null
      : pastInstantAt(yesterday ? shiftCalendarDay(today, -1) : today, ended, tz, now);
    const wrong = timeError(noun, length, end, now);
    if (wrong !== null || end === null || !length) { setProblem(wrong ?? `Enter how long the ${noun} took.`); return; }
    setSaving(true);
    setProblem(null);
    const refusal: Refusal = await store.logDistance({ kind, tz, startedAt: new Date(end.getTime() - length * 1000), endedAt: end,
      details: { distanceM: metres.value, rpe: rpe.value, activeKcal: kcal.value } });
    setSaving(false);
    if (refusal === null) onLogged();
    else setProblem(refusal.message);
  }
  const part = (key: keyof typeof time, label: string) => <Field id={`${kind}-${key}`} label={label} className="flex-1"
    inputMode="numeric" autoComplete="off" value={time[key]} onChange={(e) => setTime({ ...time, [key]: e.target.value })} />;

  return <CardFrame as="section" title={<span ref={heading} tabIndex={-1} className="outline-none">{`Log a ${noun}`}</span>} meta="Enter what you know. Leave the rest empty.">
    {kind === "ride" && <RideHint />}
    <form className="flex flex-col gap-3" onSubmit={(e) => { void save(e); }}>
      <DistanceField id={`${kind}-distance`} text={distance} unit={unit} valid={metres.valid} onText={setDistance}
        onUnit={(next) => { setUnit(next); rememberTrainingPrefs(store.h, { distanceUnit: next }); }} />
      <div role="group" aria-label="Time it took" className="flex items-start gap-2">
        {part("hours", "Hours")}{part("minutes", "Minutes")}{part("seconds", "Seconds")}
      </div>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1"><ChipGroup label="Day it ended">
          <Chip selected={!yesterday} onClick={() => setYesterday(false)}>Today</Chip>
          <Chip selected={yesterday} onClick={() => setYesterday(true)}>Yesterday</Chip>
        </ChipGroup></div>
        <Field id={`${kind}-ended`} label="Ended at" type="time" value={ended} onChange={(e) => setTypedEnd(e.target.value)} />
      </div>
      <EffortAndEnergy id={kind} effort={effort} energy={energy} onEffort={setEffort} onEnergy={setEnergy} />
      {problem && <p role="alert" className="m-0 text-caption text-alert">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" type="submit" disabled={saving || !metres.valid || !rpe.valid || !kcal.valid}>{`Save ${noun}`}</Button>
        <Button variant="tertiary" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  </CardFrame>;
}
