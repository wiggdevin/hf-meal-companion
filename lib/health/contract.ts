// Wire contract schemas and types for health ingest, daily rollup, and Oura sync routes.
import { signalTypes } from "./ring-signals";
import { z } from "zod";

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

// Swift also reads the leading literal list from this declaration. Phone upload
// allowlists below stay narrower than the complete health_samples read vocabulary.
export const SAMPLE_TYPES = [
  "body_mass", "step_count", "active_energy", "basal_energy", "sleep_asleep", "sleep_in_bed", "resting_heart_rate", "hrv_sdnn", "readiness_score",
  ...Object.values(signalTypes).map(([type]) => type),
] as const;
export type SampleType = (typeof SAMPLE_TYPES)[number];
export const INGEST_SAMPLE_TYPES = ["body_mass", "step_count", "active_energy", "sleep_asleep", "sleep_in_bed", "resting_heart_rate", "hrv_sdnn"] as const;
const INGEST_UNITS = ["kg", "lb", "count", "kcal", "min", "bpm", "ms"] as const;
const INGEST_SOURCE_KINDS = ["health_auto_export", "apple_health_shortcut", "apple_healthkit"] as const;
const HEALTHKIT_SAMPLE_TYPES = [...INGEST_SAMPLE_TYPES, "basal_energy"] as const;
export const WORKOUT_MODALITIES = ["strength", "endurance", "hiit", "recovery", "other"] as const;
export type WorkoutModality = (typeof WORKOUT_MODALITIES)[number];

export const DEFAULT_TZ = "UTC";
export const REPLAY_WINDOW_MS = 600_000;
export const MAX_INGEST_BYTES = 2 * 1024 * 1024;
export { MAX_DAILY_WINDOW_DAYS } from "@/lib/body-window";
export const MAX_WORKOUT_KCAL = 10_000;
const [MAX_SAMPLES_PER_PAYLOAD, MAX_WORKOUTS_PER_PAYLOAD, MAX_DELETED_PER_PAYLOAD] = [5000, 500, 5000];

const isoInstant = z.string().min(1).max(64).refine((s) => !Number.isNaN(Date.parse(s)), "not an ISO 8601 timestamp");
const isoDate = z.string().refine(isCalendarDate, "expected a real date, YYYY-MM-DD");

export function isIanaTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: value }).format(0); return true; } catch { return false; }
}
export const healthTimeZone = (sourceTz?: string | null, userTz?: string | null, envTz?: string | null): string =>
  [sourceTz, userTz, envTz, DEFAULT_TZ].find(isIanaTimeZone) ?? DEFAULT_TZ;
export const ianaTimeZoneSchema = z.string().min(1).max(64).refine(isIanaTimeZone, "expected an IANA time zone");

export const healthIngestSampleSchema = z.object({
  type: z.enum(INGEST_SAMPLE_TYPES), value: z.number().finite(), unit: z.enum(INGEST_UNITS),
  start_time: isoInstant, end_time: isoInstant, vendor_sample_id: z.string().min(1).max(200).optional(),
  vendor_updated_at: isoInstant.optional(), device_label: z.string().min(1).max(120).optional(),
});
export const healthKitIngestSampleSchema = healthIngestSampleSchema.extend({ type: z.enum(HEALTHKIT_SAMPLE_TYPES) });

const workoutIngestSchema = z.object({
  vendor_workout_id: z.string().min(1).max(200), modality: z.enum(WORKOUT_MODALITIES), title: z.string().min(1).max(120).optional(),
  start_time: isoInstant, end_time: isoInstant, active_kcal: z.number().finite().min(0).max(MAX_WORKOUT_KCAL).optional(),
  distance_m: z.number().finite().min(0).optional(), avg_hr_bpm: z.number().finite().gt(0).lt(300).optional(),
  vendor_updated_at: isoInstant.optional(),
}).refine((w) => Date.parse(w.end_time) > Date.parse(w.start_time), { message: "end_time must be after start_time", path: ["end_time"] });
export type WorkoutIngest = z.infer<typeof workoutIngestSchema>;

const deletedHealthRecordSchema = z.object({ kind: z.enum(["sample", "workout"]), vendor_id: z.string().min(1).max(200) });
export type DeletedHealthRecord = z.infer<typeof deletedHealthRecordSchema>;

