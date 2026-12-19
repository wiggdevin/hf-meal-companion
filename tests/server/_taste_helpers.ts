import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { worldTables, type WorldOptions } from "@/tests/helpers/world-fixtures";
import { makeFakeSupabase, type DbRow } from "./_helpers";
export const V3_NOW = new Date("2026-10-06T15:00:00Z");
export const V3_NEUTRAL = () => ({ prior: { status: "neutral" as const, reason: "country_unset" as const }, cohort: "national" });
export const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
export const rt = (v: unknown) => JSON.parse(JSON.stringify(v));
export const worldTablesV3 = (opts: WorldOptions = {}): Record<string, Row[]> => {
  const base = worldTables(opts);
  base.user_settings = base.user_settings.map((r) => ({ ...r, slot_times: {}, shift_minutes: 0, meals_per_day: 4,
    time_zone: "UTC", cuisines: ["mediterranean"], country_code: "US", sex: "female", birth_year: 1990 }));
  return base as Record<string, Row[]>;
};
export const worldDbV3 = (opts: WorldOptions = {}) => fakeDb(worldTablesV3(opts)).client;
export const fakeWithRefs = (tables: Record<string, DbRow[]>, failRefs?: "kind" | "all", inSizes?: number[]) =>
  makeFakeSupabase(tables, { rpc: () => ({ data: [], error: null }), onQuery: (s) => {
    if (inSizes) for (const f of s.filters) if (f.op === "in") inSizes.push((f.val as unknown[]).length);
    const hitKind = failRefs === "kind" && (s.selectCols ?? "").includes("user_foods(kind)");
    return s.table === "food_refs" && (failRefs === "all" || hitKind)
      ? { data: null, error: { message: failRefs === "all" ? "food_refs unavailable" : "down" } } : undefined;
  } });
