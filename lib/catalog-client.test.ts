import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRevision, putRevision } from "@/lib/db/catalog-cache";
import * as cc from "./catalog-client";
import * as h from "@/tests/helpers/coloc-client-harness";

beforeEach(h.bindTestAccount);
const AT = Date.parse("2026-09-11T10:00:00.000Z");
const D = cc.SEARCH_DEBOUNCE_MS;
const HIT = { catalogFoodId: 41, revisionId: 910, description: "Chicken breast, roasted", brand: null,
  source: "fdc_sr_legacy", qualityClass: "analytical", qualityFlags: [], prepState: "roasted", score: 0.8123, prefStatus: "eats" };
const EMPTY = { hits: [] as unknown[], queryClass: "generic", autoResolve: null, catalogVersion: "v" };
const online = (hits: unknown[], extra?: object) => ({ kind: "online" as const, queryClass: "generic" as const,
  autoResolve: null, catalogVersion: "2026-04", hits: hits as never[], ...extra });
const DETAIL = { ...HIT, score: 0, prefStatus: null, category: "Poultry Products", catalogVersion: "2026-04",
  attribution: "USDA SR Legacy 2026-04", ingredients: [], kcalPer100g: 165,
  simplePer100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
  per100g: { energy_kcal: { amount: 165, unit: "kcal" }, protein: { amount: 31, unit: "g" },
    carbohydrate: { amount: 0, unit: "g" }, fat_total: { amount: 3.6, unit: "g" }, fiber_total: { amount: null, unit: "g" } },
  portions: [{ id: 3, description: "3 oz", gramWeight: 85, isDefault: true }],
  defaultPortion: { id: "3", label: "3 oz", grams: 85, kcal: 140 },
  servingPortions: [{ id: "3", label: "3 oz", grams: 85, kcal: 140 }, { id: null, label: "100 g", grams: 100, kcal: 165 }] };
const [cached, qs, ctrl, emptyF] = [() => cc.toCachedRevision(DETAIL as never, AT),
  (url: string) => new URL(url, "https://app.test").searchParams.get("q") ?? "", cc.createSearchController, () => h.jsonFetch(200, EMPTY)];
const run = (c: ReturnType<typeof ctrl>, q: string, fetchImpl: typeof fetch, extra?: object) => c.search(q, { fetchImpl, ...extra });
const blk = (reason: string) => ({ policy: { verdict: "blocked", reason } });
const dHit = (id: number, description: string, policy?: object) => ({ ...HIT, catalogFoodId: id, revisionId: id, description, ...policy });
const [S, R, t] = [cc.searchFoods, cc.toRows, h.tick];
const ec = (x: object) => expect.objectContaining(x);
const runDisc = async (q: string, f: typeof fetch) => { const p = run(ctrl(), q, f, { discover: true }); await t(D); return p; };
const BY_TERM: Record<string, unknown[]> = {
  "onion and garlic": [dHit(1, "Seasoning, garlic and onion")], "Onion and garlic": [dHit(1, "Seasoning, garlic and onion")],
  onion: [dHit(2, "Onions, raw", blk("category:onion_garlic")), dHit(1, "Seasoning, garlic and onion")],
  garlic: [dHit(3, "Garlic, raw")], leek: [], shallot: [],
};
const termFetch = (fail: string[] = [], hold = false) => {
  const [urls, signals, hang] = [[] as string[], [] as AbortSignal[], h.hangFetch(true)];
  const fetchImpl = h.asFetch(async (input: string, init?: RequestInit) => {
    urls.push(input);
    if (init?.signal) signals.push(init.signal);
    if (fail.includes(qs(input))) throw new TypeError("Failed to fetch");
    return hold ? hang(input, init) : h.jsonRes({ ...EMPTY, hits: BY_TERM[qs(input)] ?? [] });
  });
  return { fetchImpl, urls, signals };
};

