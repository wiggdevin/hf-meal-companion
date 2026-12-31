"use client";
import { useState } from "react";
import { Button, CardFrame, Chip, Disclosure, EmptyState } from "@/components/ui";
import Training from "@/components/jados/Training";
import Field from "@/components/ui/Field";
import Tag from "@/components/ui/Tag";
import { WORKOUT_MODALITIES, type WorkoutModality } from "@/lib/health/contract";
import { MODALITY_LABELS, WORKOUT_PRESET_MINUTES, summarizeWorkouts, workoutMinutes, type Workout } from "@/lib/health/workouts";
import { lastSeen } from "@/lib/health/last-seen";
import { currentAccountOrNull } from "@/lib/device/account";
import { preferredDistance, type DistanceUnit } from "@/lib/training/device-prefs";
import { loggedFacts } from "@/lib/training/figures";
import type { WorkoutLogInput } from "@/components/body/useLiquidBody";

const MUTED = "text-tiny font-normal text-muted", GROUP = "pill-in flex flex-wrap gap-2 rounded-[24px] p-1";
const EFFORTS = [{ label: "Easy", rpe: 3 }, { label: "Moderate", rpe: 5 }, { label: "Hard", rpe: 7 }, { label: "All out", rpe: 9 }];
const SRC_LABELS: Record<string, string> = { manual: "Logged here", apple_healthkit: "Apple Health", oura: "Oura" };
export const sourceLabel = (s: string) => SRC_LABELS[s] ?? "Device";
export const parseKcal = (t: string) => {
  const s = t.trim(), v = Number(s);
  return s !== "" && Number.isFinite(v) && v >= 0 && v <= 10_000 ? Math.round(v) : null;
};

function Logger({ onLog }: { onLog: (input: WorkoutLogInput) => Promise<boolean> }) {
  const [modality, setModality] = useState<WorkoutModality>("strength");
  const [minutes, setMinutes] = useState<number>(30);
  const [rpe, setRpe] = useState<number | null>(null);
  const [kcal, setKcal] = useState("");
  const [status, setStatus] = useState<"idle" | "pending" | "success" | "error">("idle");
  const badKcal = kcal.trim() !== "" && parseKcal(kcal) === null;
  const log = async () => {
    setStatus("pending");
    const ok = await onLog({ modality, minutes, rpe, activeKcal: parseKcal(kcal) });
    setStatus(ok ? "success" : "error");
    if (ok) { setKcal(""); setRpe(null); }
  };
  return <CardFrame as="div" size="sm" title="Log a session" titleAs="h3">
    <div className={GROUP} role="group" aria-label="Type">
      {WORKOUT_MODALITIES.map((m) => <Chip key={m} selected={modality === m} onClick={() => setModality(m)}>{MODALITY_LABELS[m]}</Chip>)}
    </div>
    <div className={GROUP} role="group" aria-label="Minutes">
      {WORKOUT_PRESET_MINUTES.map((m) => <Chip key={m} selected={minutes === m} onClick={() => setMinutes(m)}>{m} m</Chip>)}
    </div>
    <div className={GROUP} role="group" aria-label="Effort (optional)">
      {EFFORTS.map((e) => <Chip key={e.rpe} selected={rpe === e.rpe} onClick={() => setRpe(rpe === e.rpe ? null : e.rpe)}>{e.label}</Chip>)}
    </div>
    <Field id="workout-kcal" label="Active energy (optional)" inputMode="numeric" placeholder="kcal" value={kcal}
      onChange={(e) => setKcal(e.target.value)} error={badKcal ? "Enter a number of kcal." : null} />
    <Button variant="primary" status={status} disabled={badKcal} onClick={() => { void log(); }}>
      Log {minutes} min of {MODALITY_LABELS[modality].toLowerCase()}</Button>
    {status === "error" && <p role="alert" className="m-0 text-tiny text-alert">Couldn&apos;t save. Try again.</p>}
  </CardFrame>;
}

function RecentRow({ workout: w, unit, onDelete, onRpe }: {
  workout: Workout; unit: DistanceUnit; onDelete: (w: Workout) => Promise<boolean>; onRpe: (w: Workout, rpe: number | null) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<boolean>) => { setBusy(true); await fn(); setBusy(false); };
  const title = w.title ?? MODALITY_LABELS[w.modality];
  return <li className="list-row"><Disclosure variant="row" title={title} truncate aside={`${workoutMinutes(w)} min · ${lastSeen(w.end)}`}>
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag tone={w.source === "manual" ? "olive" : "sage"}>{sourceLabel(w.source)}</Tag>
        {w.activeKcal !== null && <Tag>{Math.round(w.activeKcal)} kcal</Tag>}
        {loggedFacts(w, unit).map((fact) => <Tag key={fact}>{fact}</Tag>)}
      </div>
      <div className={GROUP} role="group" aria-label={`Effort for ${title}`}>
        {EFFORTS.map((e) => <Chip key={e.rpe} selected={w.rpe === e.rpe} disabled={busy}
          onClick={() => { void run(() => onRpe(w, w.rpe === e.rpe ? null : e.rpe)); }}>{e.label}</Chip>)}
      </div>
      <Button variant="danger" size="sm" className="self-start" disabled={busy}
        onClick={() => { void run(() => onDelete(w)); }}>Remove session</Button>
    </div>
  </Disclosure></li>;
}

export type ExerciseSectionProps = {
  workouts: Workout[] | null; offline: boolean; loading: boolean;
  onLog: (input: WorkoutLogInput) => Promise<boolean>; onDelete: (w: Workout) => Promise<boolean>;
  onRpe: (w: Workout, rpe: number | null) => Promise<boolean>;
};

export default function ExerciseSection({ workouts, offline, loading, onLog, onDelete, onRpe }: ExerciseSectionProps) {
  const recent = [...(workouts ?? [])].sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  const week = recent.length > 0 ? summarizeWorkouts(recent) : null, unit = preferredDistance(currentAccountOrNull());
  return <CardFrame as="section" className="jados-exercise" size="md" title="Exercise" meta={offline ? "Offline — last synced copy" : "Last 7 days"}>
    {loading && workouts === null && <p role="status" className={`m-0 ${MUTED}`}>Loading your sessions…</p>}
    {!loading && workouts === null && <p role="status" className={`m-0 ${MUTED}`}>Your sessions can’t be read right now.</p>}
    {workouts !== null && workouts.length === 0 && <EmptyState title="No sessions this week"
      body="Log one below, or sync workouts from Apple Health." />}
    {week && <div className="flex flex-col gap-2">
      <p className="m-0 text-caption text-charcoal">
        <span className="numeral">{week.sessions}</span> {week.sessions === 1 ? "session" : "sessions"} ·{" "}
        <span className="numeral">{week.minutes}</span> min ·{" "}
        <span className="numeral">{week.kcal !== null ? week.kcal.toLocaleString("en-US") : "—"}</span> kcal</p>
      {week.modalities.length > 0 && <div className="flex flex-wrap gap-1.5">
        {week.modalities.map((m) => <Tag key={m.modality}>{MODALITY_LABELS[m.modality]} · {m.minutes} min</Tag>)}
      </div>}
    </div>}
    <Training />
    {!offline && <Logger onLog={onLog} />}
    {recent.length > 0 && <ul className="m-0 flex list-none flex-col p-0" aria-label="Recent sessions">
      {recent.map((w) => <RecentRow key={w.id} workout={w} unit={unit} onDelete={onDelete} onRpe={onRpe} />)}
    </ul>}
  </CardFrame>;
}
