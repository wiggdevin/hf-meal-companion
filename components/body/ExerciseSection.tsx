"use client";

/**
 * Exercise on `/body` (Lane 4). Props only: the week's sessions, a one-tap logger and the recent
 * list. A HealthKit session keeps its vendor time, type and energy; only its effort can change
 * here, and removing it hides it on every device. A hand-logged session ends now and runs back
 * the chosen minutes.
 */
import { useState } from "react";
import { Button, CardFrame, Chip, Disclosure, EmptyState } from "@/components/ui";
import Training from "@/components/jados/Training";
import Field from "@/components/ui/Field";
import Tag from "@/components/ui/Tag";
import { WORKOUT_MODALITIES, type WorkoutModality } from "@/lib/health/contract";
import {
  MODALITY_LABELS, WORKOUT_PRESET_MINUTES, summarizeWorkouts, workoutMinutes, type Workout,
} from "@/lib/health/workouts";
import { lastSeen } from "@/lib/health/last-seen";
import type { WorkoutLogInput } from "@/components/body/useLiquidBody";

const MUTED = "text-tiny font-normal text-muted";

/** Effort as words, stored as the RPE the engine reads. */
export const EFFORTS: { label: string; rpe: number }[] = [
  { label: "Easy", rpe: 3 }, { label: "Moderate", rpe: 5 }, { label: "Hard", rpe: 7 }, { label: "All out", rpe: 9 },
];

export function sourceLabel(source: string): string {
  if (source === "manual") return "Logged here";
  if (source === "apple_healthkit") return "Apple Health";
  if (source === "oura") return "Oura";
  return "Device";
}

export function parseKcal(text: string): number | null {
  const value = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 && value <= 10_000 ? Math.round(value) : null;
}

function WeekSummary({ workouts }: { workouts: Workout[] }) {
  const week = summarizeWorkouts(workouts);
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-caption text-charcoal">
        <span className="numeral">{week.sessions}</span> {week.sessions === 1 ? "session" : "sessions"} ·{" "}
        <span className="numeral">{week.minutes}</span> min
        {week.kcal !== null
          ? <> · <span className="numeral">{week.kcal.toLocaleString("en-US")}</span> kcal</>
          : <> · <span className="numeral">—</span> kcal</>}
      </p>
      {week.modalities.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {week.modalities.map((m) => <Tag key={m.modality}>{MODALITY_LABELS[m.modality]} · {m.minutes} min</Tag>)}
        </div>
      )}
    </div>
  );
}

function Logger({ onLog }: { onLog: (input: WorkoutLogInput) => Promise<boolean> }) {
  const [modality, setModality] = useState<WorkoutModality>("strength");
  const [minutes, setMinutes] = useState<number>(30);
  const [rpe, setRpe] = useState<number | null>(null);
  const [kcal, setKcal] = useState("");
  const [status, setStatus] = useState<"idle" | "pending" | "success" | "error">("idle");
  const log = async () => {
    setStatus("pending");
    const ok = await onLog({ modality, minutes, rpe, activeKcal: parseKcal(kcal) });
    setStatus(ok ? "success" : "error");
    if (ok) { setKcal(""); setRpe(null); }
  };
  return (
    <CardFrame as="div" size="sm" title="Log a session" titleAs="h3">
      <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="Type">
        {WORKOUT_MODALITIES.map((m) => (
          <Chip key={m} selected={modality === m} onClick={() => setModality(m)}>{MODALITY_LABELS[m]}</Chip>
        ))}
      </div>
      <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="Minutes">
        {WORKOUT_PRESET_MINUTES.map((m) => (
          <Chip key={m} selected={minutes === m} onClick={() => setMinutes(m)}>{m} m</Chip>
        ))}
      </div>
      <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="Effort (optional)">
        {EFFORTS.map((e) => (
          <Chip key={e.rpe} selected={rpe === e.rpe} onClick={() => setRpe(rpe === e.rpe ? null : e.rpe)}>{e.label}</Chip>
        ))}
      </div>
      <Field id="workout-kcal" label="Active energy (optional)" inputMode="numeric" placeholder="kcal"
        value={kcal} onChange={(e) => setKcal(e.target.value)}
        error={kcal.trim() !== "" && parseKcal(kcal) === null ? "Enter a number of kcal." : null} />
      <Button variant="primary" status={status} onClick={() => { void log(); }}
        disabled={kcal.trim() !== "" && parseKcal(kcal) === null}>
        Log {minutes} min of {MODALITY_LABELS[modality].toLowerCase()}
      </Button>
      {status === "error" && <p role="alert" className="m-0 text-tiny text-alert">Couldn&apos;t save. Try again.</p>}
    </CardFrame>
  );
}

function RecentRow({ workout, onDelete, onRpe }: { workout: Workout;
  onDelete: (w: Workout) => Promise<boolean>; onRpe: (w: Workout, rpe: number | null) => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<boolean>) => { setBusy(true); await work(); setBusy(false); };
  const title = workout.title ?? MODALITY_LABELS[workout.modality];
  return (
    <li className="list-row">
      <Disclosure variant="row" title={title} truncate
        aside={`${workoutMinutes(workout)} min · ${lastSeen(workout.end)}`}>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag tone={workout.source === "manual" ? "olive" : "sage"}>{sourceLabel(workout.source)}</Tag>
            {workout.activeKcal !== null && <Tag>{Math.round(workout.activeKcal)} kcal</Tag>}
          </div>
          <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label={`Effort for ${title}`}>
            {EFFORTS.map((e) => (
              <Chip key={e.rpe} selected={workout.rpe === e.rpe} disabled={busy}
                onClick={() => { void run(() => onRpe(workout, workout.rpe === e.rpe ? null : e.rpe)); }}>
                {e.label}
              </Chip>
            ))}
          </div>
          <Button variant="danger" size="sm" className="self-start" disabled={busy}
            onClick={() => { void run(() => onDelete(workout)); }}>Remove session</Button>
        </div>
      </Disclosure>
    </li>
  );
}

export type ExerciseSectionProps = {
  workouts: Workout[] | null; offline: boolean; loading: boolean;
  onLog: (input: WorkoutLogInput) => Promise<boolean>;
  onDelete: (workout: Workout) => Promise<boolean>;
  onRpe: (workout: Workout, rpe: number | null) => Promise<boolean>;
};

export default function ExerciseSection({ workouts, offline, loading, onLog, onDelete, onRpe }: ExerciseSectionProps) {
  const recent = [...(workouts ?? [])].sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  return (
    <CardFrame as="section" className="jados-exercise" size="md" title="Exercise" meta={offline ? "Offline — last synced copy" : "Last 7 days"}>
      {loading && workouts === null && <p role="status" className={`m-0 ${MUTED}`}>Loading your sessions…</p>}
      {workouts !== null && workouts.length === 0 && (
        <EmptyState title="No sessions this week" body="Log one below, or sync workouts from Apple Health." />
      )}
      {recent.length > 0 && <WeekSummary workouts={recent} />}
      <Training />
      {!offline && <Logger onLog={onLog} />}
      {recent.length > 0 && (
        <ul className="m-0 flex list-none flex-col p-0" aria-label="Recent sessions">
          {recent.map((w) => <RecentRow key={w.id} workout={w} onDelete={onDelete} onRpe={onRpe} />)}
        </ul>
      )}
    </CardFrame>
  );
}
