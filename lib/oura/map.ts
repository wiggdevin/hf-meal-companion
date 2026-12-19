/** Oura v2 documents → canonical health samples keyed by `<doc.id>:<type>`. */
import { DEFAULT_TZ, type NormalizedSample, type SampleType } from "@/lib/health/contract";
import { toCanonical } from "@/lib/health/units";
import { localDateOf } from "@/lib/health/daily";
export const OURA_DEVICE_LABEL = "Oura";
const OURA_SYNTHETIC_DAY_TZ = "UTC";
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const sample = (id: string, type: SampleType, value: number, unit: string, start: string, end: string, tz: string): NormalizedSample => ({
  type, ...toCanonical(type, value, unit), start_time: new Date(start).toISOString(),
  end_time: new Date(end).toISOString(), vendor_sample_id: `${id}:${type}`, device_label: OURA_DEVICE_LABEL, tz,
});
const onDay = (iso: string, day: string, tz: string): boolean => {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  try { return localDateOf(new Date(ms).toISOString(), tz) === day; } catch { return false; }
};
function collect(
  id: string, entries: [SampleType, unknown, string][], start: string, end: string, tz: string,
): NormalizedSample[] {
  return entries.flatMap(([type, raw, unit]) => {
    const v = num(raw);
    return v === null ? [] : [sample(id, type, v, unit, start, end, tz)];
  });
}
export function ouraSleepToSamples(doc: unknown, tz: string = DEFAULT_TZ): NormalizedSample[] {
  const d = doc as Record<string, unknown> | null;
  if (!d || typeof d.id !== "string" || typeof d.bedtime_start !== "string" || typeof d.bedtime_end !== "string") return [];
  return collect(d.id, [
    ["sleep_asleep", d.total_sleep_duration, "s"], ["sleep_in_bed", d.time_in_bed, "s"],
    ["resting_heart_rate", d.lowest_heart_rate, "bpm"], ["hrv_sdnn", d.average_hrv, "ms"],
  ], d.bedtime_start, d.bedtime_end, tz);
}
export function ouraActivityToSamples(doc: unknown): NormalizedSample[] {
  const d = doc as Record<string, unknown> | null;
  if (!d || typeof d.id !== "string" || typeof d.day !== "string") return [];
  return collect(d.id, [["step_count", d.steps, "count"], ["active_energy", d.active_calories, "kcal"]],
    `${d.day}T00:00:00Z`, `${d.day}T23:59:59Z`, OURA_SYNTHETIC_DAY_TZ);
}
export function ouraReadinessToSamples(doc: unknown, tz: string = DEFAULT_TZ): NormalizedSample[] {
  const d = doc as Record<string, unknown> | null;
  if (!d || typeof d.id !== "string" || typeof d.day !== "string") return [];
  const real = typeof d.timestamp === "string" && onDay(d.timestamp, d.day, tz) ? d.timestamp : null;
  const at = real ?? `${d.day}T00:00:00Z`;
  return collect(d.id, [["readiness_score", d.score, "score"]], at, at, real ? tz : OURA_SYNTHETIC_DAY_TZ);
}
