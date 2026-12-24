import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_SIZE } from "@/lib/server/paged-read";
import { lastNight, nightMinutes } from "@/lib/health/night";
import { registerHealthTools } from "@/lib/mcp/health-tools";
import { fakeMcpServer } from "../health/_daily_harness";
import { lastNightWake, sleepFromHours } from "@/lib/health/workouts";
import { LIQUID_DATE as D, MACROS, USER } from "./_harness";

const mocks = vi.hoisted(() => ({
  activeProfile: vi.fn(), readTargetEligibility: vi.fn(), mergedDays: vi.fn(),
  listWorkouts: vi.fn(), listManualSleep: vi.fn(), readIntakeWindow: vi.fn(), intakeDays: vi.fn(),
}));
vi.mock("@/lib/server/targets", () => ({ activeProfile: mocks.activeProfile }));
vi.mock("@/lib/server/target-eligibility", () => ({ readTargetEligibility: mocks.readTargetEligibility }));
vi.mock("@/lib/server/health-daily", () => ({ mergedDays: mocks.mergedDays }));
vi.mock("@/lib/server/workouts", () => ({ listWorkouts: mocks.listWorkouts, listManualSleep: mocks.listManualSleep, checkRange: vi.fn(), createManualSleep: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/auth", async (original) => ({ ...await original<object>(), requireUser: async () => ({ userId: "u", client: {} }) }));
vi.mock("@/lib/server/intake-window", () => ({ readIntakeWindow: mocks.readIntakeWindow }));
vi.mock("@/lib/server/expenditure-intake", () => ({ intakeDays: mocks.intakeDays }));

const { dynamicNutritionFor } = await import("@/lib/server/dynamic-nutrition");
const now = new Date(`${D}T17:00:00.000Z`);
const PROFILE = { id: "tp-1", user_id: USER, rev: 1, effective_from: "2026-01-01", training_macros: MACROS,
  rest_macros: MACROS, kcal_min: 1600, protein_g_min: 120, fat_g_min: 50, carb_g_min: 100, target_source: "derived",
  input_weight_source: "manual", input_weight_kg: 75, input_training_weekdays: [1, 3, 5],
  input_activity_level: "moderate", input_goal: "maintain", formula_name: "test" };
const merged = (local_date: string, active_kcal: number, steps: number, sleep_minutes: number | null) => ({
  local_date, active_kcal, steps, sleep_minutes, hrv_sdnn: null, resting_heart_rate: null,
  readiness_score: null, body_mass_kg: null, sources: [], provenance: {},
});
const fakeClient = (samples: unknown[], onReq?: (u: URL) => void, zoneReads = true) =>
  createClient("https://example.test", "fixture", { global: { fetch: async (input) => {
    const u = new URL(String(input)); const table = u.pathname.split("/").at(-1)!;
    if (table === "dynamic_nutrition_preferences") {
      return Response.json({ enabled: true, mode: "balanced", weekly_rebalance: true });
    }
    if (!zoneReads && u.searchParams.get("select") === "time_zone") return Response.json({ message: "timeout" }, { status: 500 });
    if (table === "user_settings") return Response.json({ day_marks_started_on: null, time_zone: "Pacific/Honolulu" });
    if (table === "plan_days") return Response.json(null);
    if (table !== "health_samples") return Response.json([]);
    onReq?.(u); const offset = Number(u.searchParams.get("offset") ?? 0);
    return Response.json(samples.slice(offset, offset + Number(u.searchParams.get("limit") ?? samples.length)));
  } } });

beforeEach(() => {
  vi.clearAllMocks(); mocks.activeProfile.mockResolvedValue(PROFILE);
  mocks.readTargetEligibility.mockResolvedValue({ holds: [], minor: false });
  mocks.mergedDays.mockResolvedValue([merged("2026-12-09", 600, 8000, 450), merged(D, 700, 9000, null)]);
  for (const fn of [mocks.listWorkouts, mocks.listManualSleep, mocks.readIntakeWindow, mocks.intakeDays]) fn.mockResolvedValue([]);
});

describe("dynamicNutritionFor server safety", () => {
  it("pages active_energy samples past 1000 rows in deterministic order before workout dedup", async () => {
    const samples = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({
      id: `s-${String(i).padStart(4, "0")}`, tz: "UTC", health_sources: { kind: "apple_healthkit" },
      start_time: i < PAGE_SIZE ? "2026-12-09T01:00:00.000Z" : `${D}T13:00:00.000Z`,
      end_time: i < PAGE_SIZE ? "2026-12-09T01:01:00.000Z" : `${D}T14:00:00.000Z`,
    }));
    mocks.listWorkouts.mockResolvedValue([{ id: "w-1", modality: "strength", title: null, start: `${D}T13:00:00.000Z`,
      end: `${D}T14:00:00.000Z`, tz: "UTC", activeKcal: 400, distanceM: null, avgHrBpm: null, rpe: 8,
      notes: null, source: "manual", rev: 1 }]);
    const [pages, orders]: [unknown[], (string | null)[]] = [[], []];
    const client = fakeClient(samples, (u) => {
      pages.push({ offset: u.searchParams.get("offset"), limit: u.searchParams.get("limit") });
      orders.push(u.searchParams.get("order"));
    });
    const res = await dynamicNutritionFor(client, USER, { date: D, today: D, zone: "UTC", now });
    expect(pages).toEqual([{ offset: "0", limit: String(PAGE_SIZE) }, { offset: String(PAGE_SIZE), limit: String(PAGE_SIZE) }]);
    expect([orders[0], res.exercise.addedKcal, res.exercise.loadKcal]).toEqual(["start_time.asc,id.asc", 0, 700]);
  });

  const typed = (minutes: number, end: string, savedAt: string) => ({ minutes, end, savedAt, start: new Date(Date.parse(end) - minutes * 60_000).toISOString() });
  const quickLog = (hours: number, savedAt: string) => { const zone = "America/New_York"; const s = sleepFromHours(hours, lastNightWake(new Date(savedAt), zone), zone, null, "r"); return { minutes: hours * 60, start: s.start, end: s.end, savedAt }; };
  const [SEVEN_AM, NOON] = [`${D}T12:00:00.000Z`, `${D}T17:00:00.000Z`];
  const withSleeps = (d: ReturnType<typeof merged>, all: [date: string, minutes: number, end: string, start?: string][]) => {
    const sleeps = all.filter(([date]) => date === d.local_date).map(([, minutes, end, start]) => ({ minutes, end, kind: "apple_healthkit", start: start ?? new Date(Date.parse(end) - minutes * 60_000).toISOString() }));
    return sleeps.length ? { ...d, sleep_minutes: sleeps.reduce((sum, s) => sum + s.minutes, 0), sleeps } : d;
  };
  it.each<[string, number | null | [date: string, minutes: number, end: string, start?: string][], ReturnType<typeof typed>[], number | null, string, boolean]>([
    ["two nights typed in after midnight, the last one short", null, [typed(300, `${D}T10:30:00.000Z`, NOON), typed(420, "2026-12-09T12:00:00.000Z", "2026-12-09T13:00:00.000Z")], 300, "recovering", false],
    ["the night before typed in alone", null, [typed(420, "2026-12-09T12:00:00.000Z", NOON)], null, "unknown", false],
    ["a night typed in that began yesterday evening", null, [typed(450, SEVEN_AM, NOON)], 450, "primed", true],
    ["a measured night beside a short one typed in, which rules out a cut", 450, [typed(300, SEVEN_AM, NOON)], 450, "steady", false],
    ["a measured night beside a longer one typed in", 450, [typed(480, SEVEN_AM, NOON)], 450, "primed", true],
    ["eight hours corrected to five", null, [typed(300, SEVEN_AM, `${D}T17:05:00.000Z`), typed(480, SEVEN_AM, NOON)], 300, "recovering", false],
    ["five hours corrected to eight", null, [typed(480, SEVEN_AM, `${D}T17:05:00.000Z`), typed(300, SEVEN_AM, NOON)], 480, "primed", true],
    ["five hours measured after midnight beside seven typed in", [[D, 300, SEVEN_AM]], [typed(420, SEVEN_AM, NOON)], 300, "recovering", false],
    ["two nights measured after midnight, the last one short", [["2026-12-09", 420, "2026-12-09T12:00:00.000Z"], [D, 300, SEVEN_AM]], [], 300, "recovering", false],
    ["a measured night and nap on one date beside a night typed in", [[D, 300, `${D}T10:15:00.000Z`], [D, 60, `${D}T20:00:00.000Z`]], [typed(330, `${D}T10:15:00.000Z`, NOON)], 300, "recovering", false],
    ["a broken day sleep beside a longer one typed in", [[D, 300, `${D}T22:30:00.000Z`, `${D}T15:30:00.000Z`]], [typed(420, `${D}T22:30:00.000Z`, `${D}T22:40:00.000Z`)], 300, "recovering", false],
    ["a day sleep measured from past noon beside a longer record of it typed in", [[D, 300, `${D}T22:30:00.000Z`]], [typed(420, `${D}T22:30:00.000Z`, `${D}T22:40:00.000Z`)], 300, "recovering", false],
    ["a day sleep measured beside seven hours saved from the phone's own control", [[D, 300, `${D}T22:30:00.000Z`]], [quickLog(7, `${D}T22:45:00.000Z`)], 300, "recovering", false],
    ["two devices that stopped on either side of midnight beside a longer night typed in", [["2026-12-09", 270, `${D}T04:45:00.000Z`, `${D}T00:00:00.000Z`], ["2026-12-09", 315, `${D}T05:15:00.000Z`, `${D}T00:00:00.000Z`]],
      [typed(420, `${D}T06:00:00.000Z`, NOON)], 315, "recovering", false],
    ["a short night, then an evening sleep that two devices end on either side of midnight", [["2026-12-09", 300, `${D}T09:30:00.000Z`, `${D}T04:15:00.000Z`], [D, 370, "2026-12-11T04:55:00.000Z"], [D, 330, "2026-12-11T05:05:00.000Z", `${D}T22:45:00.000Z`]], [], 300, "recovering", false],
    ["a day sleep corrected from seven hours to five by its start", null, [typed(300, "2026-12-09T22:30:00.000Z", "2026-12-09T22:45:00.000Z"), typed(420, `${D}T22:30:00.000Z`, `${D}T22:40:00.000Z`), typed(300, `${D}T22:30:00.000Z`, `${D}T22:45:00.000Z`)], 300, "recovering", false],
    ["a short night typed in, then a long evening sleep", null, [typed(300, SEVEN_AM, NOON), typed(370, "2026-12-11T04:55:00.000Z", "2026-12-11T04:56:00.000Z")], 370, "steady", false],
    ["seven hours typed in to just past midnight, over a ring that stopped just before", [["2026-12-09", 330, `${D}T04:55:00.000Z`, "2026-12-09T22:00:00.000Z"]], [typed(420, `${D}T05:05:00.000Z`, `${D}T05:10:00.000Z`)], 420, "steady", false],
    ["a full night beside an equal device's record of its first hours", [["2026-12-09", 170, `${D}T07:40:00.000Z`], [D, 420, `${D}T12:25:00.000Z`, `${D}T05:05:00.000Z`]], [], 170, "recovering", false],
    ["a full night beside its first hours typed in", [[D, 420, `${D}T12:05:00.000Z`]], [typed(170, `${D}T07:45:00.000Z`, `${D}T14:00:00.000Z`)], 420, "steady", false],
    ["a late-morning nap measured beside a full night typed in", [[D, 30, `${D}T17:15:00.000Z`]], [typed(480, SEVEN_AM, NOON)], 480, "primed", true],
    ...["14:14", "14:15", "17:00"].map((at): [string, [string, number, string][], ReturnType<typeof typed>[], number, string, boolean] => [`a short night measured, then seven hours saved from the phone at ${at}Z`,
      [["2026-12-09", 165, `${D}T07:15:00.000Z`]], [quickLog(7, `${D}T${at}:00.000Z`)], at === "14:15" ? 420 : 165, at === "14:15" ? "steady" : "recovering", false]),
    ["a short night typed in, then seven hours saved from the phone beside it", null, [typed(165, `${D}T07:15:00.000Z`, `${D}T13:55:00.000Z`), quickLog(7, `${D}T14:15:00.000Z`)], 420, "steady", false],
    ["a full night typed in and a doze before six", [[D, 20, `${D}T10:50:00.000Z`]], [typed(480, `${D}T10:00:00.000Z`, `${D}T10:00:00.000Z`)], 480, "primed", true],
    ["a full night and a long afternoon sleep typed in", [["2026-12-09", 450, SEVEN_AM]], [typed(195, `${D}T21:15:00.000Z`, `${D}T21:20:00.000Z`)], 450, "primed", true],
    ["a full night and a long afternoon sleep", [["2026-12-09", 450, SEVEN_AM], [D, 200, `${D}T21:00:00.000Z`]], [], 450, "primed", true],
    ["a night broken into minutes, then six hours saved from the phone", [["2026-12-09", 25, `${D}T02:55:00.000Z`], [D, 15, `${D}T05:45:00.000Z`], [D, 15, `${D}T08:30:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["one record of a broken night, then six hours saved from the phone", [["2026-12-09", 55, `${D}T08:30:00.000Z`, `${D}T02:30:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["a short night typed in and a doze before it saved later", [[D, 390, `${D}T11:30:00.000Z`]], [typed(300, `${D}T09:45:00.000Z`, `${D}T13:00:00.000Z`), typed(50, `${D}T04:50:00.000Z`, `${D}T13:10:00.000Z`)], 390, "steady", false],
    ["a short night measured, then a long evening sleep", [["2026-12-09", 165, `${D}T07:15:00.000Z`], [D, 390, "2026-12-11T04:30:00.000Z"]], [], 390, "steady", false],
    ["a short night typed in, then a long evening sleep measured", [[D, 390, "2026-12-11T04:30:00.000Z"]], [typed(165, `${D}T07:15:00.000Z`, `${D}T13:55:00.000Z`)], 390, "steady", false],
    ["a short morning sleep after a night shift, then seven hours saved from the phone", [[D, 150, `${D}T14:30:00.000Z`]], [quickLog(7, `${D}T22:00:00.000Z`)], 420, "steady", false],
    ["a night broken in two at midnight, then six hours saved from the phone", [["2026-12-09", 50, `${D}T04:55:00.000Z`], [D, 50, `${D}T05:55:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["under two hours before midnight, then six hours saved from the phone", [["2026-12-09", 110, `${D}T04:50:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["two dozes under an hour from first to last, then six hours saved from the phone", [["2026-12-09", 40, `${D}T04:55:00.000Z`], [D, 14, `${D}T05:14:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["an early night broken at midnight, then six hours saved from the phone", [["2026-12-09", 240, `${D}T04:55:00.000Z`], [D, 35, `${D}T05:40:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["an early night with under three hours asleep in four, then six hours saved from the phone", [["2026-12-09", 165, `${D}T04:55:00.000Z`, `${D}T00:55:00.000Z`], [D, 35, `${D}T05:40:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["an early night one device ended and another took up, then six hours saved from the phone", [["2026-12-09", 165, `${D}T03:50:00.000Z`, `${D}T00:55:00.000Z`], [D, 55, `${D}T05:10:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["an early night taken up again after exactly an hour, then six hours saved from the phone", [["2026-12-09", 165, `${D}T03:50:00.000Z`, `${D}T00:55:00.000Z`], [D, 55, `${D}T05:45:00.000Z`]], [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["four dozes that two devices each recorded, then six hours saved from the phone", ["00:30", "01:35", "02:40", "03:45"].flatMap((at) => [0, 2].map((late): [string, number, string] => ["2026-12-09", 48, new Date(Date.parse(`${D}T${at}:00.000Z`) + (48 + late) * 60_000).toISOString()])), [quickLog(6, `${D}T15:00:00.000Z`)], 360, "steady", false],
    ["a full night, then two short naps", [["2026-12-09", 480, SEVEN_AM], [D, 20, `${D}T16:50:00.000Z`], [D, 20, `${D}T21:20:00.000Z`]], [], 480, "primed", true],
    ["an evening nap, then a full night", [["2026-12-09", 90, `${D}T00:30:00.000Z`], ["2026-12-09", 480, `${D}T12:30:00.000Z`]], [], 480, "primed", true],
    ["a measured nap beside a short night typed in", [[D, 90, `${D}T21:00:00.000Z`]], [typed(300, SEVEN_AM, NOON)], 300, "recovering", false],
  ])("eases the food by the same night the training card names: %s", async (_, measured, logged, minutes, recovery, cuts) => {
    const days = [4, 5, 6, 7, 8].map((n) => merged(`2026-12-0${n}`, 900, 8000, null)).concat(merged("2026-12-09", 900, 8000, null), merged(D, 100, 900, null))
      .map((d) => withSleeps(d, typeof measured === "number" ? [["2026-12-09", measured, SEVEN_AM]] : measured ?? []));
    mocks.mergedDays.mockResolvedValue(days); mocks.listManualSleep.mockResolvedValue(logged);
    const { GET } = await import("@/app/api/health/sleep/route");
    const { nights } = await (await GET(new Request(`http://x/api/health/sleep?from=2026-12-09&to=${D}&tz=America/New_York`))).json();
    const food = await dynamicNutritionFor(fakeClient([]), USER, { date: D, today: D, zone: "America/New_York", now: new Date(`${D}T23:00:00.000Z`) });
    expect([nightMinutes(lastNight(nights, D) ?? undefined), food.status, food.recoveryState, food.delta!.kcal < 0]).toEqual([minutes, "active", recovery, cuts]);
  });

  // The fakes keep to the range they are asked for, as the database does.
  const between = <T,>(rows: T[], date: (r: T) => string) => async (_c: unknown, _u: string, from: string, to: string) => rows.filter((r) => date(r) >= from && date(r) <= to);
  const nightsOf = async (from: string, to: string, tz: string) => {
    const { GET } = await import("@/app/api/health/sleep/route");
    return (await (await GET(new Request(`http://x/api/health/sleep?from=${from}&to=${to}&tz=${tz}`))).json()).nights as { date: string; minutes: number | null; hrv: number | null; rhr: number | null }[];
  };
  it("never lends an earlier day the night that followed it", async () => {
    const days = [4, 5, 6, 7, 8, 9, 10, 11].map((n) => merged(`2026-12-${String(n).padStart(2, "0")}`, 900, 8000, null)).map((d) => withSleeps(d, [[D, 420, "2026-12-11T11:00:00.000Z"]]));
    mocks.mergedDays.mockImplementation(between(days, (d) => d.local_date));
    const food = await dynamicNutritionFor(fakeClient([]), USER, { date: D, today: "2026-12-11", zone: "America/New_York", now: new Date("2026-12-11T17:00:00.000Z") });
    expect(food.recoveryState).toBe("unknown");
    expect(lastNight(await nightsOf("2026-12-09", D, "America/New_York"), D)).toBeNull();
  });
  it("finds a night dated in another time zone, whatever range is asked for", async () => {
    // 13:00-18:00Z on the 10th: it began on the 11th in Auckland, and at 3 am on the 10th in Honolulu.
    const days = [4, 5, 6, 7, 8, 9, 10, 11].map((n) => merged(`2026-12-${String(n).padStart(2, "0")}`, 900, 8000, null)).map((d) => withSleeps(d, [["2026-12-11", 300, `${D}T18:00:00.000Z`]]));
    mocks.mergedDays.mockImplementation(between(days, (d) => d.local_date));
    mocks.listManualSleep.mockImplementation(between([typed(420, `${D}T18:00:00.000Z`, `${D}T19:00:00.000Z`)], (s) => s.start.slice(0, 10)));
    const zone = "Pacific/Honolulu";
    for (const to of ["2026-12-09", D, "2026-12-11"]) expect((await nightsOf("2026-12-09", to, zone)).find((n) => n.date === "2026-12-09")?.minutes).toBe(300);
    const mcp = fakeMcpServer(); registerHealthTools(mcp.server, { userId: USER, admin: fakeClient([]) });
    for (const to of ["2026-12-09", D, "2026-12-11"]) {
      const { nights } = JSON.parse((await mcp.tool("get_sleep").run({ from: "2026-12-09", to })).content[0].text) as { nights: { date: string; minutes: number | null }[] };
      expect(nights.find((n) => n.date === "2026-12-09")?.minutes).toBe(300);
    }
    const food = await dynamicNutritionFor(fakeClient([]), USER, { date: D, today: D, zone, now: new Date("2026-12-11T05:00:00.000Z") });
    expect([food.recoveryState, food.delta!.kcal < 0]).toEqual(["recovering", false]);
  });
  it.each([
    ["get_sleep", { from: "2026-12-08", to: "2026-12-09" }, { nights: [{ date: "2026-12-08", minutes: 420 }, { date: "2026-12-09", minutes: null }] }],
    ["get_dynamic_nutrition", {}, { date: D }],
  ])("JE-006 %s reports an error, not UTC's day, when the account's zone cannot be read", async (name, args, answer) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-11T05:00:00.000Z") }); // Still the 10th in Honolulu.
    mocks.mergedDays.mockResolvedValue([merged("2026-12-08", 0, 0, null), withSleeps(merged("2026-12-09", 0, 0, null), [["2026-12-09", 420, "2026-12-10T06:00:00.000Z"]])]); // In UTC this is the night of the 9th.
    try {
      const ask = async (zoneReads: boolean) => {
        const mcp = fakeMcpServer(); registerHealthTools(mcp.server, { userId: USER, admin: fakeClient([], undefined, zoneReads) });
        const out = await mcp.tool(name).run(args);
        return { failed: out.isError === true, ...JSON.parse(out.content[0].text) as object };
      };
      expect(await ask(true)).toMatchObject({ failed: false, ...answer });
      expect(await ask(false)).toEqual({ failed: true, error: "unavailable" });
    } finally { vi.useRealTimers(); }
  });
  it("shows a morning's heart figures on one night only", async () => {
    const days = [merged("2026-12-09", 0, 0, null), { ...withSleeps(merged(D, 0, 0, null), [[D, 300, SEVEN_AM]]), hrv_sdnn: 42, resting_heart_rate: 56 }, merged("2026-12-11", 0, 0, null)];
    mocks.mergedDays.mockImplementation(between(days, (d) => d.local_date));
    mocks.listManualSleep.mockResolvedValue([typed(480, "2026-12-11T12:00:00.000Z", "2026-12-11T13:00:00.000Z")]);
    expect((await nightsOf("2026-12-09", D, "America/New_York")).map((n) => [n.date, n.minutes, n.hrv, n.rhr])).toEqual([[D, null, null, null], ["2026-12-09", 300, 42, 56]]);
  });

  it("evaluates minor eligibility against today rather than a future requested date", async () => {
    mocks.readTargetEligibility.mockImplementation(async (_c: unknown, _u: string, asOf: string) =>
      ({ holds: [], minor: asOf < "2030-01-01" }));
    const client = fakeClient([]);
    const res = await dynamicNutritionFor(client, USER, { date: "2035-01-01", today: D, zone: "UTC", now });
    expect(mocks.readTargetEligibility).toHaveBeenCalledWith(client, USER, D);
    expect([res.status, res.baseline]).toEqual(["held", null]);
  });
});
