import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { expectHttpError } from "./_helpers";
vi.mock("server-only", () => ({}));
const limiter = vi.hoisted(() => ({ enforce: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: limiter.enforce }));
const { geocodePlace, nearbyStores, usStateAt, placesUserAgent, geocodeUrl, PLACES_UNAVAILABLE_MESSAGE, PlacesCache,
  storesFrom, storesQuery, BIG_BOX, FULL_STORES_FIRST, STORE_MAX, OVERPASS_OUT_MAX } = await import("@/lib/server/places");
const [ENV, AREA, EARLY] = [{ VERCEL_PROJECT_PRODUCTION_URL: "meals.example.app" }, "Mission District San Francisco", () => 2_000_000];
const HIT = [{ lat: "37.759865", lon: "-122.414798",
  display_name: "Mission District, San Francisco, California, 94110, United States" }];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const resFetch = (body: unknown, status = 200) => vi.fn().mockResolvedValue(json(body, status));
const hangFetch = () => vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_, rej) => {
  init.signal?.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")));
})) as unknown as typeof globalThis.fetch;
const bodyData = (f: ReturnType<typeof vi.fn>, i = 0) =>
  new URLSearchParams(String((f.mock.calls[i] as [string, RequestInit])[1].body)).get("data") ?? "";
const g = (o: Parameters<typeof geocodePlace>[2], q = AREA, c = "US") => geocodePlace(q, c, { env: ENV, now: EARLY, ...o });
const n = (o: Parameters<typeof nearbyStores>[2], lat = 37.76, lon = -122.41) =>
  nearbyStores(lat, lon, { env: ENV, now: EARLY, ...o });
const sp = (q: string, c: string) => new URL(geocodeUrl(q, c)).searchParams;
const store = (id: number, name: string, lat: number, lon: number, type = "node") => (type === "node"
  ? { type, id, lat, lon, tags: { shop: "supermarket", name } }
  : { type, id, center: { lat, lon }, tags: { shop: "supermarket", name } });
