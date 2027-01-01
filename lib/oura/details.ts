import { nightSchema, type Night } from "@/lib/health-week/schema";
import { localDateOf } from "@/lib/health/daily";

const number = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const duration = (v: unknown) => number(v) === undefined ? undefined : Math.round(Number(v) / 60);
type Documents = { sleep: unknown[]; readiness: unknown[]; activity: unknown[]; scores: unknown[]; oxygen: unknown[] };

/** A user-requested preview only. Keep measurements, never provider IDs, intervals or time series. */
export function ringNights(docs: Documents, start: string, today: string, zone: string): Night[] {
  const result = new Map<string, Night>();
  const entry = (day: string): Night => {
    const n: Night = result.get(day) ?? { date: day, source: "oura_sync", sleep: null, pulse: null, readiness: null, hrv: null };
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
        if (typeof d.bedtime_end !== "string" || !Number.isFinite(Date.parse(d.bedtime_end))) continue;
        date = localDateOf(d.bedtime_end, zone);
      }
      if (typeof date !== "string" || date < start || date > today) continue;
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
      } else if (kind === "scores") detail.sleepScore = number(d.score);
    }
  }
  return [...result.values()].flatMap((n) => {
    const parsed = nightSchema.safeParse(n);
    return parsed.success ? [parsed.data] : [];
  });
}
