import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { appleHealthConnectionState, fetchDaily, readCachedDaily, writeCachedDaily } from "@/lib/health-client";
import { probeBodyCapability, resetCapabilityCache } from "@/lib/health/capability";
import { DEFAULT_TZ, healthTimeZone, type DailyHealthResponse } from "@/lib/health/contract";
import { localDateOf, rollUpDay } from "@/lib/health/daily";
import { normalizeHealthAutoExport } from "@/lib/health/normalize";
import { safeReturnTo } from "@/lib/health/oura-return";
import { oauthReturnTo, ouraReturnUrl } from "@/lib/server/oura-return";
import { REPLAY_WINDOW_MS, withinReplayWindow } from "@/lib/health/replay";
import { ouraGet, OURA_RETRY_DELAYS_MS } from "@/lib/oura/client";
import { ouraActivityToSamples, ouraReadinessToSamples, ouraSleepToSamples } from "@/lib/oura/map";
import { openOauth, sealOauth } from "@/lib/server/crypto";
import { listSources } from "@/lib/server/health-daily";
import { issueSourceToken, openOauthAnyKey, resealOauth, resolveSourceByToken } from "@/lib/server/health-tokens";
import { hashToken, toBytea } from "@/lib/server/tokens";
import { guardFlags, keyFromEnv, parseArgs, reseal } from "@/scripts/reseal-health-tokens";
import { dbOk, jsonRes, KEY_BYTES, ORIGIN, UUID_A } from "./_oura_harness";

type Source = DailyHealthResponse["sources"][number];
const [NY, STAMP, NOW] = ["America/New_York", new Date("2026-09-15T14:00:00Z"), new Date("2026-09-20T12:00:00Z")];
const [CACHE_KEY, oldKey, newKey] = [`smc:u:${UUID_A}:health_daily`, KEY_BYTES, randomBytes(32)];
const DAY = { local_date: "2026-09-15", steps: 1300, active_kcal: 96, sleep_minutes: 444, body_mass_kg: 57.6 };
const STALE = { days: [{ ...DAY, sources: ["Oura"] }], sources: [] };
const RESPONSE = {
  days: [{ ...DAY, resting_heart_rate: 47, hrv_sdnn: 45, readiness_score: 78, sources: ["Oura"], provenance: {} }], sources: [],
};
const src = (kind: Source["kind"], over: Partial<Source> = {}): Source =>
  ({ id: "apple-1", kind, device_label: "Apple source", last_received_at: null, revoked: false, ...over });
const hdr = (f: { mock: { calls: unknown[][] } }) => new Headers((f.mock.calls[0][1] as RequestInit).headers).get("x-smc-account");
const TOK = { access_token: "oura-access", refresh_token: "oura-refresh",
  expires_at: "2026-09-15T15:00:00.000Z", scope: "daily personal" };
const SLEEP = { id: "sleep-1", day: "2026-09-15", bedtime_start: "2026-09-14T23:05:00-04:00",
  bedtime_end: "2026-09-15T07:11:00-04:00", total_sleep_duration: 26640, time_in_bed: 29160,
  average_heart_rate: 52.3, lowest_heart_rate: 48, average_hrv: 68, type: "long_sleep" };
const appleAndOura = (appleSteps: number, ouraSteps: number) => ({
  hae: normalizeHealthAutoExport({ data: { metrics: [
    { name: "step_count", units: "count", data: [{ date: "2026-09-15 00:00:00 -0400", qty: appleSteps, source: "Watch" }] },
    { name: "active_energy", units: "kcal", data: [{ date: "2026-09-15 00:00:00 -0400", qty: 500, source: "Watch" }] },
  ] } }, NY).samples,
  oura: ouraActivityToSamples({ id: "a1", day: "2026-09-15", steps: ouraSteps, active_calories: 420 }),
});
type Sealed = { id: string; oauth: string };
const fakeResealDb = (health: Sealed[], race?: string, calendar: Sealed[] | { code: string } = []) => {
  const writes: string[] = [];
  const table = (name: string) => {
    const lost = name === "calendar_connections" && !Array.isArray(calendar) ? calendar : null, key = name === "calendar_connections" ? "user_id" : "id";
    const rows = name === "calendar_connections" ? (Array.isArray(calendar) ? calendar : []) : health;
    const select = (cols: string) => {
      expect(cols).toBe(`id:${key}, oauth`);
      const q = { after: "", not: () => q, order: (c: string) => { expect(c).toBe(key); return q; },
        gt: (c: string, v: string) => { expect([c, v !== ""]).toEqual([key, true]); q.after = v; return q; },
        limit: async () => (lost ? { data: null, error: lost } : dbOk(rows.filter((r) => r.id > q.after).slice(0, 2))) };
      return q;
    };
    const update = (v: { oauth: string }) => ({ eq: (_c: string, id: string) => ({ eq: (_d: string, exp: string) => ({
      select: () => {
        const r = rows.find((x) => x.id === id);
        if (!r || r.oauth !== exp || id === race) return dbOk([]);
        r.oauth = v.oauth; writes.push(id); return dbOk([{ id }]);
      },
    }) }) });
    return { select, update };
  };
  return { admin: { from: table } as never, writes };
};
const rows3 = () => [1, 2, 3].map((i) => ({ id: String(i), oauth: sealOauth(TOK, i === 2 ? newKey : oldKey) }));
const store = new Map<string, string>();
let h: AccountHandle;
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  unbindAccount(); resetCapabilityCache(); h = bindAccount(UUID_A);
});
afterEach(() => vi.unstubAllEnvs());

