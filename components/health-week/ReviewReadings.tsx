import type { ReactNode } from "react";
import type { Night } from "@/lib/health-week/schema";

export function ReviewReadings({ nights, remove }: { nights: Night[]; remove?: (n: Night) => ReactNode }) {
  return nights.map(n => {
    const d = n.detail;
    const readings = [
      ["Time asleep", n.sleep, "min"], ["Time in bed", n.inBed, "min"],
      ["HRV", n.hrv, "ms"], ["Resting pulse", n.pulse, "bpm"], ["Readiness", n.readiness, "/ 100"],
      ["Steps", n.steps, ""], ["Active energy", n.active, "kcal"], ["Sleep score", d?.sleepScore, "/ 100"],
      ["Activity score", d?.activityScore, "/ 100"], ["Deep sleep", d?.deep, "min"], ["Light sleep", d?.light, "min"],
      ["REM sleep", d?.rem, "min"], ["Awake", d?.awake, "min"], ["Sleep efficiency", d?.efficiency, "%"],
      ["Temperature deviation", d?.tempDelta, "°C"], ["Average oxygen saturation", d?.spo2, "%"],
      ["Respiratory rate", d?.respiratoryRate, "breaths per minute"],
      ["Stress", d?.stressSummary, ""], ["High stress", d?.stressHigh, "min"], ["Restorative time", d?.recoveryHigh, "min"],
      ["Resilience", d?.resilience, ""], ["Workouts", d?.workoutCount, ""],
      ["Workout time", d?.workoutMinutes, "min"], ["Workout energy", d?.workoutCalories, "kcal"],
    ].filter(([, value]) => value != null);
    return <details key={n.date}>
      <summary>{n.date} · {readings.length} {readings.length === 1 ? "reading" : "readings"}</summary>
      <dl className="m-0">{readings.map(([label, value, unit]) => <div key={label} className="flex flex-wrap justify-between gap-2 py-1">
        <dt>{label}</dt><dd className="m-0 tabular-nums">{value} {unit}</dd>
      </div>)}</dl>
      {remove?.(n)}
    </details>;
  });
}