const ingestFields = {
  source_kind: z.enum(INGEST_SOURCE_KINDS), sent_at: isoInstant, tz: ianaTimeZoneSchema,
  version: z.literal(2).optional(),
  workouts: z.array(workoutIngestSchema).max(MAX_WORKOUTS_PER_PAYLOAD).optional(),
  deleted: z.array(deletedHealthRecordSchema).max(MAX_DELETED_PER_PAYLOAD).optional(),
};

function healthKitExtrasOnly(body: { source_kind: string; version?: 2; workouts?: unknown[]; deleted?: unknown[] }, ctx: z.RefinementCtx): void {
  if (body.source_kind === "apple_healthkit") return;
  for (const key of ["version", "workouts", "deleted"] as const) {
    if (body[key] !== undefined) ctx.addIssue({ code: "custom", path: [key], message: `${key} is for apple_healthkit only` });
  }
}

export const healthIngestBodySchema = z.object({
  ...ingestFields, samples: z.array(healthKitIngestSampleSchema).max(MAX_SAMPLES_PER_PAYLOAD),
}).superRefine((body, ctx) => {
  healthKitExtrasOnly(body, ctx);
  if (body.source_kind === "apple_healthkit") return;
  body.samples.forEach((s, i) => {
    if (s.type === "basal_energy") ctx.addIssue({ code: "custom", path: ["samples", i, "type"], message: "basal_energy is accepted from apple_healthkit only" });
  });
});

export const healthIngestEnvelopeSchema = z.object({
  ...ingestFields, samples: z.array(z.unknown()).max(MAX_SAMPLES_PER_PAYLOAD),
}).superRefine(healthKitExtrasOnly);
export const healthAutoExportBodySchema = z.object({ data: z.object({ metrics: z.array(z.unknown()).max(64) }) });
export const dailyQuerySchema = z.object({ from: isoDate, to: isoDate });

export type HealthIngestResponse = {
  event_id: string; status: "applied" | "duplicate"; accepted: number; updated: number; skipped: number;
  rejected: { index: number; reason: string }[]; workouts?: { written: number; skipped: number }; deleted?: number;
};
export type DailyHealthRow = {
  local_date: string; steps: number | null; active_kcal: number | null; sleep_minutes: number | null;
  body_mass_kg: number | null; sources: string[]; resting_heart_rate: number | null; hrv_sdnn: number | null;
  readiness_score: number | null; provenance: Record<string, { kind: string; end: string }>;
  /** Each sleep that began on this date, with its real start and end. `sleep_minutes` is the whole date: it can add up two nights and a nap. */
  sleeps?: DailySleep[];
  /** Opt-in, wake-day summary. No manual sleep notes, device IDs or bed/wake timestamps. */
  morning?: RecoveryMorning;
  /** Supplementary measurements on the wake or activity date. */
  detail?: import("./ring-signals").RingDetail;
};
type RingSleep = { hrv: number | null; rhr: number | null; inBed: number | null };
export type DailySleep = { minutes: number; start: string; end: string; kind: string; ring?: RingSleep };
export type RecoveryMorning = RingSleep & {
  minutes: number | null; sleepSource: string | null; disputed: boolean;
  hrvSource: string | null; rhrSource: string | null;
};
export type DailyHealthResponse = {
  days: DailyHealthRow[];
  sources: { id: string; kind: string; device_label: string | null; last_received_at: string | null; revoked: boolean }[];
};
export type OuraPullResponse = {
  users: number; sources: number;
  results: { user_id: string; inserted: number; updated: number; skipped: number; error?: string }[];
  incomplete?: true; busy?: true;
};
export type JobResponse = { ok: boolean; ran: number; skipped: number };
export type NormalizedSample = {
  type: SampleType; value: number; unit: string; start_time: string; end_time: string;
  vendor_sample_id?: string; vendor_updated_at?: string; device_label?: string; tz: string; source_kind?: string;
};
export type NormalizeResult = { samples: NormalizedSample[]; rejected: { index: number; reason: string }[] };
export type NormalizedWorkout = {
  vendor_workout_id: string; modality: WorkoutModality; title: string | null; start_time: string; end_time: string;
  tz: string; active_kcal: number | null; distance_m: number | null; avg_hr_bpm: number | null; vendor_updated_at: string | null;
};
export type OauthTokens = { access_token: string; refresh_token: string; expires_at: string; scope: string };
