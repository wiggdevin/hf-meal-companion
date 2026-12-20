/** T11b: `/api/export` `body-profile` and `body-data`; proves raw `health_samples` roll up via `mergedDays`. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireUser } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectJson, exportReq, makeExportDb, type DbRow } from "./_helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const { BODY_DATA_COLUMNS, BODY_PROFILE_COLUMNS, bodyDataRowValues, bodyProfileRowValues,
  streamBodyData, streamBodyProfile } = await import("@/lib/server/export-body");
const { mergedDays } = await import("@/lib/server/health-daily");
const { GET } = await import("../../app/api/export/route");
const user = vi.mocked(requireUser), USER_ID = "user-1", TZ = "America/New_York";
const settingsClient = (row: DbRow | null) => {
  const { client, calls } = makeExportDb({ user_settings: row ? [row] : [] });
  return { client, selected: () => calls.map((c) => c.selectCols) };
};
const healthClient = (rows: DbRow[]) => makeExportDb({ health_samples: rows }, { orCols: ["start_time", "id"] });
const runData = (rows: DbRow[], opts: Parameters<typeof streamBodyData>[2] = { limit: 100 }) =>
  streamBodyData(healthClient(rows).client, USER_ID, opts);
let nextId = 0;
const smp = (t: string, v: number, u: string, s: string, e: string, dev: string, kind: string, tz = TZ): DbRow => ({
  id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`, user_id: USER_ID, type: t, value: v,
  unit: u, start_time: s, end_time: e, tz, device_label: dev, health_sources: { kind },
});
// Watch + phone share 1h of steps/active energy; Apple sleep > Oura; fractional RHR/HRV; latest readiness.
const DAY_ROWS: DbRow[] = ([
  ["step_count", 1000, "count", "17:00", "18:00", "Apple Watch", "health_auto_export"],
  ["step_count", 600, "count", "17:30", "18:30", "My iPhone", "apple_health_shortcut"],
  ["active_energy", 300, "kcal", "17:00", "18:00", "Apple Watch", "health_auto_export"],
  ["active_energy", 120, "kcal", "17:30", "18:30", "My iPhone", "apple_health_shortcut"],
  ["sleep_asleep", 500, "min", "04:00", "12:20", "Apple Watch", "health_auto_export"],
  ["sleep_asleep", 444, "min", "04:30", "11:54", "Oura", "oura"],
  ["resting_heart_rate", 52.5, "bpm", "06:00", "06:05", "Oura", "oura"],
  ["resting_heart_rate", 47.4, "bpm", "06:30", "06:35", "Oura", "oura"],
  ["hrv_sdnn", 40.5, "ms", "06:00", "06:05", "Oura", "oura"],
  ["hrv_sdnn", 50.25, "ms", "06:30", "06:35", "Oura", "oura"],
  ["readiness_score", 82, "score", "11:00", "11:00", "Oura", "oura"],
  ["readiness_score", 70, "score", "12:00", "12:05", "Oura", "oura"],
  ["body_mass", 57.6, "kg", "11:12", "11:12", "Withings", "manual"],
] as const).map(([t, v, u, s, e, d, k]) => smp(t, v, u, `2026-09-15T${s}:00Z`, `2026-09-15T${e}:00Z`, d, k));
const EXPECTED_DAY = { local_date: "2026-09-15", steps: 1300, active_kcal: 360, sleep_minutes: 444,
  body_mass_kg: 57.6, resting_heart_rate: 47.4, hrv_sdnn: 45.375, readiness_score: 70 };
const stepDays = (days: number[]) => days.map((n) =>
  smp("step_count", n * 100, "count", `2026-09-0${n}T17:00:00Z`, `2026-09-0${n}T18:00:00Z`, "Apple Watch", "health_auto_export"));
describe("body-profile and body-data export", () => {
  const prof = { height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25,
    body_fat_source: "inbody", body_fat_measured_on: "2026-09-20" };
  it("streams body-profile columns with provenance, nulls, and empty rows", async () => {
    expect(BODY_PROFILE_COLUMNS).toEqual(["height_cm", "birth_year", "sex", "body_fat_pct",
      "body_fat_source", "body_fat_measured_on"]);
    expect(bodyProfileRowValues({ ...prof, body_fat_source: "dexa", body_fat_measured_on: "2026-09-01" }))
      .toEqual([165, 1996, "female", 25, "dexa", "2026-09-01"]);
    expect(bodyProfileRowValues({ height_cm: null, birth_year: null, sex: null, body_fat_pct: null,
      body_fat_source: null, body_fat_measured_on: null })).toEqual([null, null, null, null, null, null]);
    const { client, selected } = settingsClient({ user_id: "u1", ...prof });
    expect(await streamBodyProfile(client, "u1", { limit: 1000 })).toEqual({ rows: [prof], next_cursor: null, notices: [] });
    expect(selected()).toEqual(["height_cm, birth_year, sex, body_fat_pct, body_fat_source, body_fat_measured_on"]);
    const noProv = settingsClient({ user_id: "u1", height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25 });
    expect((await streamBodyProfile(noProv.client, "u1", { limit: 1000 })).rows[0])
      .toMatchObject({ body_fat_pct: 25, body_fat_source: null, body_fat_measured_on: null });
    expect((await streamBodyProfile(settingsClient(null).client, "u1", { limit: 1000 })).rows).toEqual([]);
  });
  it("carries heart/readiness columns and matches dashboard roll-up", async () => {
    expect(BODY_DATA_COLUMNS).toEqual(["local_date", "steps", "active_kcal", "sleep_minutes",
      "body_mass_kg", "resting_heart_rate", "hrv_sdnn", "readiness_score"]);
    expect(bodyDataRowValues({ local_date: "2026-09-11", steps: 1300, active_kcal: 96, sleep_minutes: null,
      body_mass_kg: 57.6, resting_heart_rate: 47, hrv_sdnn: 45, readiness_score: 70 }))
      .toEqual(["2026-09-11", 1300, 96, null, 57.6, 47, 45, 70]);
    const { client, calls } = healthClient(DAY_ROWS);
    const page = await streamBodyData(client, USER_ID, { from: "2026-09-15", to: "2026-09-15", limit: 100 });
    expect(calls.every((c) => c.table === "health_samples")).toBe(true);
    const [d] = await mergedDays(healthClient(DAY_ROWS).client, USER_ID, "2026-09-15", "2026-09-15");
    expect(page.rows).toEqual([{ local_date: d.local_date, steps: d.steps, active_kcal: d.active_kcal,
      sleep_minutes: d.sleep_minutes, body_mass_kg: d.body_mass_kg, resting_heart_rate: d.resting_heart_rate,
      hrv_sdnn: d.hrv_sdnn, readiness_score: d.readiness_score }]);
    expect([page.rows[0], page.rows[0].steps === 1600, page.rows[0].sleep_minutes === 500]).toEqual([EXPECTED_DAY, false, false]);
  });
  it("drops empty days, pages by local_date, and handles dense days, timezones and bad cursors", async () => {
    expect((await runData(stepDays([1, 3]), { limit: 10 })).rows.map((r) => [r.local_date, r.steps]))
      .toEqual([["2026-09-01", 100], ["2026-09-03", 300]]);
    expect(await runData([], { limit: 10 })).toEqual({ rows: [], notices: [], next_cursor: null });
    const rows = stepDays([1, 2, 3]), p1 = await runData(rows, { limit: 2 });
    const p2 = await runData(rows, { limit: 2, cursor: p1.next_cursor! });
    expect([p1.rows.map((r) => r.local_date), p1.next_cursor]).toEqual([["2026-09-01", "2026-09-02"], "2026-09-02"]);
    expect([p2.rows.map((r) => r.local_date), p2.next_cursor]).toEqual([["2026-09-03"], null]);
    expect(await runData(rows, { limit: 2, cursor: "2026-09-30" })).toEqual({ rows: [], notices: [], next_cursor: null });
    const t0 = Date.parse("2026-09-15T04:00:00Z");
    const dense = Array.from({ length: 1250 }, (_, n) => smp("step_count", 1, "count",
      new Date(t0 + n * 60_000).toISOString(), new Date(t0 + (n + 1) * 60_000).toISOString(),
      "Apple Watch", "health_auto_export"));
    expect((await runData(dense)).rows).toEqual([{ ...EXPECTED_DAY, steps: 1250, active_kcal: null,
      sleep_minutes: null, body_mass_kg: null, resting_heart_rate: null, hrv_sdnn: null, readiness_score: null }]);
    const tzRows = [
      smp("step_count", 100, "count", "2026-09-15T00:30:00Z", "2026-09-15T00:40:00Z",
        "Apple Watch", "health_auto_export", "Asia/Tokyo"),
      smp("step_count", 200, "count", "2026-09-15T01:00:00Z", "2026-09-15T01:10:00Z",
        "Apple Watch", "health_auto_export", "America/Los_Angeles")];
    expect((await runData(tzRows)).rows.map((r) => [r.local_date, r.steps])).toEqual([["2026-09-14", 200], ["2026-09-15", 100]]);
    const four = stepDays([1, 2, 3, 4]);
    expect([(await runData(four, { from: "2026-09-03", limit: 10, cursor: "2026-09-01" })).rows.map((r) => r.local_date),
      (await runData(four, { from: "2026-09-01", limit: 10, cursor: "2026-09-02" })).rows.map((r) => r.local_date)])
      .toEqual([["2026-09-03", "2026-09-04"], ["2026-09-03", "2026-09-04"]]);
    await expect(runData([], { limit: 10, cursor: "tomorrow" })).rejects.toMatchObject({ status: 400 });
  });
});
describe("GET /api/export?kind=body-data", () => {
  beforeEach(() => {
    resetRateLimits();
    user.mockReset().mockResolvedValue({ userId: USER_ID, client: healthClient(DAY_ROWS).client });
  });
  it.each(["body-data", "body-profile"])("401s %s without a session", async (kind) => {
    const { HttpError } = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
    user.mockRejectedValue(new HttpError(401, "unauthorized"));
    expect(await expectJson(await GET(exportReq(`kind=${kind}&format=json`)), 401)).toMatchObject({ error: "unauthorized" });
  });
  it("returns JSON and CSV with heart/readiness columns, and still serves body-profile", async () => {
    expect(await expectJson(await GET(exportReq("kind=body-data&format=json")), 200))
      .toEqual({ rows: [EXPECTED_DAY], next_cursor: null, notices: [] });
    const csv = await GET(exportReq("kind=body-data&format=csv"));
    expect([csv.status, csv.headers.get("content-type")?.includes("text/csv"),
      csv.headers.get("content-disposition")?.includes("meal-companion-body-data-")]).toEqual([200, true, true]);
    expect(await csv.text()).toBe(
      "local_date,steps,active_kcal,sleep_minutes,body_mass_kg,resting_heart_rate,hrv_sdnn,readiness_score\r\n"
      + "2026-09-15,1300,360,444,57.6,47.4,45.375,70\r\n");
    const row = { height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25 };
    user.mockResolvedValue({ userId: USER_ID, client: settingsClient({ user_id: USER_ID, ...row }).client });
    expect(await expectJson(await GET(exportReq("kind=body-profile&format=json")), 200)).toMatchObject({ rows: [row] });
  });
});
