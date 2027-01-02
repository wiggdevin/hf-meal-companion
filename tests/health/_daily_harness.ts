import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import type { DailyHealthRow, NormalizedSample } from "@/lib/health/contract";
import type { Workout } from "@/lib/health/workouts";
import type { McpServerLike } from "@/lib/mcp/health-tools";

export const NY_TZ = "America/New_York", JADOS_DATE = "2027-03-10";
export const haePayload = (...metrics: { name: string; units: string; data: Record<string, unknown>[] }[]) => ({ data: { metrics } });
export const hae = (name: string, units: string, data: Record<string, unknown>[]) => haePayload({ name, units, data });
export const haeEnergyDay = (qty: number, date = "2027-03-10 00:00:00 -0500") =>
  hae("active_energy", "kcal", [{ date, qty, source: "Apple Watch" }]);

export const emptyDayRow = (local_date: string): DailyHealthRow => ({
  local_date, steps: null, active_kcal: null, sleep_minutes: null, body_mass_kg: null,
  resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [], provenance: {},
});
export const mergedDayRow = (over: Partial<DailyHealthRow> = {}): DailyHealthRow => ({
  local_date: "2026-09-15", steps: 1300, active_kcal: 96, sleep_minutes: 444, body_mass_kg: 57.6,
  resting_heart_rate: 47, hrv_sdnn: 45, readiness_score: 78, sources: ["Oura"], provenance: {}, ...over,
});
export const normSample = (over: Partial<NormalizedSample> & Pick<NormalizedSample, "type" | "value">): NormalizedSample => ({
  unit: "count", start_time: "2026-09-15T17:00:00Z", end_time: "2026-09-15T18:00:00Z", tz: NY_TZ, ...over,
});
export const rawSample = (over: Record<string, unknown> = {}) => ({
  type: "step_count", value: 1000, unit: "count", start_time: "2026-09-15T17:00:00Z", end_time: "2026-09-15T18:00:00Z",
  tz: NY_TZ, device_label: "Apple Watch", health_sources: { kind: "health_auto_export" }, ...over,
});
export const mkWorkout = (over: Partial<Workout> = {}): Workout => ({
  id: "w-1", modality: "strength", title: null, start: `${JADOS_DATE}T18:00:00.000Z`, end: `${JADOS_DATE}T19:00:00.000Z`,
  tz: NY_TZ, activeKcal: null, distanceM: null, avgHrBpm: null, rpe: null, notes: null, source: "manual", rev: 1, ...over,
});

/** In-memory `health_samples` table enforcing `(start_time, id)` keyset continuation and `max_rows`. */
export function stubSelect(rows: unknown[], cap = 1000, onRequest?: (call: number) => void) {
  let calls = 0;
  const served: string[][] = [];
  const query = () => {
    const order: { column: string; ascending: boolean }[] = [];
    let types: readonly string[] | undefined;
    let limit: number | null = null, offset = 0, after: { time: string; id: string } | null = null;
    const run = () => {
      onRequest?.(calls++);
      let out = rows as Record<string, unknown>[];
      if (types) out = out.filter(r => types!.includes(String(r.type)));
      if (after) {
        const { time: t, id } = after;
        out = out.filter((r) => String(r.start_time ?? "") > t || (String(r.start_time ?? "") === t && String(r.id ?? "") > id));
      }
      for (const { column, ascending } of [...order].reverse()) {
        out = [...out].sort((a, b) => (ascending ? 1 : -1) * String(a[column] ?? "").localeCompare(String(b[column] ?? "")));
      }
      const page = out.slice(offset, offset + Math.min(limit ?? cap, cap));
      served.push(page.map((r) => String(r.id ?? "")));
      return { data: page, error: null };
    };
    const q = {
      select: () => q, eq: () => q, gte: () => q, lt: () => q,
      in: (column: string, values: readonly string[]) => { if (column !== "type") throw new Error(column); types = values; return q; },
      order: (column: string, o?: { ascending?: boolean }) => { order.push({ column, ascending: o?.ascending !== false }); return q; },
      limit: (n: number) => { limit = n; return q; },
      range: (from: number, to: number) => { offset = from; limit = to - from + 1; return q; },
      or: (filter: string) => {
        const m = /^start_time\.gt\.([^,]+),and\(start_time\.eq\.([^,]+),id\.gt\.([^)]+)\)$/.exec(filter);
        if (!m) throw new Error(`unsupported or() continuation: ${filter}`);
        after = { time: m[2], id: m[3] };
        return q;
      },
      then: <T>(res: (v: { data: Record<string, unknown>[]; error: null }) => T) => Promise.resolve(run()).then(res),
    };
    return q;
  };
  return { from: vi.fn(query), served } as unknown as SupabaseClient & { from: ReturnType<typeof vi.fn>; served: string[][] };
}

export function fakeMcpServer() {
  type Entry = { name: string; config: { description: string; inputSchema: { parse: (v: unknown) => unknown } };
    run: (args: Record<string, unknown>) => Promise<{ isError?: boolean; content: { text: string }[] }> };
  const tools: Entry[] = [];
  const server = { registerTool: (name: string, config: Entry["config"], run: Entry["run"]) =>
    { tools.push({ name, config, run }); } } as unknown as McpServerLike;
  return { server, tools, tool: (name: string) => tools.find((t) => t.name === name)! };
}
