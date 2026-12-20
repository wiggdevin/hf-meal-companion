import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import BodyTodayCardView, { asOfText, sleepText, todayCardRows, type TodayCardRow } from "@/components/BodyTodayCard";
import TabBar, { tabBarLayout } from "@/components/TabBar";
import { BODY_CAPABILITY_KEY, probeBodyCapability, readBodyCapability, resetBodyCapabilityForTests } from "@/lib/health/capability";
import { shouldProbeBody } from "@/lib/health/capability-client";
import { fetchDaily } from "@/lib/health-client";
import { applyDays, INITIAL_TODAY_BODY, pickDay, viewedDate } from "@/lib/health/today-card";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { DailyHealthRow } from "@/lib/health/contract";
import { expectText, healthRow, jsonRes, makeEstimate, TEST_UID } from "./_fixtures";

vi.mock("next/navigation", () => ({ usePathname: vi.fn(() => "/"), useRouter: () => ({ push: vi.fn() }) }));

const DAY: DailyHealthRow = healthRow("2026-09-15", {
  steps: 1300, active_kcal: 96, sleep_minutes: 444, body_mass_kg: 57.6,
  resting_heart_rate: 47, hrv_sdnn: 45, readiness_score: 78, sources: ["Apple Watch", "Withings"],
  provenance: {
    step_count: { kind: "health_auto_export", end: "2026-09-15T22:30:00Z" },
    active_energy: { kind: "apple_health_shortcut", end: "2026-09-15T23:30:00Z" },
    sleep_asleep: { kind: "oura", end: "2026-09-15T12:00:00Z" },
    body_mass: { kind: "manual", end: "2026-09-15T11:12:00Z" },
  },
});
const ESTIMATE = makeEstimate("estimating", {
  localDate: "2026-09-15", tdeeKcal: 1820, qualifiedDays: 24, weighInCount: 24,
  engineVersion: "v1", profileTdeeKcal: undefined, learningDaysRemaining: undefined, activityContext: undefined,
});
const plain = (m: string) => m.replaceAll("<!-- -->", "");
const mockStorage = (map: Map<string, string>) => ({
  getItem: (k: string) => map.get(k) ?? null,
  setItem: (k: string, v: string) => { map.set(k, v); },
  removeItem: (k: string) => { map.delete(k); },
});

let session = new Map<string, string>();
let local = new Map<string, string>();

beforeEach(() => {
  session = new Map();
  local = new Map();
  const [ls, ss] = [mockStorage(local), mockStorage(session)];
  vi.stubGlobal("localStorage", ls);
  vi.stubGlobal("sessionStorage", ss);
  vi.stubGlobal("window", {
    sessionStorage: ss, localStorage: ls,
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  });
  vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ error: "unavailable" }, 503)));
  resetBodyCapabilityForTests();
  unbindAccount();
  markAccountReady(bindAccount(TEST_UID));
  vi.stubEnv("TZ", "UTC");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); resetBodyCapabilityForTests(); });