const err503 = (p: Promise<unknown>) => expectHttpError(p, 503, "places_unavailable");
const expectUnavail = async (p: Promise<unknown>) => expect((await err503(p)).message).toBe(PLACES_UNAVAILABLE_MESSAGE);
const noSecrets = (secrets: string[]) => { for (const s of secrets) expect(logged).not.toContain(s); };
let logged = "";
beforeEach(() => {
  [logged] = [""];
  vi.clearAllMocks();
  limiter.enforce.mockResolvedValue(undefined);
  for (const lvl of ["log", "info", "warn", "error"] as const) vi.spyOn(console, lvl).mockImplementation((...a: unknown[]) => {
    logged += `${a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")}\n`;
  });
});
afterEach(() => { vi.restoreAllMocks(); });
describe("usStateAt", () => {
  const at = (o: Parameters<typeof usStateAt>[2], lat = 39.7401, lon = -104.9851) => usStateAt(lat, lon, { env: ENV, now: EARLY, ...o });
  const hit = (country_code?: string, iso?: string) => ({ address: { country_code, "ISO3166-2-lvl4": iso } });
  it("asks for the state only, with a rounded point, and once for the same place", async () => {
    const fetch = resFetch(hit("us", "US-CO")), cache = new PlacesCache();
    expect([await at({ fetch, cache }), await at({ fetch, cache }, 39.7399)]).toEqual(["CO", "CO"]); expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit], p = new URL(url);
    expect([p.origin + p.pathname, p.searchParams.get("lat"), p.searchParams.get("lon"), p.searchParams.get("zoom"), (init.headers as Record<string, string>)["user-agent"]])
      .toEqual(["https://nominatim.openstreetmap.org/reverse", "39.74", "-104.99", "5", placesUserAgent(ENV)]);
    expect(limiter.enforce).toHaveBeenCalledWith("places:nominatim", 1, 2);
  });
  it.each([[hit("ca", "CA-ON"), "outside"], [hit("us"), null], [hit("us", "US-CO-1"), null], [hit(), null], [{ error: "Unable to geocode" }, null]])("%j is %s", async (body, state) => expect(await at({ fetch: resFetch(body) })).toBe(state));
  it("refuses a point that is none, and says when the map does not answer", async () => {
    const unused = vi.fn(); await expectHttpError(at({ fetch: unused }, 91), 400, "bad_request"); expect(unused).not.toHaveBeenCalled(); await expectUnavail(at({ fetch: resFetch({}, 500) }));
  });
});
describe("User-Agent and geocodePlace", () => {
  it("normalizes app User-Agent, returns null when invalid, and refuses both calls with no UA", async () => {
    expect([placesUserAgent(ENV), placesUserAgent({ VERCEL_PROJECT_PRODUCTION_URL: "https://meals.example.app/" })])
      .toEqual([expect.stringMatching(/^[A-Za-z ]+\/1\.0 \(\+https:\/\/meals\.example\.app\)$/), placesUserAgent(ENV)]);
    for (const env of [{}, { VERCEL_PROJECT_PRODUCTION_URL: "  " }, { VERCEL_PROJECT_PRODUCTION_URL: "not a host" }]) {
      expect(placesUserAgent(env)).toBeNull();
    }
    const unused = vi.fn();
    await expectUnavail(geocodePlace(AREA, "US", { fetch: unused, env: {} }));
    await expectUnavail(nearbyStores(37.76, -122.41, { fetch: unused, env: {} }));
    expect([unused.mock.calls.length, limiter.enforce.mock.calls.length]).toEqual([0, 0]);
  });
  it("rounds point, hits Nominatim with User-Agent, and uses postalcode for postal queries", async () => {
    const fetch = resFetch(HIT);
    expect(await g({ fetch }, AREA, "us")).toEqual({ lat: 37.76, lon: -122.41, label: "Mission District, San Francisco" });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    const p = new URL(url);
    expect([p.origin, p.pathname, p.searchParams.get("q"), p.searchParams.get("countrycodes"), p.searchParams.get("postalcode"),
      p.searchParams.get("limit"), (init.headers as Record<string, string>)["user-agent"]])
      .toEqual(["https://nominatim.openstreetmap.org", "/search", AREA, "us", null, "1", placesUserAgent(ENV)]);
    for (const zip of ["94110", "94110-1234"]) {
      const s = sp(zip, "US");
      expect([s.get("postalcode"), s.get("countrycodes"), s.get("q"), s.get("country")]).toEqual([zip, "us", null, null]);
    }
    const gb = sp("SW1A 1AA", "GB");
    expect([gb.get("postalcode"), gb.get("countrycodes"), gb.get("country"), sp("M5V 2T6", "CA").get("postalcode"),
      sp("75011", "FR").get("postalcode"), sp("10 Main Street", "US").get("q")])
      .toEqual(["SW1A 1AA", "gb", null, "M5V 2T6", "75011", "10 Main Street"]);
  });
  it("requires country (400), takes Nominatim slot before fetch, and waits once on busy slot", async () => {
    const unused = vi.fn();
    for (const c of ["", "USA", "1A", undefined as unknown as string]) {
      await expectHttpError(geocodePlace(AREA, c, { fetch: unused, env: ENV, now: EARLY }), 400, "country_required");
    }
    expect([unused.mock.calls.length, limiter.enforce.mock.calls.length]).toEqual([0, 0]);
    const [fetch, busy] = [resFetch(HIT), new HttpError(429, "rate_limited", "Too many.")];
    const sleep = vi.fn().mockResolvedValue(undefined);
    await g({ fetch });
    expect([limiter.enforce.mock.calls[0], limiter.enforce.mock.invocationCallOrder[0] < fetch.mock.invocationCallOrder[0]])
      .toEqual([["places:nominatim", 1, 2], true]);
    limiter.enforce.mockRejectedValueOnce(busy);
    expect([(await g({ fetch: resFetch(HIT), sleep })).lat, sleep.mock.calls.length]).toEqual([37.76, 1]);
    limiter.enforce.mockRejectedValue(busy);
    await err503(g({ fetch: unused, sleep }));
    expect(unused).not.toHaveBeenCalled();
  });
  it.each([
    ["local clock late slot", () => {}, [2_001_500, 2_001_500, 2_002_010], 500],
    ["limiter window clock late slot", () => { limiter.enforce.mockResolvedValueOnce(2_002_000).mockResolvedValueOnce(2_004_000); },
      [2_002_020, 2_002_020, 2_002_030], 0],
  ])("waits for next window on %s", async (_n, setup, times, waitMs) => {
    setup();
    const seq = [...times];
    const [sleep, fetch] = [vi.fn().mockResolvedValue(undefined), resFetch(HIT)];
    await g({ fetch, sleep, now: () => (seq.length > 1 ? seq.shift()! : seq[0]) });
    expect([sleep.mock.calls[0], limiter.enforce.mock.calls.length, fetch.mock.calls.length]).toEqual([[waitMs], 2, 1]);
  });
  it("answers 503 on double-late slot, 429/5xx, timeout, network, malformed; 404 on empty; logs no secrets", async () => {
    const unused = resFetch(HIT);
    await err503(g({ fetch: unused, sleep: async () => undefined, now: () => 2_001_950 }));
    expect(unused).not.toHaveBeenCalled();
    for (const s of [429, 500, 503]) await expectUnavail(g({ fetch: resFetch({ error: "busy" }, s) }));
    await err503(g({ fetch: hangFetch(), nominatimMs: 10 }));
    expect([logged.includes("status 429"), logged.includes("timeout")]).toEqual([true, true]);
    await err503(g({ fetch: vi.fn().mockRejectedValue(new TypeError(AREA)) }));
    await err503(g({ fetch: resFetch({ not: "a list" }) }));
    await expectHttpError(g({ fetch: resFetch([]) }, "Nowhereville"), 404, "place_not_found");
    await expectHttpError(g({ fetch: resFetch([], 500) }, "94110"), 503);
    expect([logged.includes("status 429"), logged.includes("timeout"), logged !== ""]).toEqual([true, true, true]);
    noSecrets(["Mission", "94110", "San Francisco", "37.7", "-122.4"]);
  });
});
describe("nearbyStores", () => {
  it("asks Overpass with [timeout:8], 4 km rounded point, sorts nearest-first with integer metres and way ids", async () => {
    const fetch = resFetch({ elements: [store(1, "Rainbow Grocery", 37.7695, -122.4155),
      store(2, "Bi-Rite Market", 37.7616, -122.4256), store(3, "Safeway", 37.7643, -122.4310, "way")] });
    const stores = await n({ fetch }, 37.759865, -122.414798);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    const q = bodyData(fetch);
    expect([fetch.mock.calls.length, url, init.method, q.startsWith("[out:json][timeout:8];")])
      .toEqual([1, "https://overpass-api.de/api/interpreter", "POST", true]);
    for (const s of ["(around:4000,37.76,-122.41)", "supermarket|grocery|greengrocer", "[\"name\"]"]) expect(q).toContain(s);
    expect([q.includes("37.7598"), (init.headers as Record<string, string>)["user-agent"]]).toEqual([false, placesUserAgent(ENV)]);
    expect([stores.map((s) => s.name), stores.find((s) => s.name === "Safeway")?.id,
      stores.every((s, i, all) => Number.isInteger(s.distanceM) && (i === 0 || all[i - 1].distanceM <= s.distanceM))])
      .toEqual([["Rainbow Grocery", "Bi-Rite Market", "Safeway"], "way/3", true]);
  });
  it("retries once at 8 km when <3 stores, keeps first on retry error, drops unnamed/twins, caps at 25", async () => {
    const one = () => json({ elements: [store(1, "Corner Grocer", 37.761, -122.411)] });
    const expand = vi.fn().mockResolvedValueOnce(one()).mockResolvedValueOnce(json({ elements: [
      store(1, "Corner Grocer", 37.761, -122.411), store(2, "Far Market", 37.80, -122.44),
      store(3, "Farther Foods", 37.72, -122.45)] }));
    expect([(await n({ fetch: expand })).length, expand.mock.calls.length,
      bodyData(expand, 1).includes("(around:8000,37.76,-122.41)")]).toEqual([3, 2, true]);
    const failRetry = vi.fn().mockResolvedValueOnce(one()).mockResolvedValueOnce(json({ error: "busy" }, 429));
    expect([(await n({ fetch: failRetry })).map((s) => s.name), failRetry.mock.calls.length]).toEqual([["Corner Grocer"], 2]);
    const many = Array.from({ length: 40 }, (_, i) => store(100 + i, `Store ${i}`, 37.76 + i * 0.0005, -122.41));
    const unnamed = { type: "node", id: 1, lat: 37.7601, lon: -122.41, tags: { shop: "grocery" } };
    const dedup = await n({ fetch: resFetch({ elements: [unnamed,
      store(2, "Twin Market", 37.7602, -122.4101), store(3, "Twin Market", 37.7603, -122.4101, "way"), ...many] }) });
    expect([dedup.length, dedup.filter((s) => s.name === "Twin Market").length, new Set(dedup.map((s) => s.id)).size])
      .toEqual([25, 1, 25]);
  });
  it("also asks for the big stores the map files elsewhere, and says which stores are full ones", () => {
    const q = storesQuery(37.76, -122.41, 4_000);
    for (const name of BIG_BOX) expect(q).toContain(name);
    expect([q.match(/around:4000,37\.76,-122\.41/g)?.length, q.includes("wholesale|department_store")]).toEqual([2, true]);
    const shops = ["supermarket", "wholesale", "department_store", "grocery", "greengrocer", "deli", "butcher"];
    const elements = shops.map((shop, i) => ({ type: "node", id: i + 1, lat: 37.76 + i * 0.001, lon: -122.41, tags: { shop, name: `The ${shop}` } }));
    expect(storesFrom({ elements }, 37.76, -122.41, 4_000).map((s) => s.full)).toEqual([true, true, true, false, false, false, false]);
  });
  it("keeps full stores on a street of delis, nearest first, and fills the rest with the small shops", () => {
    const delis = Array.from({ length: 40 }, (_, i) =>
      ({ type: "node", id: 500 + i, lat: 37.76 + i * 0.0002, lon: -122.41, tags: { shop: "deli", name: `Deli ${i}` } }));
    for (const [there, kept] of [[3, 3], [20, FULL_STORES_FIRST]]) {
      const markets = Array.from({ length: there }, (_, i) => store(i + 1, `Market ${i}`, 37.78 + i * 0.0002, -122.41));
      const rows = storesFrom({ elements: [...delis, ...markets] }, 37.76, -122.41, 4_000), metres = rows.map((s) => s.distanceM);
      expect([rows.length, metres]).toEqual([STORE_MAX, [...metres].sort((a, b) => a - b)]);
      expect([rows.filter((s) => s.full).map((s) => s.name), rows.filter((s) => !s.full).map((s) => s.name)]).toEqual([
        Array.from({ length: kept }, (_, i) => `Market ${i}`), Array.from({ length: STORE_MAX - kept }, (_, i) => `Deli ${i}`)]);
    }
  });
  it("maps 429/timeout to 503 without coords in logs, uses OVERPASS_OUT_MAX, overpass slot, and caches points", async () => {
    await err503(n({ fetch: resFetch({}, 429) }, 37.759865, -122.414798));
    await expectUnavail(n({ fetch: hangFetch(), overpassMs: 10 }, 37.759865, -122.414798));
    expect([logged.includes("status 429"), logged.includes("timeout")]).toEqual([true, true]);
    noSecrets(["37.7", "-122.4"]);
    expect([OVERPASS_OUT_MAX >= 400, storesQuery(37.76, -122.41, 4_000).includes(`out center ${OVERPASS_OUT_MAX};`)])
      .toEqual([true, true]);
    const els = Array.from({ length: 120 }, (_, i) => store(i + 1, `Store ${i + 1}`, 37.76 + (120 - i) * 0.0002, -122.41));
    const nearest = await n({ fetch: vi.fn(async () => json({ elements: els })) });
    expect([nearest.length, nearest[0].name, nearest.map((r) => r.name).includes("Store 1")]).toEqual([25, "Store 120", false]);
    limiter.enforce.mockClear();
    await n({ fetch: resFetch({ elements: [] }) });
    expect(new Set(limiter.enforce.mock.calls.map((c: unknown[]) => c[0]))).toEqual(new Set(["places:overpass"]));
    const [unused, cf, cache] = [vi.fn(async () => json({ elements: [] })),
      resFetch({ elements: Array.from({ length: 4 }, (_, i) => store(i + 1, `Store ${i}`, 37.76, -122.41)) }), new PlacesCache()];
    limiter.enforce.mockRejectedValue(new HttpError(429, "rate_limited", "slow down"));
    await err503(n({ fetch: unused, sleep: async () => undefined }));
    expect(unused).not.toHaveBeenCalled();
    limiter.enforce.mockResolvedValue(undefined);
    expect([await n({ fetch: cf, cache }, 37.759, -122.409), cf.mock.calls.length])
      .toEqual([await n({ fetch: cf, cache }, 37.761, -122.412), 1]);
  });
});