describe("searchFoods & toRows", () => {
  it.each([["returns empty for blank queries without fetching", async () => {
      const f = h.jsonFetch(200, {});
      expect(await S("   ", { fetchImpl: f })).toEqual({ kind: "empty" });
      expect(f).not.toHaveBeenCalled();
    }],
    ["propagates aborts instead of falling back", async () => {
      const ac = new AbortController();
      ac.abort();
      await expect(S("banana", { fetchImpl: h.failFetch(h.abortErr()), signal: ac.signal })).rejects.toThrow(/Aborted/);
    }],
    ["maps online hits to USDA tiles preserving score order", () => {
      const rows = R(online([HIT, { ...HIT, catalogFoodId: 42, revisionId: 911, score: 0.4, prefStatus: null }]));
      expect([rows.map((r) => r.score), rows[0]]).toEqual([[0.8123, 0.4],
        ec({ sourceTile: "USDA", prefStatus: "eats", offline: false, revisionId: 910 })]);
    }],
    ["maps off-sourced hits to OFF", () =>
      expect(R(online([{ ...HIT, source: "off" }], { queryClass: "branded" }))[0].sourceTile).toBe("OFF")],
    ["returns no rows for empty results", () => expect(R({ kind: "empty" })).toEqual([])],
    ["marks offline rows and tiles account foods MINE", () => {
      const s = { kcalPer100g: null, per100g: null, defaultPortion: null,
        portions: [{ id: null, label: "100 g", grams: 100, kcal: null }] };
      const rows = R({ kind: "offline", reason: "network", hits: [
        { id: "chicken-breast", name: "Chicken breast", source: "db", score: 900, ...s },
        { id: "my-shake", name: "Her shake", source: "mine", score: 950, ...s },
      ] });
      expect([rows.every((r) => r.offline), rows.map((r) => r.sourceTile), rows[1].offlineFoodId])
        .toEqual([true, ["USDA", "MINE"], "my-shake"]);
    }],
  ])("%s", (_l, fn) => fn());
  it.each([["chicken breast", { limit: 10 }, { ...EMPTY, hits: [HIT], autoResolve: { revisionId: 910, score: 0.8123, margin: 0.21 },
      catalogVersion: "2026-04" }, "/api/foods/search?q=chicken+breast&limit=10", "Chicken breast, roasted"],
    ["rx bar", { brand: "RXBAR", prep: "raw" }, { ...EMPTY, queryClass: "branded", catalogVersion: "x" },
      "/api/foods/search?q=rx+bar&limit=25&brand=RXBAR&prep=raw", undefined],
  ])("parses 200 and encodes params for %s", async (q, opts, body, url, firstDesc) => {
    const f = h.jsonFetch(200, body);
    const r = await S(q, { fetchImpl: f, ...opts } as Parameters<typeof S>[1]);
    expect([r, h.firstCall(f)[0]]).toEqual([ec({ kind: "online", queryClass: body.queryClass, catalogVersion: body.catalogVersion }), url]);
    if (firstDesc) expect(r.kind === "online" && r.hits[0].description).toBe(firstDesc);
  });
  it.each([["503 no_catalog", "banana", h.jsonFetch(503, { error: "no_catalog" }), "no_catalog"],
    ["200 empty -> real bean identities", "bean", emptyF(), "no_match"],
    ["fetch throw", "banana", h.failFetch(), "network"],
  ])("falls back offline on %s", async (_l, q, f, reason) => {
    const r = await S(q, { fetchImpl: f });
    expect([r.kind === "offline", r.kind === "offline" && r.reason, r.kind === "offline" && r.hits.length > 0])
      .toEqual([true, reason, true]);
    if (q === "bean") expect(r.kind === "offline" && r.hits.some((x) => /bean/i.test(x.name))).toBe(true);
  });
  it.each([["no rules", { description: "Pizza, cheese" }, []],
    ["allergen", { description: "Trail Mix", brand: "Nature Valley", ...blk("allergen:gluten") }, ["gluten"]],
    ["category", { description: "Honey", ...blk("category:simple_sugars") }, ["simple_sugars"]],
    ["avoid_list", { description: "Reacted food", ...blk("avoid_list") }, ["avoid_list"]],
    ["diet rule", { description: "Pork chop", ...blk("rule:pork") }, ["pork"]],
    ["diet rule on an allergen", { description: "Trail mix", ...blk("rule:contains_allergen:peanut") }, ["peanut"]],
    ["diet rule on milk", { description: "Kefir", ...blk("rule:contains_dairy") }, ["dairy"]],
  ])("maps policy verdict: %s", (_l, patch, offPlan) => expect(R(online([{ ...HIT, ...patch }]))[0].offPlan).toEqual(offPlan));
});

