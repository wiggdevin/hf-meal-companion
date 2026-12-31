"use client";
import ExerciseSection from "@/components/body/ExerciseSection";
import LiquidDynamicCard from "@/components/body/LiquidDynamicCard";
import SleepRecoveryCard from "@/components/body/SleepRecoveryCard";
import { localDate, useLiquidBody } from "@/components/body/useLiquidBody";

export default function LiquidBody() {
  const d = useLiquidBody();
  const result = d.dynamic?.value ?? null;
  return <>
    <LiquidDynamicCard result={result} status={d.dynamicStatus} offline={d.dynamic?.offline ?? false}
      fetchedAt={d.dynamic?.fetchedAt ?? null} preferences={d.preferences} saving={d.savingPreferences}
      onChange={(next) => { void d.setPreferences(next); }} onRetry={d.retry} />
    <ExerciseSection workouts={d.workouts?.value ?? null} offline={d.workouts?.offline ?? false}
      loading={d.workouts === null} onLog={d.logWorkout} onDelete={d.removeWorkout} onRpe={d.setWorkoutRpe} />
    <SleepRecoveryCard nights={d.sleep?.value ?? null} today={localDate()} recovery={result?.recoveryState ?? null}
      offline={d.sleep?.offline ?? false} loading={d.sleep === null}
      onSave={d.saveSleep} onRemove={d.removeSleep} onRestore={d.restoreSleep} />
  </>;
}
