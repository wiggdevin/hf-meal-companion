import { nightSchema, type Night } from "@/lib/health-week/schema";
import { stressLevels, resilienceLevels } from "@/lib/health/ring-signals";
import { localDateOf } from "@/lib/health/daily";

const number = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const duration = (v: unknown) => number(v) === undefined ? undefined : Math.round(Number(v) / 60);
export type Documents = Partial<Record<"sleep"|"readiness"|"activity"|"scores"|"oxygen"|"stress"|"resilience"|"workouts", unknown[]>>;

/** Keep measurements, never provider IDs, intervals or time series. */
export function ringNights(docs: Documents, start: string, today: string, zone: string, fromFile = false): Night[] {
  const result = new Map<string, Night>();
  const workouts = new Set<string>();
  const incompleteCalories = new Set<string>();
  const entry = (day: string): Night => {
    const n: Night = result.get(day) ?? { date: day, source: fromFile ? "oura_json" : "oura_sync", sleep: null, pulse: null, readiness: null, hrv: null };
    result.set(day, n);
    return n;
  };
  for (const [kind, documents] of Object.entries(docs)) {
    for (const raw of documents) {
      const d = raw as Record<string, unknown> | null;
      if (!d) continue;
      let date = d.day;
      if (kind === "sleep") {
        if (d.type && d.type !== "long_sleep") continue;
        if (typeof d.bedtime_end === "string" && Number.isFinite(Date.parse(d.bedtime_end))) {
          date = fromFile ? d.bedtime_end.slice(0,10) : localDateOf(d.bedtime_end, zone);
        } else if (!fromFile) continue;
      }
      if (typeof date !== "string" || date < start || date > today) {
        if (fromFile) throw new Error("Check Oura date");
        continue;
      }
      const n = entry(date);
      const detail: NonNullable<Night["detail"]> = n.detail ??= {};
      if (kind === "sleep") {
        const sleep = duration(d.total_sleep_duration);
        if (!sleep || sleep < (n.sleep ?? 0)) continue;
        n.sleep = sleep;
        n.hrv = number(d.average_hrv) ?? null;
        n.pulse = number(d.lowest_heart_rate) ?? null;
        n.inBed = duration(d.time_in_bed);
        detail.deep = duration(d.deep_sleep_duration);
        detail.light = duration(d.light_sleep_duration);
        detail.rem = duration(d.rem_sleep_duration);
        detail.awake = duration(d.awake_time);
        detail.efficiency = number(d.efficiency);
        detail.respiratoryRate = number(d.average_breath);
      } else if (kind === "activity") {
        n.steps = number(d.steps);
        n.active = number(d.active_calories);
        detail.activityScore = number(d.score);
      } else if (kind === "readiness") {
        n.readiness = number(d.score) ?? null;
        detail.tempDelta = number(d.temperature_deviation);
      } else if (kind === "oxygen") {
        detail.spo2 = number((d.spo2_percentage as { average?: unknown } | null)?.average);
      } else if (kind === "stress") {
        detail.stressHigh = duration(d.stress_high);
        detail.recoveryHigh = duration(d.recovery_high);
        detail.stressSummary = stressLevels.find(level => level === d.day_summary);
      } else if (kind === "resilience") {
        detail.resilience = resilienceLevels.find(level => level === d.level);
      } else if (kind === "workouts") {
        if (typeof d.start_datetime !== "string" || typeof d.end_datetime !== "string") continue;
        const min = (Date.parse(d.end_datetime) - Date.parse(d.start_datetime)) / 60000;
        const id = typeof d.id === "string" ? d.id : d.start_datetime + "/" + d.end_datetime;
        if (!(min > 0 && min <= 1440) || workouts.has(id)) continue;
        workouts.add(id);
        detail.workoutMinutes = (detail.workoutMinutes ?? 0) + Math.round(min);
        detail.workoutCount = (detail.workoutCount ?? 0) + 1;
        const kcal = number(d.calories);
        if (kcal == null || kcal < 0) incompleteCalories.add(date);
        else detail.workoutCalories = (detail.workoutCalories ?? 0) + kcal;
      } else if (kind === "scores") detail.sleepScore = number(d.score);
    }
  }
  return [...result.values()].flatMap((n) => {
    if (incompleteCalories.has(n.date)) delete n.detail?.workoutCalories;
    const all = [n.sleep, n.pulse, n.hrv, n.readiness, n.steps, n.active, ...Object.values(n.detail ?? {})];
    if (all.every(v => v == null)) return [];
    const parsed = nightSchema.safeParse(n);
    if (!parsed.success && fromFile) throw new Error("Check Oura measurements");
    return parsed.success ? [parsed.data] : [];
  });
}
