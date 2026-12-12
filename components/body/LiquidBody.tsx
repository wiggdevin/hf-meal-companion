"use client";

/**
 * The Lane 4 block of `/body`: Liquid Dynamic Nutrition, exercise, and sleep and recovery. The one
 * container that owns their data (`useLiquidBody`); each card draws props only.
 */
import ExerciseSection from "@/components/body/ExerciseSection";
import LiquidDynamicCard from "@/components/body/LiquidDynamicCard";
import NativeAppleHealthCard from "@/components/body/NativeAppleHealthCard";
import SleepRecoveryCard from "@/components/body/SleepRecoveryCard";
import { useLiquidBody } from "@/components/body/useLiquidBody";

export default function LiquidBody() {
  const data = useLiquidBody();
  const result = data.dynamic?.value ?? null;
  return (
    <>
      <NativeAppleHealthCard onSynced={data.retry} />
      <LiquidDynamicCard result={result} status={data.dynamicStatus}
        offline={data.dynamic?.offline ?? false} fetchedAt={data.dynamic?.fetchedAt ?? null}
        preferences={data.preferences} saving={data.savingPreferences}
        onChange={(next) => { void data.setPreferences(next); }} onRetry={data.retry} />
      <ExerciseSection workouts={data.workouts?.value ?? null} offline={data.workouts?.offline ?? false}
        loading={data.workouts === null} onLog={data.logWorkout} onDelete={data.removeWorkout}
        onRpe={data.setWorkoutRpe} />
      <SleepRecoveryCard nights={data.sleep?.value ?? null} recovery={result?.recoveryState ?? null}
        offline={data.sleep?.offline ?? false} loading={data.sleep === null} onLog={data.logSleep} />
    </>
  );
}
