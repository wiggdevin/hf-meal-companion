import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { fetchDaily, readCachedDaily, writeCachedDaily } from "@/lib/health-client";
import { kgToLb } from "@/lib/health/units";
import { defaultStore, loadStore, saveStore, updateDay } from "@/lib/store";
import { closeAllAccountDbs, putRow } from "@/lib/sync/idb";
import { USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { waterGoalWeightKg } from "@/lib/today/water-and-weight";
import { fetchSleep } from "@/lib/health/workouts-client";
import { hasHealthField, readHealthWindow, readNightWindow, readWaterGoal, readWaterWindow } from "@/lib/trends/sources";
import { getWater } from "@/lib/water-client";
import { healthRow } from "./fixtures";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("trend sources and health window", () => {
  const CACHED = { days: [healthRow("2026-09-15", { steps: 1300, active_kcal: 96, sleep_minutes: 444,
    body_mass_kg: 57.6, resting_heart_rate: 47, hrv_sdnn: 45, readiness_score: 78 })], sources: [] };
  const FRESH = { days: [{ ...CACHED.days[0], local_date: "2026-10-18", sleep_minutes: 400 }], sources: [] };
  const store = new Map<string, string>();
  let h: AccountHandle;

  beforeEach(async () => {
    await closeAllAccountDbs(); store.clear(); unbindAccount(); globalThis.indexedDB = new IDBFactory();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    h = bindAccount(A);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads window cups (keeping 0, skipping deleted), resolves water goal, and checks health fields", async () => {
    for (const [d, cups, extra] of [["2026-10-17", 0, {}], ["2026-10-18", 6, { rev: 2 }],
      ["2026-10-16", 4, { deleted_at: "x" }], ["2026-01-01", 9, {}]] as const) {
      await putRow(h, "water_log", d, { local_date: d, cups, rev: 1, ...extra });
    }
    expect([...((await readWaterWindow(h, ["2026-10-16", "2026-10-17", "2026-10-18", "2026-10-19"])) ?? new Map()).entries()])
      .toEqual([["2026-10-17", 0], ["2026-10-18", 6]]);
    expect(await readWaterGoal(h)).toBeNull();
    await putRow(h, "user_settings", USER_SETTINGS_KEY,
      { water_goal_cups_training: 10, water_goal_cups_rest: 8, diet_prefs: { flags: [], water: { goalMode: "manual" } } });
    const goal = await readWaterGoal(h);
    const row = healthRow("d", { active_kcal: 120 });
    expect([goal?.("2026-10-18", "rest"), goal?.("2026-10-18", "training-10"),
      hasHealthField([row], "active_kcal"), hasHealthField([row], "sleep_minutes")]).toEqual([8, 10, true, false]);
  });

  it("gives each day the automatic water goal that its cup on Today shows", async () => {
    await putRow(h, "user_settings", USER_SETTINGS_KEY, { weight_kg: 100, rev: 1 });
    saveStore({ ...defaultStore(), settings: { ...defaultStore().settings, weightKg: 100 } });
    updateDay("2026-10-18", { weightLb: kgToLb(80) }); // A weigh-in does not change the profile weight.
    const goal = (await readWaterGoal(h))!, dates = ["2026-10-17", "2026-10-18", "2026-10-19"];
    const cup = async (date: string) => (await getWater(date, "rest", waterGoalWeightKg(date))).goal;
    expect(dates.map((date) => goal(date, "rest"))).toEqual(await Promise.all(dates.map(cup)));
    // "Your week" hands over the store it has: reading the saved one again for each day is slow with a year of days.
    const given = { ...loadStore(), days: { "2026-10-19": { ...loadStore().days["2026-10-18"], date: "2026-10-19", weightLb: kgToLb(50) } } };
    expect(goal("2026-10-19", "rest", given)).toBeLessThan(goal("2026-10-19", "rest"));
    expect(goal("2026-10-18", "rest")).toBeLessThan(goal("2026-10-17", "rest"));
  });

  it("reads a figure for each night, measured before typed, and leaves the stored week of sleep alone", async () => {
    const night = (date: string, minutes: number | null, typed?: number) => ({ date, minutes, source: null, hrv: null, rhr: null, readiness: null, manual: typed ? { minutes: typed } : null });
    const answer = (nights: unknown[]) => vi.fn(async () => new Response(JSON.stringify({ nights }), { status: 200 })) as unknown as typeof fetch;
    const offline = vi.fn(async () => { throw new TypeError("offline"); }) as unknown as typeof fetch;
    await fetchSleep(h, "2026-10-12", "2026-10-19", { fetchImpl: answer([night("2026-10-18", 401)]) });
    const window = await readNightWindow(h, "2026-10-04", "2026-10-17", { fetchImpl: answer([night("2026-10-06", null), night("2026-10-05", null, 420), night("2026-10-04", 390, 480)]) });
    expect(window).toEqual({ status: "ok", minutes: new Map([["2026-10-05", 420], ["2026-10-04", 390]]) });
    expect((await fetchSleep(h, "2026-10-12", "2026-10-19", { fetchImpl: offline })).value?.[0].minutes).toBe(401);
    expect(await readNightWindow(h, "2026-10-12", "2026-10-19", { fetchImpl: offline })).toEqual({ status: "unavailable" });
    const failed = (error: string, status: number) => readNightWindow(h, "2026-10-12", "2026-10-19", { fetchImpl: (async () => new Response(JSON.stringify({ error }), { status })) as typeof fetch });
    expect([await failed("unavailable", 503), await failed("internal", 500)]).toEqual([{ status: "off" }, { status: "unavailable" }]);
  });

  it("never overwrites cache on cache:false, returns null on 503/offline, and keeps default caching", async () => {
    writeCachedDaily(h, CACHED, new Date("2026-09-15T14:00:00Z"));
    const ok = vi.fn(async () => new Response(JSON.stringify(FRESH), { status: 200 }));
    expect([(await fetchDaily(h, "2026-09-22", "2026-10-19", { cache: false, fetchImpl: ok })).response?.days[0].local_date,
      readCachedDaily(h)?.response]).toEqual(["2026-10-18", CACHED]);
    for (const [impl, wantFetch, wantWindow] of [
      [() => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }),
        { response: null, fetchedAt: null, offline: false, disabled: true }, { status: "off" }],
      [() => { throw new TypeError("offline"); },
        { response: null, fetchedAt: null, offline: true, disabled: false }, { status: "unavailable" }],
    ] as const) {
      const f = vi.fn(async () => impl());
      expect([await fetchDaily(h, "2026-09-22", "2026-10-19", { cache: false, fetchImpl: f }),
        await readHealthWindow(h, "2026-09-22", "2026-10-19", { fetchImpl: f })]).toEqual([wantFetch, wantWindow]);
    }
    await fetchDaily(h, "2026-10-18", "2026-10-18", { fetchImpl: ok });
    expect(readCachedDaily(h)?.response).toEqual(FRESH);
  });
});
