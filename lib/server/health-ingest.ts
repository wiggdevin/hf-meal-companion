import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { healthAutoExportBodySchema, healthIngestEnvelopeSchema, healthTimeZone, ianaTimeZoneSchema, REPLAY_WINDOW_MS,
  type DeletedHealthRecord, type HealthIngestResponse, type NormalizedSample, type NormalizedWorkout,
  type NormalizeResult } from "@/lib/health/contract";
import { normalizeHealthAutoExportRows, normalizeHealthKit, normalizeShortcut, normalizeWorkouts, type HaeNormalizeResult } from "@/lib/health/normalize";
import { withinReplayWindow } from "@/lib/health/replay";
import { HttpError } from "@/lib/server/auth";

export type ResolvedSource = { id: string; userId: string; kind: string };
export const HAE_FRESHNESS_WINDOW_DAYS = 8;
export const MAX_SAMPLE_AGE_MS = HAE_FRESHNESS_WINDOW_DAYS * 86_400_000;
export const payloadHash = (body: unknown): Buffer => createHash("sha256").update(JSON.stringify(body), "utf8").digest();
/** Retention rule (docs/decisions/2026-12-22-health-raw-retention.md): raw HealthKit steps and energy are kept
 *  for 400 days. An older one is skipped (never rejected: a rejection stops the phone's anchor). */
export const HEALTHKIT_BULK_WINDOW_DAYS = 400;
const HEALTHKIT_BULK_TYPES = new Set<NormalizedSample["type"]>(["active_energy", "basal_energy", "step_count"]);
type V2Parts = { workouts: NormalizedWorkout[]; deleted: DeletedHealthRecord[] } | null;

async function parsePayload(admin: SupabaseClient, source: ResolvedSource, body: unknown, now: Date): Promise<{ result: NormalizeResult; v2: V2Parts }> {
  const canonical = healthIngestEnvelopeSchema.safeParse(body);
  if (canonical.success) {
    const data = canonical.data;
    if (data.source_kind !== source.kind) throw new HttpError(403, "wrong_source_kind", "This token belongs to a different source kind.");
    if (!withinReplayWindow(data.sent_at, now, REPLAY_WINDOW_MS)) throw new HttpError(409, "replayed", "sent_at is outside the ten-minute window.");
    const zone = await admin.rpc("set_health_source_time_zone", { p_user_id: source.userId, p_source_id: source.id, p_time_zone: data.tz });
    if (zone.error) console.error("health source time zone update failed", { sourceId: source.id, error: zone.error });
    if (data.source_kind !== "apple_healthkit") return { result: normalizeShortcut(data, data.tz), v2: null };
    const isV2 = data.version === 2 || data.workouts !== undefined || data.deleted !== undefined;
    return { result: normalizeHealthKit(data, data.tz),
      v2: isV2 ? { workouts: normalizeWorkouts(data.workouts ?? [], data.tz, data.sent_at), deleted: data.deleted ?? [] } : null };
  }
  const shortcut = body as { source_kind?: unknown; tz?: unknown } | null;
  if (shortcut?.source_kind === "apple_health_shortcut" && !ianaTimeZoneSchema.safeParse(shortcut.tz).success) {
    throw new HttpError(422, "invalid_time_zone", "tz must be an IANA time zone.");
  }
  const hae = healthAutoExportBodySchema.safeParse(body);
  if (hae.success) {
    if (source.kind !== "health_auto_export") throw new HttpError(403, "wrong_source_kind", "This token belongs to a different source kind.");
    const ctx = await admin.rpc("health_ingest_time_zone_context", { p_user_id: source.userId, p_source_id: source.id });
    if (ctx.error) throw new HttpError(500, "internal", "could not load the health time zone");
    const row = (Array.isArray(ctx.data) ? ctx.data[0] : ctx.data) as { source_time_zone?: string | null; user_time_zone?: string | null } | null;
    const result = normalizeHealthAutoExportRows(hae.data, healthTimeZone(row?.source_time_zone, row?.user_time_zone, process.env.HEALTH_TZ), now);
    return { result: freshHealthAutoExport(result, now), v2: null };
  }
  throw new HttpError(422, "unprocessable", "Body is neither the ingest envelope nor an HAE export.");
}
function freshHealthAutoExport(result: HaeNormalizeResult, now: Date): NormalizeResult {
  const samples: NormalizedSample[] = []; const stale: NormalizeResult["rejected"] = [];
  result.samples.forEach((s, i) => {
    if (now.getTime() - Date.parse(s.start_time) > MAX_SAMPLE_AGE_MS) {
      for (const index of result.rows[i]) stale.push({ index, reason: "sample outside the 8-day freshness window" });
    } else samples.push(s);
  });
  return { samples, rejected: [...result.rejected, ...stale].sort((a, b) => a.index - b.index) };
}
function withinBulkWindow(samples: NormalizedSample[], now: Date): NormalizedSample[] {
  const oldest = now.getTime() - HEALTHKIT_BULK_WINDOW_DAYS * 86_400_000;
  return samples.filter((s) => !HEALTHKIT_BULK_TYPES.has(s.type) || Date.parse(s.end_time) >= oldest);
}
/** A workout the account removed stays removed. The RPC keeps that for each source, and a phone that connects again is a new source:
 *  it sends its history again. Only the same Apple Health workout id counts, never a similar time. */