describe("createSearchController", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it.each([["waits the debounce before calling fetch", async () => {
      const f = emptyF();
      const p = run(ctrl(), "chi", f);
      expect(f).not.toHaveBeenCalled();
      await t(D);
      await p;
      expect(f).toHaveBeenCalledTimes(1);
    }],
    ["replaces a keystroke inside the window and resolves the first null", async () => {
      const [f, c] = [emptyF(), ctrl()];
      const first = run(c, "chi", f);
      await t(D / 2);
      const second = run(c, "chick", f);
      await t(D);
      expect([await first, (await second)?.kind]).toEqual([null, "offline"]);
      expect(f).toHaveBeenCalledTimes(1);
    }],
    ["aborts an in-flight request on the next keystroke", async () => {
      const sigs: (AbortSignal | undefined)[] = [];
      const f = h.asFetch(async (_u: string, i?: RequestInit) => {
        sigs.push(i?.signal ?? undefined);
        return new Response("{}", { status: 503 });
      });
      const c = ctrl();
      const first = run(c, "chi", f);
      await t(D);
      const second = run(c, "chick", f);
      await t(D);
      await Promise.all([first, second]);
      expect(sigs.map((s) => s?.aborted)).toEqual([true, false]);
    }],
    ["cancel() drops a pending keystroke without fetching", async () => {
      const [f, c] = [emptyF(), ctrl()];
      const p = run(c, "chi", f);
      c.cancel();
      await t(D * 2);
      expect(await p).toBeNull();
      expect(f).not.toHaveBeenCalled();
    }],
    ["settles all three promises after late stale response & second supersession", async () => {
      let resolveA!: (res: Response) => void;
      const [fetchBC, c] = [emptyF(), ctrl()];
      const a = run(c, "chi", h.asFetch(() => new Promise<Response>((r) => { resolveA = r; })));
      await t(D);
      const b = run(c, "chick", fetchBC);
      await t(D / 2);
      resolveA(h.jsonRes(EMPTY));
      await t(0);
      const third = run(c, "chicken", fetchBC);
      await t(D);
      expect([await a, await b, (await third)?.kind]).toEqual([null, null, "offline"]);
    }],
    ["uses alias rows when phrase has none without auto-resolving", async () => {
      const res = await runDisc("beans", h.asFetch(async (input: string) => {
        const hits = qs(input) === "lentils" ? [dHit(9, "Lentils, raw")] : [];
        return h.jsonRes({ ...EMPTY, hits, autoResolve: hits.length ? { revisionId: 9, score: 0.9, margin: 0.5 } : null });
      }));
      expect([res?.kind, res?.kind === "online" && res.autoResolve, R(res!).map((r) => r.key)]).toEqual(["online", null, ["catalog:9"]]);
    }],
    ["aborts every discovery term of a superseded keystroke", async () => {
      const [held, c] = [termFetch([], true), ctrl()];
      const first = run(c, "onion and garlic", held.fetchImpl, { discover: true });
      await t(D);
      const firstSignals = [...held.signals];
      expect(firstSignals.some((s) => s.aborted)).toBe(false);
      const second = run(c, "onion", termFetch().fetchImpl, { discover: true });
      await t(D);
      expect([await first, (await second)?.kind, firstSignals.length, firstSignals.every((s) => s.aborted)])
        .toEqual([null, "online", 5, true]);
    }],
  ])("%s", (_l, fn) => fn());
  it.each([["merges bounded terms raw phrase first", "Onion and garlic", [],
      ["Onion and garlic", "onion", "garlic", "leek", "shallot"], ["catalog:1", "catalog:2", "catalog:3"], "onion_garlic"],
    ["sends ordinary query once", "garlic", [], ["garlic"], ["catalog:3"], undefined],
    ["keeps phrase answer when alias fails", "onion and garlic", ["garlic"],
      ["onion and garlic", "onion", "garlic", "leek", "shallot"], ["catalog:1", "catalog:2"], undefined],
  ])("discovery: %s", async (_l, query, fail, expectedQs, keys, offPlan) => {
    const { fetchImpl, urls } = termFetch(fail);
    const res = await runDisc(query, fetchImpl);
    expect([res?.kind, urls.map(qs), R(res!).map((r) => r.key)]).toEqual(["online", expectedQs, keys]);
    if (offPlan) expect(R(res!)[1].offPlan).toContain(offPlan);
  });
});

describe("detail & revision cache", () => {
  beforeEach(h.resetIdbAccount);
  it.each([["200 -> ok", false, h.jsonFetch(200, DETAIL), "ok", "/api/foods/41"],
    ["404 -> not_found", false, h.jsonFetch(404, { error: "not_found" }), "not_found", undefined],
    ["offline cached", true, h.failFetch(), "cached", undefined],
    ["offline uncached", false, h.failFetch(), "blocked", undefined],
  ])("getFoodDetail: %s", async (_l, seed, fetchImpl, kind, url) => {
    if (seed) await putRevision(cached());
    const r = await cc.getFoodDetail(41, { revisionId: 910, fetchImpl });
    expect(r.kind).toBe(kind);
    if (url) expect(h.firstCall(fetchImpl)[0]).toBe(url);
    if (kind === "cached") expect(r.kind === "cached" && r.revision.per_100g.protein).toBe(31);
  });
  it.each([["toCachedRevision keeps zero vs null apart and copies portions", () => expect(cached()).toMatchObject({
      per_100g: { carbohydrate: 0, fiber_total: null }, version_label: "2026-04", cached_at: "2026-09-11T10:00:00.000Z",
      portions: [{ id: 3, description: "3 oz", gramWeight: 85, isDefault: true }],
    })],
    ["toCachedRevision mirrors UI serving fields without colliding", () => expect(cached()).toMatchObject({
      kcalPer100g: 165, per100g: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
      defaultPortion: { id: "3", label: "3 oz", grams: 85, kcal: 140 },
      servingPortions: [{ id: "3", label: "3 oz", grams: 85, kcal: 140 }, { id: null, label: "100 g", grams: 100, kcal: 165 }],
    })],
    ["cacheDetail writes the revision through to IndexedDB", async () => {
      await cc.cacheDetail(DETAIL as never, AT);
      expect(await getRevision(910)).toMatchObject({ description: "Chicken breast, roasted" });
    }],
  ])("%s", (_l, fn) => fn());
});