describe("todayCardRows and formatting", () => {
  it("lists ordered rows, honours units, omits missing values, and handles pre-T11 provenance", () => {
    const rows = todayCardRows(DAY);
    expect(rows.map((r) => r.key)).toEqual(["step_count", "active_energy", "sleep_asleep", "body_mass"]);
    expect(rows[0]).toMatchObject({ value: "1,300 steps", source: "Apple Health" });
    expect(rows[1]).toMatchObject({ label: "Device active energy", value: "96 kcal",
      meta: "Device estimate · not added to your food target" });
    expect(rows[2]).toMatchObject({ value: "7:24", source: "Oura" });
    expect(rows[3]).toMatchObject({ value: "127 lb", source: "Typed in" });
    const row: TodayCardRow = rows[0];
    expect(Object.keys(row).sort()).toEqual(["asOf", "key", "label", "meta", "source", "value"]);
    expect(todayCardRows(DAY, "kg").find((r) => r.key === "body_mass")?.value).toMatch(/^\d+(?:\.\d+)? kg$/);
    expect(todayCardRows({ ...DAY, steps: null, active_kcal: null }).some((r) => /step_count|active_energy/.test(r.key))).toBe(false);
    expect(todayCardRows(healthRow("2026-09-15"))).toEqual([]);

    for (const [m, s] of [[444, "7:24"], [425, "7:05"], [60, "1:00"], [59, "0:59"], [0, "0:00"]] as const) expect(sleepText(m)).toBe(s);
    for (const [iso, s] of [["2026-09-15T22:30:00Z", "10:30 PM"], ["2026-09-15T09:05:00Z", "9:05 AM"],
      ["2026-09-15T00:07:00Z", "12:07 AM"], [null, "—"], ["not a time", "—"]] as const) expect(asOfText(iso)).toBe(s);

    const legacy = { ...DAY, resting_heart_rate: null, hrv_sdnn: null, readiness_score: null,
      sources: ["Oura"], provenance: undefined as unknown as DailyHealthRow["provenance"] };
    const legacyRows = todayCardRows(legacy);
    expect(legacyRows.map((r) => r.key)).toEqual(["step_count", "active_energy", "sleep_asleep", "body_mass"]);
    expect(legacyRows[0]).toMatchObject({ asOf: null, source: "Other" });
  });
});

describe("BodyTodayCard", () => {
  it("renders loaded, empty, loading, profile error, and offline states with sources, as-of times, glass shell, neutral glyphs", () => {
    const markup = renderToStaticMarkup(<BodyTodayCardView day={DAY} />);
    expectText(markup, [
      "1,300 steps", "7:24", '<span class="kcal font-semibold tabular-nums">96</span> kcal',
      "Device estimate · not added to your food target", "127 lb", "Apple Health", "Oura",
      "Typed in", "as of ", 'href="/train"', "tap", "shell", "surface", "<svg",
    ], ["#c96f4a", "#8b7bb8", "#6f7f57", "#c9a24a", "--color-gauge-", "Offline"]);
    expectText(plain(markup), ["Apple Health · as of 10:30 PM", "Device estimate · not added to your food target",
      "Oura · as of 12:00 PM", "Typed in · as of 11:12 AM"]);

    expectText(renderToStaticMarkup(<BodyTodayCardView day={null} />),
      ["No body data yet — connect a source in Settings."], ["as of "]);
    expectText(renderToStaticMarkup(<BodyTodayCardView day={null} loading />),
      ["Loading…"], ["No body data yet — connect a source in Settings."]);
    expectText(renderToStaticMarkup(<BodyTodayCardView day={DAY} profileError />),
      ["Couldn&#x27;t read your profile — open Train"], ["Still learning your burn"]);
    expectText(plain(renderToStaticMarkup(<BodyTodayCardView day={DAY} offline fetchedAt="2026-09-15T14:00:00Z" />)),
      ["Offline", "last synced"]);
    expect(plain(renderToStaticMarkup(<BodyTodayCardView day={DAY} stale />))).toContain("Offline");
  });

  it("renders a day cached before T11 without provenance instead of throwing", async () => {
    unbindAccount();
    const h = bindAccount(TEST_UID);
    local.set(`smc:u:${h.userId}:health_daily`, JSON.stringify({
      fetchedAt: "2026-09-15T14:00:00Z",
      response: { days: [{ local_date: "2026-09-15", steps: 1300, active_kcal: 96,
        sleep_minutes: 444, body_mass_kg: 57.6, sources: ["Oura"] }], sources: [] },
    }));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const row = (await fetchDaily(h, "2026-09-15", "2026-09-15")).response!.days[0];
    let markup = "";
    expect(() => { markup = renderToStaticMarkup(<BodyTodayCardView day={row} />); }).not.toThrow();
    expect(row.provenance).toEqual({});
    expectText(plain(markup), ["1,300 steps", "Other · as of —"]);
  });
});