describe("health client, capability, replay & sources", () => {
  it("probes capability only when ready, checks 36h connection states, caches daily rows, replay, and listSources", async () => {
    markAccountReady(h);
    const f1 = vi.fn(async () => new Response("{}", { status: 200 }));
    expect([await probeBodyCapability(f1 as never), hdr(f1)]).toEqual(["enabled", UUID_A]);
    unbindAccount(); resetCapabilityCache();
    const f2 = vi.fn(async () => jsonRes({ error: "unavailable" }, 503));
    const probe = probeBodyCapability(f2 as never);
    await Promise.resolve(); expect(f2).not.toHaveBeenCalled();
    markAccountReady((h = bindAccount(UUID_A)));
    expect([await probe, hdr(f2)]).toEqual(["disabled", UUID_A]);

    const conn = (rows: Source[]) => appleHealthConnectionState(rows, false, NOW);
    for (const kind of ["apple_health_shortcut", "health_auto_export"] as const) {
      expect(conn([])).toMatchObject({ status: "Not set up", detail: null, action: "Connect", hasActiveSource: false });
      expect(conn([src(kind)])).toMatchObject({ status: "Setup started · waiting for first sync", action: "Manage" });
      expect(conn([src(kind, { last_received_at: "2026-09-19T00:00:00Z" })])).toMatchObject({
        status: "Syncing · last received 36 h ago", detail: null, hasActiveSource: true });
      expect(conn([src(kind, { last_received_at: "2026-09-18T23:59:00Z" })])).toEqual({
        status: "Needs attention · last received 36 h ago", detail: "Open your Shortcut or exporter and run it once.",
        action: "Manage", hasActiveSource: true });
    }
    expect(conn([src("apple_health_shortcut", { revoked: true, last_received_at: "2026-09-20T11:59:00Z" }),
      src("oura", { id: "oura", last_received_at: "2026-09-20T11:59:00Z" })]).status).toBe("Not set up");
    expect(appleHealthConnectionState([src("apple_health_shortcut")], true, NOW).status).toBe("Not available yet");

    writeCachedDaily(h, RESPONSE, STAMP);
    expect([[...store.keys()], readCachedDaily(h)]).toEqual([[CACHE_KEY], { fetchedAt: STAMP.toISOString(), response: RESPONSE }]);
    store.set(CACHE_KEY, "{not json"); expect(readCachedDaily(h)).toBeNull();
    store.set(CACHE_KEY, JSON.stringify({ fetchedAt: STAMP.toISOString(), response: STALE }));
    expect(readCachedDaily(h)?.response.days[0].provenance).toEqual({});

    const get = () => fetchDaily(h, "2026-09-15", "2026-09-15");
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes(RESPONSE)));
    expect(await get()).toMatchObject({ response: RESPONSE, offline: false, disabled: false });
    expect(readCachedDaily(h)?.response).toEqual(RESPONSE);
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes(STALE)));
    expect([(await get()).response?.days[0].provenance, readCachedDaily(h)?.response.days[0].provenance]).toEqual([{}, {}]);
    writeCachedDaily(h, RESPONSE, STAMP);
    vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ error: "unavailable" }, 503)));
    expect([(await get()).disabled, readCachedDaily(h)?.response]).toEqual([true, RESPONSE]);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await get()).toMatchObject({ response: RESPONSE, offline: true, fetchedAt: STAMP.toISOString() });

    // Recovery never reuses the same day's cache when a fresh sync cannot be checked.
    expect(await fetchDaily(h, "2026-09-15", "2026-09-15", { recovery: true })).toMatchObject({ response: null, offline: true });
    expect(REPLAY_WINDOW_MS).toBe(600_000);
    for (const [ts, win, ok] of [["2026-09-15T13:55:00Z", undefined, true], ["2026-09-15T14:05:00Z", undefined, true],
      ["2026-09-15T13:50:00Z", undefined, true], ["2026-09-15T13:30:00Z", undefined, false],
      ["soon", undefined, false], ["2026-09-15T13:30:00Z", 3_600_000, true]] as const) expect(withinReplayWindow(ts, STAMP, win)).toBe(ok);
    const rows = [
      { id: "noisy", kind: "health_auto_export", device_label: "Phone", last_received_at: "2026-09-20T12:00:00Z" },
      { id: "older", kind: "apple_health_shortcut", device_label: "Shortcut", last_received_at: "2026-09-10T12:00:00Z" },
    ];
    const eq = vi.fn().mockResolvedValue({ data: rows.map((r) => ({ ...r, revoked_at: null })), error: null });
    const from = vi.fn((_table: string) => ({ select: () => ({ eq }) }));
    await expect(listSources({ from } as never, "user-1")).resolves.toEqual(rows.map((r) => ({ ...r, revoked: false })));
    expect([from.mock.calls.length, from.mock.calls[0][0]]).toEqual([1, "health_source_status"]);
  });
  it("seals/opens with fresh 12-byte IV, manages smh_ tokens, and validates reseal", async () => {
    const [oldS, newS] = [sealOauth(TOK, oldKey), sealOauth(TOK, newKey)];
    expect([oldS.includes("oura-access"), openOauth(oldS, oldKey), sealOauth(TOK, oldKey) === oldS]).toEqual([false, TOK, false]);
    expect(Buffer.from(oldS, "base64").length).toBe(28 + Buffer.byteLength(JSON.stringify(TOK), "utf8"));
    const bad = Buffer.from(oldS, "base64"); bad[20] ^= 0xff;
    for (const fn of [() => openOauth(bad.toString("base64"), oldKey),
      () => openOauth(oldS, newKey), () => sealOauth(TOK, randomBytes(16))]) expect(fn).toThrow();
    const { raw, hash } = issueSourceToken();
    expect([raw.startsWith("smh_") && raw.length > 40 && hash.equals(hashToken(raw)), issueSourceToken().raw !== raw])
      .toEqual([true, true]);
    const stub = (row: Record<string, unknown> | null) => {
      const eq = vi.fn(() => ({ is: () => ({ maybeSingle: () => dbOk(row) }) }));
      return { admin: { from: () => ({ select: () => ({ eq }) }) } as never, eq };
    };
    const known = hashToken("smh_abc");
    const db = stub({ id: "src-1", user_id: "user-1", kind: "health_auto_export", token_hash: `\\x${known.toString("hex")}` });
    expect(await resolveSourceByToken(db.admin, "smh_abc")).toEqual({ id: "src-1", userId: "user-1", kind: "health_auto_export" });
    expect(db.eq).toHaveBeenCalledWith("token_hash", toBytea(known));
    expect(await resolveSourceByToken(stub(null).admin, "smh_nope")).toBeNull();
    const wrong = stub({ id: "src-1", user_id: "user-1", kind: "oura", token_hash: `\\x${hashToken("smh_other").toString("hex")}` });
    expect(await resolveSourceByToken(wrong.admin, "smh_abc")).toBeNull();
    const moved = resealOauth(oldS, oldKey, newKey);
    expect([moved.changed, openOauth(moved.sealed, newKey)]).toEqual([true, TOK]);
    expect(() => openOauth(moved.sealed, oldKey)).toThrow();
    expect(resealOauth(newS, oldKey, newKey)).toEqual({ sealed: newS, changed: false });
    expect(() => resealOauth(sealOauth(TOK, randomBytes(32)), oldKey, newKey)).toThrow();
    vi.stubEnv("HEALTH_TOKEN_KEY", newKey.toString("base64")); expect(() => openOauthAnyKey(oldS)).toThrow();
    vi.stubEnv("HEALTH_TOKEN_KEY_PREVIOUS", oldKey.toString("base64"));
    expect([openOauthAnyKey(oldS), openOauthAnyKey(newS)]).toEqual([TOK, TOK]);

    const dryRows = rows3(), dryBefore = dryRows.map((r) => r.oauth), dry = fakeResealDb(dryRows);
    expect([await reseal(dry.admin, oldKey, newKey, false), dry.writes, dryRows.map((r) => r.oauth)])
      .toEqual([{ total: 3, resealed: 2, alreadyNew: 1, raced: 0, failed: 0 }, [], dryBefore]);
    const liveRows = rows3(), live = fakeResealDb(liveRows); await reseal(live.admin, oldKey, newKey, true);
    for (const r of liveRows) expect(openOauth(r.oauth, newKey)).toEqual(TOK);
    expect(await reseal(live.admin, oldKey, newKey, true)).toEqual({ total: 3, resealed: 0, alreadyNew: 3, raced: 0, failed: 0 });
    const raced = rows3(), badDb = fakeResealDb([{ id: "1", oauth: "bm9wZQ==" }]);
    expect([(await reseal(fakeResealDb(raced, "3").admin, oldKey, newKey, true)).raced, openOauth(raced[2].oauth, oldKey),
      (await reseal(badDb.admin, oldKey, newKey, true)).failed]).toEqual([1, TOK, 1]);
    // The calendar table is re-sealed too, by its own key; before its migration there is none.
    const calendar = [{ id: "u1", oauth: sealOauth(TOK, oldKey) }];
    expect((await reseal(fakeResealDb(rows3(), undefined, calendar).admin, oldKey, newKey, true)).resealed).toBe(3); expect(openOauth(calendar[0].oauth, newKey)).toEqual(TOK);
    expect((await reseal(fakeResealDb(rows3(), undefined, { code: "PGRST205" }).admin, oldKey, newKey, true)).total).toBe(3);
    await expect(reseal(fakeResealDb(rows3(), undefined, { code: "57014" }).admin, oldKey, newKey, true)).rejects.toThrow("57014");
    expect([parseArgs([]), guardFlags(parseArgs(["--commit", "--production"]))])
      .toEqual([{ commit: false, production: false }, ["--fix", "--production"]]);
    for (const fn of [() => parseArgs(["--fix"]), () => keyFromEnv("K", {}), () => keyFromEnv("K", { K: "AAAA" })]) expect(fn).toThrow();
    expect(keyFromEnv("K", { K: newKey.toString("base64") }).equals(newKey)).toBe(true);
  });
  it("handles ouraGet retries/401, Oura mappers/day rollup (A010/A014/B264), and return path safety", async () => {
    const sleepFn = vi.fn(async (_ms: number) => {});
    const ok = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => jsonRes({ data: [{ id: "x" }] }));
    expect(await ouraGet("daily_activity", { start_date: "2026-09-14" }, { accessToken: "a", fetchFn: ok, sleepFn }))
      .toEqual({ data: [{ id: "x" }] });
    expect([String(ok.mock.calls[0][0]), (ok.mock.calls[0][1] as RequestInit).headers]).toEqual([
      "https://api.ouraring.com/v2/usercollection/daily_activity?start_date=2026-09-14",
      expect.objectContaining({ authorization: "Bearer a" }),
    ]);
    expect(OURA_RETRY_DELAYS_MS).toEqual([1000, 2000, 4000]);
    const busy = vi.fn(async () => new Response("busy", { status: 429 }));
    await expect(ouraGet("sleep", {}, { accessToken: "a", fetchFn: busy, sleepFn })).rejects.toThrow(/429/);
    expect([busy.mock.calls.length, sleepFn.mock.calls.map((c) => c[0])]).toEqual([4, [1000, 2000, 4000]]);
    const retry = vi.fn().mockResolvedValueOnce(new Response("no", { status: 401 }))
      .mockResolvedValueOnce(jsonRes({ data: [{ id: "x" }] }));
    const refresh = vi.fn(async () => "fresh");
    await ouraGet("sleep", {}, { accessToken: "stale", fetchFn: retry, refresh, sleepFn });
    expect([refresh.mock.calls.length, (retry.mock.calls[1][1] as RequestInit).headers])
      .toEqual([1, expect.objectContaining({ authorization: "Bearer fresh" })]);
    const unauth = vi.fn(async () => new Response("no", { status: 401 }));
    await expect(ouraGet("sleep", {}, { accessToken: "stale", fetchFn: unauth, sleepFn })).rejects.toThrow(/401/);
    const out = ouraSleepToSamples(SLEEP);
    expect(out.map((s) => s.type)).toEqual(["sleep_asleep", "sleep_in_bed", "resting_heart_rate", "hrv_sdnn"]);
    expect(out[0]).toMatchObject({ value: 444, unit: "min", device_label: "Oura", vendor_sample_id: "sleep-1:sleep_asleep",
      start_time: "2026-09-15T03:05:00.000Z", end_time: "2026-09-15T11:11:00.000Z", tz: DEFAULT_TZ });
    expect([out[1].value, out[2].value, localDateOf(out[0].start_time, healthTimeZone(null, NY, null)),
      localDateOf(out[0].start_time, DEFAULT_TZ)]).toEqual([486, 48, "2026-09-14", "2026-09-15"]);
    const act = ouraActivityToSamples({
      id: "act-1", day: "2026-09-15", steps: 9412, active_calories: 431, timestamp: "2026-09-15T04:00:00-04:00",
    });
    expect([act.map((s) => [s.type, s.value]), act[0].vendor_sample_id])
      .toEqual([[["step_count", 9412], ["active_energy", 431]], "act-1:step_count"]);
    expect(ouraReadinessToSamples({ id: "rdy-1", day: "2026-09-15", score: 78, timestamp: "2026-09-15T04:00:00-04:00" }))
      .toMatchObject([{ type: "readiness_score", value: 78, unit: "score" }]);
    expect([ouraSleepToSamples({ id: "x", day: "2026-09-15" }), ouraSleepToSamples(null),
      ouraActivityToSamples({ id: "a", day: "2026-09-15" }), ouraReadinessToSamples({ id: "r", day: "2026-09-15", score: null })])
      .toEqual([[], [], [], []]);

    const { hae, oura } = appleAndOura(8000, 8200), day = rollUpDay([...hae, ...oura], NY), tie = appleAndOura(8000, 8000);
    expect([hae.length, day.local_date, day.steps, day.active_kcal, day.provenance.step_count?.kind,
      day.provenance.active_energy?.kind, rollUpDay([...tie.oura, ...tie.hae], NY).steps])
      .toEqual([2, "2026-09-15", 8200, 500, "Oura", "Watch", 8000]);
    for (const s of ouraSleepToSamples({ ...SLEEP, bedtime_start: "2026-09-14T23:30:00-04:00",
      bedtime_end: "2026-09-15T07:00:00-04:00", total_sleep_duration: 25200 }, NY)) {
      expect([s.tz, localDateOf(s.start_time, s.tz)]).toEqual([NY, "2026-09-14"]);
    }
    const haeSleep = normalizeHealthAutoExport({ data: { metrics: [{ name: "sleep_analysis", units: "hr", data: [
      { date: "2026-09-15 07:00:00 -0400", asleep: 6.8, sleepStart: "2026-09-14 23:30:00 -0400",
        sleepEnd: "2026-09-15 07:00:00 -0400", source: "Apple Watch" },
    ] }] } }, NY).samples;
    const [r1] = ouraReadinessToSamples({ id: "r1", day: "2026-09-15", score: 80, timestamp: "2026-09-15T00:00:00-04:00" }, NY);
    const [r2] = ouraReadinessToSamples({ id: "r2", day: "2026-09-15", score: 80, timestamp: "2026-09-15T00:00:00+09:00" }, NY);
    expect([localDateOf(haeSleep[0].start_time, haeSleep[0].tz), r1.tz, localDateOf(r1.start_time, r1.tz),
      localDateOf(r2.start_time, r2.tz)]).toEqual(["2026-09-14", NY, "2026-09-15", "2026-09-15"]);

    expect(["/body?tab=sleep", `${ORIGIN}/foods#recipes`].map((p) => safeReturnTo(p, ORIGIN)))
      .toEqual(["/body?tab=sleep", "/foods#recipes"]);
    for (const p of ["/", "/settings", "/onboarding", "/body", "/foods"]) expect(safeReturnTo(p, ORIGIN)).toBe(p);
    for (const bad of ["//evil.test/path", "https://evil.test/path", "javascript:alert(1)", "/\\evil.test",
      "/body\nLocation: https://evil.test", "", "https://evil.example", "https://evil.example/settings",
      "/.//evil.example/p", "/./%2F/evil.example", "/admin", "/settings/../api/export", "/api/health/oura/start"]) {
      expect(safeReturnTo(bad, ORIGIN)).toBeNull();
    }
    for (const t of ["https://evil.example", "/.//evil.example/p", "//evil.example"]) {
      expect(ouraReturnUrl(`nonce.${Buffer.from(t).toString("base64url")}`, ORIGIN).href).toBe(`${ORIGIN}/settings`);
    }
    expect([oauthReturnTo(`nonce.${Buffer.from("/body?tab=sleep").toString("base64url")}`, ORIGIN),
      oauthReturnTo("nonce.aHR0cHM6Ly9ldmlsLnRlc3Q", ORIGIN), oauthReturnTo(null, ORIGIN)])
      .toEqual(["/body?tab=sleep", "/settings", "/settings"]);
  });
});
