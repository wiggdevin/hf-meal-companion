// Normalizes Health Auto Export, Shortcut, and HealthKit payloads into canonical samples/workouts.
import {
  healthIngestSampleSchema, healthKitIngestSampleSchema, type NormalizedSample,
  type NormalizedWorkout, type NormalizeResult, type SampleType, type WorkoutIngest,
} from "@/lib/health/contract";
import { localDateOf } from "@/lib/health/daily";
import { toCanonical } from "@/lib/health/units";

// `basal_energy_burned` is intentionally omitted (Oura/HealthKit only).
const HAE_METRIC_TYPES: Record<string, SampleType> = {
  step_count: "step_count", active_energy: "active_energy",
  "weight_&_body_mass": "body_mass", weight_body_mass: "body_mass",
  resting_heart_rate: "resting_heart_rate", heart_rate_variability: "hrv_sdnn", sleep_analysis: "sleep_asleep",
};
const HAE_ADDITIVE_TYPES = new Set<SampleType>(["step_count", "active_energy"]);
export type HaeNormalizeResult = NormalizeResult & { rows: number[][] };
type FoldedDay = { sample: NormalizedSample; rows: number[] };

function haeInstant(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*([+-]\d{2}):?(\d{2})$/.exec(raw.trim());
  const ms = Date.parse(m ? `${m[1]}T${m[2]}${m[3]}:${m[4]}` : raw);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
const finite = (raw: unknown): number | null => (typeof raw === "number" && Number.isFinite(raw) ? raw : null);
const hourAfter = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString();

function foldPair(prior: NormalizedSample, sample: NormalizedSample): NormalizedSample {
  if (HAE_ADDITIVE_TYPES.has(sample.type)) {
    const earliest = Date.parse(sample.start_time) < Date.parse(prior.start_time) ? sample : prior;
    return { ...earliest, value: prior.value + sample.value, end_time: Date.parse(sample.end_time) > Date.parse(prior.end_time) ? sample.end_time : prior.end_time };
  }
  if (sample.type === "sleep_asleep" || sample.type === "sleep_in_bed") return sample.value > prior.value ? sample : prior;
  return Date.parse(sample.start_time) >= Date.parse(prior.start_time) ? sample : prior;
}

function foldHealthAutoExportDays(entries: { sample: NormalizedSample; row: number }[]): FoldedDay[] {
  const folded = new Map<string, FoldedDay>();
  for (const { sample, row } of entries) {
    const prior = folded.get(sample.vendor_sample_id!);
    if (prior) { prior.sample = foldPair(prior.sample, sample); prior.rows.push(row); }
    else folded.set(sample.vendor_sample_id!, { sample, rows: [row] });
  }
  return [...folded.values()];
}

export function normalizeHealthAutoExport(payload: unknown, tz: string, receivedAt: Date = new Date()): NormalizeResult {
  const { samples, rejected } = normalizeHealthAutoExportRows(payload, tz, receivedAt);
  return { samples, rejected };
}

export function normalizeHealthAutoExportRows(payload: unknown, tz: string, receivedAt: Date = new Date()): HaeNormalizeResult {
  const metrics = (payload as { data?: { metrics?: unknown } })?.data?.metrics;
  if (!Array.isArray(metrics)) return { samples: [], rows: [], rejected: [{ index: -1, reason: "not a Health Auto Export payload" }] };

  const samples: { sample: NormalizedSample; row: number }[] = [];
  const rejected: NormalizeResult["rejected"] = [];
  let index = 0;
  for (const metric of metrics) {
    const m = metric as { name?: unknown; units?: unknown; data?: unknown };
    const type = typeof m.name === "string" ? HAE_METRIC_TYPES[m.name] : undefined;
    const rows = Array.isArray(m.data) ? m.data : [];
    if (!type) { rejected.push({ index, reason: `unknown metric ${String(m.name)}` }); index += Math.max(rows.length, 1); continue; }
    const unit = typeof m.units === "string" ? m.units : "";
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      const at = haeInstant(r.date);
      if (!at) { rejected.push({ index, reason: "bad timestamp" }); index += 1; continue; }
      const device = typeof r.source === "string" ? r.source : undefined;
      if (type === "sleep_asleep") {
        const [start, end, asleep] = [haeInstant(r.sleepStart) ?? at, haeInstant(r.sleepEnd) ?? at, finite(r.asleep)];
        const sleepType: SampleType = asleep !== null ? "sleep_asleep" : "sleep_in_bed";
        const hours = asleep ?? finite(r.inBed);
        if (hours === null) rejected.push({ index, reason: "no sleep value" });
        else samples.push({ row: index, sample: { type: sleepType, ...toCanonical(sleepType, hours, unit || "hr"), start_time: start, end_time: end, device_label: device, tz, vendor_sample_id: `hae:${sleepType}:${localDateOf(start, tz)}`, vendor_updated_at: receivedAt.toISOString() } });
      } else if (typeof r.qty !== "number" || !Number.isFinite(r.qty)) {
        rejected.push({ index, reason: "value is not a number" });
      } else {
        try {
          samples.push({ row: index, sample: { type, ...toCanonical(type, r.qty, unit), start_time: at, end_time: type === "body_mass" ? at : hourAfter(at), device_label: device, tz, vendor_sample_id: `hae:${type}:${localDateOf(at, tz)}`, vendor_updated_at: receivedAt.toISOString() } });
        } catch (e) { rejected.push({ index, reason: e instanceof Error ? e.message : "bad sample" }); }
      }
      index += 1;
    }
  }
  const days = foldHealthAutoExportDays(samples);
  return { samples: days.map((d) => d.sample), rows: days.map((d) => d.rows), rejected };
}

