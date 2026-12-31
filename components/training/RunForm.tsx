"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import DateField from "@/components/ui/DateField";
import Field from "@/components/ui/Field";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { rememberTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import { kindText, parseFigure, timeInput } from "@/lib/training/figures";
import { pastInstantAt } from "@/lib/training/past-instant";
import { MAX_SESSION_MINUTES } from "@/lib/training/shared";
import { dateInZone } from "@/lib/zoned-time";
import RideHint from "./RideHint";
import { ChipGroup, DistanceField, EffortAndEnergy, parseDistance, parseEffort, parseEnergy, TREADMILL, TreadmillChip } from "./sets";
import type { DistanceKind, TrainingStore } from "./store";
import { AlertLine, BtnRow, preferredDistance } from "./ui";
import { useToday } from "./useToday";

const totalSeconds = (h: string, m: string, s: string) => {
  const [hh, mm, ss] = [parseFigure(h, { min: 0, max: 24, step: 1 }),
    parseFigure(m, { min: 0, max: 1440, step: 1 }), parseFigure(s, { min: 0, max: 59, step: 1 })];
  return hh.valid && mm.valid && ss.valid ? (hh.value ?? 0) * 3600 + (mm.value ?? 0) * 60 + (ss.value ?? 0) : null;
};
/** The first day that a run or a ride can still be logged for. */
export const firstToLog = (today: string) => shiftCalendarDay(today, -30);
/** Manual entry form for a finished run or ride. */
export default function RunForm({ kind = "run", title = null, day: given, store, tz, onLogged, onCancel }: {
  kind?: DistanceKind; /** The one of the plan that this is. */ title?: string | null; /** The day it is logged for, where one was chosen before. */ day?: string; store: TrainingStore; tz: string;
  onLogged: (id: string, ended: Date, started: Date) => void; onCancel: () => void;
}) {
  const noun = kindText(kind).toLowerCase();
  const [opened] = useState(() => new Date(Math.floor(Date.now() / 60_000) * 60_000));
  const [unit, setUnit] = useState<DistanceUnit>(() => preferredDistance(store.h));
  const [distance, setDistance] = useState("");
  const [time, setTime] = useState({ hours: "", minutes: "", seconds: "" });
  // A date and not "yesterday", or the form that stays open past midnight would store the run a day later than was picked.
  const today = useToday(), yesterday = shiftCalendarDay(today, -1), openedOn = dateInZone(opened, tz);
  const [day, setDay] = useState(given ?? openedOn ?? today); const [picked, setPicked] = useState(given !== undefined);
  const pick = (next: string) => { setPicked(true); setDay(next); };
  const [typedEnd, setTypedEnd] = useState<string | null>(null);
  const [treadmill, setTreadmill] = useState(false);
  const [effort, setEffort] = useState(""); const [energy, setEnergy] = useState("");
  const [saving, setSaving] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const [metres, rpe, kcal] = [parseDistance(distance, unit), parseEffort(effort), parseEnergy(energy)];
  const heading = useRef<HTMLSpanElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const ended = typedEnd ?? timeInput(opened, tz);
  const length = totalSeconds(time.hours, time.minutes, time.seconds);
  const save = async (e: FormEvent) => {
    e.preventDefault(); const now = new Date();
    const end = typedEnd === null && day === openedOn ? opened : !ended ? null : pastInstantAt(day, ended, tz, now);
    const wrong = length === null ? "Enter whole numbers for the time."
      : length > MAX_SESSION_MINUTES * 60 ? `A ${noun} can be one day at most.`
      : !end ? `Enter when the ${noun} ended.` : end.getTime() > now.getTime() ? "That end time has not come yet." : null;
    if (wrong !== null || !end || !length) { setProblem(wrong ?? `Enter how long the ${noun} took.`); return; }
    setSaving(true); setProblem(null);
    let made = ""; const startedAt = new Date(end.getTime() - length * 1000);
    const refusal = await store.logDistance({ kind, tz, startedAt, endedAt: end,
      details: { ...(title ? { title } : {}), ...(treadmill ? { notes: TREADMILL } : {}), distanceM: metres.value, rpe: rpe.value, activeKcal: kcal.value } }, (id) => { made = id; });
    setSaving(false); if (!refusal) onLogged(made, end, startedAt); else setProblem(refusal.message);
  };
  const part = (k: keyof typeof time, label: string) => <Field id={`${kind}-${k}`} label={label} className="flex-1"
    inputMode="numeric" autoComplete="off" value={time[k]} onChange={(e) => setTime({ ...time, [k]: e.target.value })} />;
  return <CardFrame as="section" title={<span ref={heading} tabIndex={-1} className="outline-none">{`Log a ${noun}`}</span>}
    meta={`${title ? `${title}. ` : ""}Enter what you know. Leave the rest empty.`}>
    {kind === "ride" && <RideHint />}
    <form className="flex flex-col gap-3" onSubmit={(e) => { void save(e); }}>
      <DistanceField id={`${kind}-distance`} text={distance} unit={unit} valid={metres.valid} onText={setDistance}
        onUnit={(n) => { setUnit(n); rememberTrainingPrefs(store.h, { distanceUnit: n }); }} />
      <div role="group" aria-label="Time it took" className="flex items-start gap-2">
        {part("hours", "Hours")}{part("minutes", "Minutes")}{part("seconds", "Seconds")}</div>
      {kind === "run" && <TreadmillChip on={treadmill} onChange={setTreadmill} />}
      <ChipGroup label="Day it ended">
        <Chip selected={day === today} onClick={() => pick(today)}>Today</Chip>
        <Chip selected={day === yesterday} onClick={() => pick(yesterday)}>Yesterday</Chip></ChipGroup>
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1"><span aria-hidden="true" className="text-caption text-muted">Date</span>
          <DateField label="Date" className="min-h-11 px-3" value={day} min={firstToLog(today)} max={today} today={today} onChange={(next) => { if (next) pick(next); }} /></div>
        <Field id={`${kind}-ended`} label="Ended at" type="time" value={ended}
          onChange={(e) => { setTypedEnd(e.target.value); if (!picked) setDay(today); }} /></div>
      <EffortAndEnergy id={kind} effort={effort} energy={energy} onEffort={setEffort} onEnergy={setEnergy} />
      {problem && <AlertLine text={problem} />}
      <BtnRow><Button variant="primary" type="submit" disabled={saving || !metres.valid || !rpe.valid || !kcal.valid}>{`Save ${noun}`}</Button>
        <Button variant="tertiary" onClick={onCancel}>Cancel</Button></BtnRow></form></CardFrame>;
}