describe("capability cache, TabBar, and today-card state", () => {
  it("caches 200/503, skips /sign-in, and retries after 401 or network error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({})));
    expect(readBodyCapability()).toBe("unknown");
    expect(await probeBodyCapability()).toBe("enabled");
    expect([session.get(BODY_CAPABILITY_KEY), readBodyCapability()]).toEqual(["enabled", "enabled"]);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);

    resetBodyCapabilityForTests();
    session.clear();
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ error: "unavailable" }, 503)));
    expect([await probeBodyCapability(), readBodyCapability()]).toEqual(["disabled", "disabled"]);

    for (const mock of [
      vi.fn().mockResolvedValueOnce(jsonRes({}, 401)).mockResolvedValueOnce(jsonRes({})),
      vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(jsonRes({})),
    ]) {
      resetBodyCapabilityForTests();
      session.clear();
      vi.stubGlobal("fetch", mock);
      expect([await probeBodyCapability(), readBodyCapability(), session.has(BODY_CAPABILITY_KEY)])
        .toEqual(["unknown", "unknown", false]);
      expect(await probeBodyCapability()).toBe("enabled");
      expect(mock).toHaveBeenCalledTimes(2);
    }
    expect([shouldProbeBody("/sign-in"), shouldProbeBody("/"), shouldProbeBody(null)]).toEqual([false, true, true]);
  });

  it("keeps four labelled tabs across capability states and enforces pure date transitions", () => {
    vi.stubGlobal("window", undefined);
    const bar = (c: "unknown" | "enabled" | "disabled") => renderToStaticMarkup(<TabBar bodyCapability={c} />);
    const hrefs = (m: string) => [...m.matchAll(/href="([^"]+)"/g)].map((x) => x[1]);
    const on = hrefs(bar("enabled"));
    expect(on).toEqual(["/", "/shop", "/train", "/community"]);
    expect([hrefs(bar("disabled")), hrefs(bar("unknown"))]).toEqual([on, on]);
    expectText(bar("disabled"), [">Today</span>", ">Train</span>"]);
    expect([tabBarLayout(320, 4).compact, tabBarLayout(360, 4).compact, tabBarLayout(320, 4).columns]).toEqual([true, false, 4]);

    const r = (d: string) => healthRow(d, { steps: 1 });
    expect(pickDay([r("2026-09-14"), r("2026-09-15"), r("2026-09-16")], "2026-09-15")?.local_date).toBe("2026-09-15");
    expect([pickDay([r("2026-09-14"), r("2026-09-16")], "2026-09-15"), pickDay([], "2026-09-15"), pickDay(null, "2026-09-15")])
      .toEqual([null, null, null]);
    const live = applyDays(INITIAL_TODAY_BODY, "2026-09-15", [r("2026-09-14"), r("2026-09-15")]);
    expect(live).toMatchObject({ row: { local_date: "2026-09-15" }, loading: false, offline: false, fetchedAt: null });
    expect(live.days).toHaveLength(2);
    expect(viewedDate(live, "2026-09-15")).toBe(live);
    const settled = { ...applyDays(INITIAL_TODAY_BODY, "2026-09-15", [r("2026-09-15")], true, "2026-09-15T08:00:00Z"),
      estimate: ESTIMATE, stale: true };
    expect(settled).toMatchObject({ offline: true, fetchedAt: "2026-09-15T08:00:00Z" });
    expect(viewedDate(settled, "2026-09-16")).toMatchObject({
      row: null, loading: true, days: [], estimate: ESTIMATE, offline: false, fetchedAt: null, stale: true,
    });
    expect(applyDays(INITIAL_TODAY_BODY, "2026-09-15", [r("2026-09-10")])).toMatchObject({ row: null, loading: false });
  });
});