export const normalizeShortcut = (payload: unknown, tz: string): NormalizeResult => normalizeEnvelope(payload, tz, "shortcut");
// HealthKit omits default vendor_sample_id so sleep stages never collapse into one daily row.
export const normalizeHealthKit = (payload: unknown, tz: string): NormalizeResult => normalizeEnvelope(payload, tz, "healthkit");

function normalizeEnvelope(payload: unknown, tz: string, kind: "shortcut" | "healthkit"): NormalizeResult {
  const raw = Array.isArray(payload) ? payload : (payload as { samples?: unknown })?.samples;
  const sentAt = Array.isArray(payload) ? undefined : (payload as { sent_at?: unknown })?.sent_at;
  if (!Array.isArray(raw)) return { samples: [], rejected: [{ index: -1, reason: "not a Shortcut payload" }] };
  const schema = kind === "healthkit" ? healthKitIngestSampleSchema : healthIngestSampleSchema;
  const samples: NormalizedSample[] = [];
  const rejected: NormalizeResult["rejected"] = [];
  raw.forEach((entry, index) => {
    const parsed = schema.safeParse(entry);
    if (!parsed.success) { rejected.push({ index, reason: `schema: ${parsed.error.issues[0]?.path.join(".") ?? "sample"}` }); return; }
    const s = parsed.data;
    if (Date.parse(s.end_time) < Date.parse(s.start_time)) { rejected.push({ index, reason: "end_time before start_time" }); return; }
    try {
      const vendorId = s.vendor_sample_id ?? (kind === "shortcut" ? `shortcut:${s.type}:${localDateOf(s.start_time, tz)}` : undefined);
      samples.push({
        type: s.type, ...toCanonical(s.type, s.value, s.unit), start_time: s.start_time, end_time: s.end_time,
        ...(vendorId ? { vendor_sample_id: vendorId } : {}),
        vendor_updated_at: s.vendor_updated_at ?? (typeof sentAt === "string" ? sentAt : undefined), device_label: s.device_label, tz,
      });
    } catch (e) { rejected.push({ index, reason: e instanceof Error ? e.message : "bad sample" }); }
  });
  return { samples, rejected };
}

export const normalizeWorkouts = (workouts: readonly WorkoutIngest[], tz: string, sentAt?: string): NormalizedWorkout[] =>
  workouts.map((w) => ({
    vendor_workout_id: w.vendor_workout_id, modality: w.modality, title: w.title ?? null,
    start_time: new Date(Date.parse(w.start_time)).toISOString(), end_time: new Date(Date.parse(w.end_time)).toISOString(),
    tz, active_kcal: w.active_kcal ?? null, distance_m: w.distance_m ?? null, avg_hr_bpm: w.avg_hr_bpm ?? null,
    vendor_updated_at: w.vendor_updated_at ?? sentAt ?? null,
  }));
