import type { SupabaseClient } from "@supabase/supabase-js";
import { readByDateChunks } from "@/lib/server/date-chunks";
import { readKeysetPages } from "@/lib/server/query-helpers";
import type { DailyHealthResponse, DailyHealthRow, NormalizedSample, SampleType } from "@/lib/health/contract";
import { emptyDay, healthKitSleepDates, localDateOf, reconcileHourlyTotals, rollUpDay } from "@/lib/health/daily";
import { addSignal, type RingDetail } from "@/lib/health/ring-signals";
import { toCanonical } from "@/lib/health/units";

const DAY_MS = 86_400_000;
const SAMPLE_COLUMNS = "type, value, unit, start_time, end_time, tz, device_label, vendor_sample_id, health_sources(kind), id";
export function eachLocalDate(from: string, to: string): string[] {
  const start = Date.parse(`${from}T00:00:00Z`); const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return [];
  const dates: string[] = [];
  for (let t = start; t <= end; t += DAY_MS) dates.push(new Date(t).toISOString().slice(0, 10));
  return dates;
}
type SampleRow = {
  id: string; type: string; value: number; unit: string; start_time: string;
  end_time: string; tz: string; device_label: string | null; vendor_sample_id: string | null; health_sources: { kind: string } | null;
};
async function rawSamples(client: SupabaseClient, userId: string, from: string, to: string, detail: Map<string, RingDetail>, types?: readonly SampleType[]): Promise<NormalizedSample[]> {
  const lower = new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS).toISOString();
  const upper = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS).toISOString();
  const samples: NormalizedSample[] = [];
  let after: { start_time: string; id: string } | null = null;
  await readKeysetPages<SampleRow>(1000, (limit) => {
    let q = client.from("health_samples").select(SAMPLE_COLUMNS).eq("user_id", userId)
      .gte("start_time", lower).lt("start_time", upper).order("start_time", { ascending: true }).order("id", { ascending: true });
    if (types) q = q.in("type", types as SampleType[]);
    if (after) q = q.or(`start_time.gt.${after.start_time},and(start_time.eq.${after.start_time},id.gt.${after.id})`);
    return q.limit(limit);
  }, (page) => {
    for (const r of page) {
      if (r.health_sources?.kind === "oura") {
        const date = r.start_time.slice(0, 10);
        const values = detail.get(date) ?? {};
        if (addSignal(values, r.type, Number(r.value), r.unit)) {
          detail.set(date, values);
          continue;
        }
      }
      samples.push({ type: r.type as NormalizedSample["type"], value: Number(r.value), unit: r.unit,
        start_time: r.start_time, end_time: r.end_time, tz: r.tz, device_label: r.device_label ?? undefined,
        vendor_sample_id: r.vendor_sample_id ?? undefined, source_kind: r.health_sources?.kind ?? undefined });
    }
    const last = page.at(-1); if (last) after = { start_time: last.start_time, id: String(last.id) };
  }, (error) => { throw error; });
  return samples;
}
/** `types` reads those figures only, for a long range that needs no other. */
export async function mergedDays(client: SupabaseClient, userId: string, from: string, to: string, types?: readonly SampleType[]): Promise<DailyHealthRow[]> {
  const details = new Map<string, RingDetail>();
  const samples = reconcileHourlyTotals(await rawSamples(client, userId, from, to, details, types), (s) => s.source_kind);
  const buckets = new Map<string, NormalizedSample[]>();
  const sleepDates = healthKitSleepDates(samples);
  for (const s of samples) {
    const d = sleepDates.get(s) ?? localDateOf(s.start_time, s.tz);
    (buckets.get(d) ?? buckets.set(d, []).get(d)!).push(s);
  }
  return eachLocalDate(from, to).map(d => {
    const b = buckets.get(d), detail = details.get(d);
    const row = !b?.length ? emptyDay(d) : rollUpDay(b, b[0].tz);
    return detail ? { ...row, detail } : row;
  });
}
export async function weighInsKg(client: SupabaseClient, userId: string, from: string, to: string) {
  const data = await readByDateChunks(from, to, async (start, end) => {
    const { data: rows, error } = await client.from("weigh_ins").select("local_date, value, unit, source_kind")
      .eq("user_id", userId).gte("local_date", start).lt("local_date", new Date(Date.parse(`${end}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10));
    if (error) throw error;
    return (rows ?? []) as { local_date: string; value: number; unit: string; source_kind?: string | null }[];
  });
  const deviceDays = new Set(data.filter((r) => r.source_kind !== "manual").map((r) => r.local_date));
  return data.filter((r) => r.source_kind !== "manual" || !deviceDays.has(r.local_date))
    .map((r) => ({ date: r.local_date, kg: toCanonical("body_mass", Number(r.value), r.unit).value }))
    .sort((a, b) => a.date.localeCompare(b.date));
}
export async function listSources(client: SupabaseClient, userId: string): Promise<DailyHealthResponse["sources"]> {
  const { data, error } = await client.from("health_source_status").select("id, kind, device_label, revoked_at, last_received_at").eq("user_id", userId);
  if (error) throw error;
  return ((data ?? []) as { id: string; kind: string; device_label: string | null; revoked_at: string | null; last_received_at: string | null }[])
    .map((s) => ({ id: s.id, kind: s.kind, device_label: s.device_label, last_received_at: s.last_received_at, revoked: s.revoked_at !== null }));
}