async function withoutRemovedWorkouts(admin: SupabaseClient, source: ResolvedSource, workouts: NormalizedWorkout[]): Promise<NormalizedWorkout[]> {
  const ids = [...new Set(workouts.map((w) => w.vendor_workout_id))], removed = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin.from("health_workouts").select("vendor_workout_id").eq("user_id", source.userId)
      .in("vendor_workout_id", ids.slice(i, i + 100)).not("deleted_at", "is", null);
    if (error) { console.error("removed workouts read failed", { sourceId: source.id, code: error.code }); throw new HttpError(500, "internal", "could not check the workouts"); }
    for (const row of (data ?? []) as { vendor_workout_id: string }[]) removed.add(row.vendor_workout_id);
  }
  return workouts.filter((w) => !removed.has(w.vendor_workout_id));
}
export async function applyIngest(admin: SupabaseClient, source: ResolvedSource, body: unknown, now: Date = new Date()): Promise<HealthIngestResponse> {
  const { result, v2 } = await parsePayload(admin, source, body, now);
  const samples = source.kind === "apple_healthkit" ? withinBulkWindow(result.samples, now) : result.samples;
  const tooOld = result.samples.length - samples.length;
  const base = { p_user_id: source.userId, p_source_id: source.id, p_payload_hash: `\\x${payloadHash(body).toString("hex")}`, p_samples: samples };
  const workouts = v2 ? await withoutRemovedWorkouts(admin, source, v2.workouts) : [], left = (v2?.workouts.length ?? 0) - workouts.length;
  const recorded = v2 ? await admin.rpc("health_ingest_record_v2", { ...base, p_workouts: workouts, p_deleted: v2.deleted })
    : await admin.rpc("health_ingest_record", base);
  if (recorded.error) { console.error("health ingest record failed", { sourceId: source.id, code: recorded.error.code }); throw new HttpError(500, "internal", "could not apply the samples"); }
  type RecordRow = { event_id: string; is_new: boolean; accepted: number; updated: number; skipped: number; workouts_written?: number; workouts_skipped?: number; deleted?: number };
  const row = (Array.isArray(recorded.data) ? recorded.data[0] : recorded.data) as RecordRow | null;
  if (!row?.event_id) throw new HttpError(500, "internal", "could not record the ingest event");
  const extras = v2 ? { workouts: { written: row.is_new ? row.workouts_written ?? 0 : 0, skipped: row.is_new ? (row.workouts_skipped ?? 0) + left : 0 }, deleted: row.is_new ? row.deleted ?? 0 : 0 } : {};
  return row.is_new
    ? { event_id: row.event_id, status: "applied", accepted: row.accepted ?? 0, updated: row.updated ?? 0, skipped: (row.skipped ?? 0) + tooOld, rejected: result.rejected, ...extras }
    : { event_id: row.event_id, status: "duplicate", accepted: 0, updated: 0, skipped: 0, rejected: [], ...extras };
}
