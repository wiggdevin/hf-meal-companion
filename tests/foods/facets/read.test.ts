import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { facetRow, HASH_A, HASH_B, JUDGED_AT } from "./_helpers";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ adminClient: vi.fn(), eq: vi.fn(), from: vi.fn(), in: vi.fn(), or: vi.fn(),
  order: vi.fn(), range: vi.fn(), select: vi.fn(), response: { data: [] as unknown[], error: null as null | { message: string } } }));
vi.mock("@/lib/server/admin", () => ({ adminClient: db.adminClient }));

const { chunkPairFilters, FACET_FILTER_MAX_CHARS, facetCacheKey: ck, readFacets } = await import("@/lib/foods/facets");
const { OCCASION_RUBRIC_VERSION, RUBRIC_VERSION } = await import("@/lib/foods/facet-questions");
const K1 = { foodKey: "catalog_revision:1", inputHash: HASH_A };
const K1B = { foodKey: "catalog_revision:1", inputHash: HASH_B };
const K2B = { foodKey: "catalog_revision:2", inputHash: HASH_B };
const paged = <T extends object>(q: T): T => { const c: T = Object.assign(q, { order: () => c, range: () => c }); return c; };
const makeKeys = (fmt: (i: number) => string) =>
  Array.from({ length: 160 }, (_, i) => ({ foodKey: fmt(i), inputHash: `\\x${i.toString(16).padStart(64, "0")}` }));
const rowsFor = (keys: { foodKey: string; inputHash: string }[], filter: string) =>
  keys.filter((k) => filter.includes(`"${k.foodKey}"`)).map((k) => facetRow({ food_key: k.foodKey, input_hash: k.inputHash }));
const readWith = async (data: unknown[], keys = [K1], facets?: string[], error: null | { message: string } = null) => {
  db.response = { data, error };
  return readFacets(keys, facets as Parameters<typeof readFacets>[1]);
};

beforeEach(() => {
  vi.clearAllMocks();
  db.response = { data: [], error: null };
  const q = { eq: db.eq, in: db.in, or: db.or, order: db.order, range: db.range,
    then: (res: (v: typeof db.response) => unknown) => Promise.resolve(db.response).then(res) };
  for (const fn of [db.eq, db.in, db.or, db.order, db.range, db.select]) fn.mockReturnValue(q);
  db.from.mockReturnValue({ select: db.select });
  db.adminClient.mockReturnValue({ from: db.from });
});
afterEach(() => vi.restoreAllMocks());

describe("readFacets", () => {
  it("uses a supplied client and skips the DB for empty requests", async () => {
    expect((await readFacets([K1], ["human_food"], { from: db.from } as unknown as Parameters<typeof readFacets>[2])).errors).toBe(0);
    expect(db.from).toHaveBeenCalledWith("food_facets");
    expect((await readFacets([])).errors).toBe(0);
    expect(db.adminClient).not.toHaveBeenCalled();
  });

  it("returns cached rows without fetch and normalises hex/base64 hashes and timestamps", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const r1 = await readWith([facetRow({ p: "0.998" }),
      facetRow({ facet: "breakfast_fit", rubric_version: 2, p: 0.75, judged_at: "2026-09-19T12:01:00.000Z" })]);
    expect([r1 instanceof Map, r1.errors, r1.get(ck(K1))]).toEqual([true, 0, {
      human_food: { p: 0.998, rubricVersion: 1, judgedAt: JUDGED_AT },
      breakfast_fit: { p: 0.75, rubricVersion: 2, judgedAt: "2026-09-19T12:01:00.000Z" } }]);
    expect(db.in).toHaveBeenCalledWith("rubric_version", [RUBRIC_VERSION, OCCASION_RUBRIC_VERSION]);
    expect(fetch).not.toHaveBeenCalled();
    const base64Hash = Buffer.from("a".repeat(64), "hex").toString("base64");
    const r2 = await readWith([facetRow({ input_hash: HASH_A.toUpperCase(), judged_at: "2026-09-19T06:00:00-06:00" }),
      facetRow({ input_hash: base64Hash, facet: "breakfast_fit", rubric_version: 2, p: 0.8,
        judged_at: new Date("2026-09-19T12:01:00.000Z") })], [K1], ["human_food", "breakfast_fit"]);
    expect([r2.errors, r2.get(ck(K1))]).toEqual([0, {
      human_food: { p: 0.9, rubricVersion: 1, judgedAt: JUDGED_AT },
      breakfast_fit: { p: 0.8, rubricVersion: 2, judgedAt: "2026-09-19T12:01:00.000Z" } }]);
  });
  it("drops stale rubrics/hashes, isolates pairs, and rejects malformed rows or errors", async () => {
    const miss1 = await readWith([facetRow({ facet: "breakfast_fit", p: 0.99 }),
      facetRow({ facet: "contains_gluten", rubric_version: 2, p: 0.99 })], [K1], ["breakfast_fit", "contains_gluten"]);
    const miss2 = await readWith([facetRow({ input_hash: HASH_B, p: 0.99 }),
      facetRow({ rubric_version: 2, p: 0.98 })], [K1], ["human_food"]);
    expect([[...miss1], miss1.errors, [...miss2], miss2.errors]).toEqual([[], 0, [], 0]);
    const two = await readWith([facetRow({ p: 0.9 }), facetRow({ input_hash: HASH_B, p: 0.7 })], [K1, K1B], ["human_food"]);
    expect([two.size, two.get(ck(K1))?.human_food?.p, two.get(ck(K1B))?.human_food?.p]).toEqual([2, 0.9, 0.7]);
    const paired = await readWith([facetRow(), facetRow({ food_key: K2B.foodKey, input_hash: HASH_B, p: 0.8 }),
      facetRow({ input_hash: HASH_B, p: 0.2 }), facetRow({ food_key: K2B.foodKey, p: 0.1 })], [K1, K2B], ["human_food"]);
    const f = String(db.or.mock.calls.at(-1)?.[0]);
    const c = (fk: string, h: string) => `and(food_key.eq."${fk}",input_hash.eq."\\\\x${h.repeat(64)}")`;
    expect([[...paired.keys()], f.includes(c("catalog_revision:1", "a")), f.includes(c("catalog_revision:2", "b")),
      f.includes(c("catalog_revision:1", "b")), f.includes(c("catalog_revision:2", "a"))])
      .toEqual([[ck(K1), ck(K2B)], true, true, false, false]);
    const badKey = { foodKey: "user_food:u1:2", inputHash: HASH_A };
    const partial = await readWith([facetRow({ food_key: badKey.foodKey, facet: "contains_gluten", p: 0.91 }),
      facetRow({ food_key: badKey.foodKey, facet: "contains_dairy", p: "wrong" })], [badKey], ["contains_gluten", "contains_dairy"]);
    const facets = ["human_food", "breakfast_fit", "lunch_fit", "dinner_fit"];
    const malformed = await readWith([null, "x", 1.5, -0.1].map((p, i) =>
      facetRow({ facet: facets[i], rubric_version: i === 0 ? 1 : 2, p })), [K1], facets);
    const errored = await readWith([facetRow({ p: 0.8 })], [K1], undefined, { message: "partial response" });
    const unavailable = await readWith([], [K1], undefined, { message: "database unavailable" });
    db.adminClient.mockImplementation(() => { throw new Error("missing environment"); });
    const threw = await readFacets([K1]);
    expect([partial.get(ck(badKey)), partial.failed(badKey), partial.errors, [...malformed], malformed.errors,
      errored.get(ck(K1)), errored.failed(K1), errored.errors, [...unavailable], unavailable.errors, [...threw], threw.errors])
      .toEqual([undefined, true, 1, [], 4, undefined, true, 1, [], 1, [], 1]);
  });
  it("splits >150 keys into bounded chunks, isolates failed chunks, and never splits one clause", async () => {
    const big = "x".repeat(50);
    expect([chunkPairFilters([]), chunkPairFilters([big, big, big], 60), chunkPairFilters(["a", "b", "c"], 100)])
      .toEqual([[], [[big], [big], [big]], [["a", "b", "c"]]]);
    const keys = makeKeys((i) => `user_food:00000000-0000-4000-8000-${String(i).padStart(12, "0")}:3`);
    db.or.mockImplementation((f: string) => paged({
      then: (res: (v: typeof db.response) => unknown) => Promise.resolve({ data: rowsFor(keys, f), error: null }).then(res) }));
    const ok = await readFacets(keys, ["human_food"]);
    const sent = db.or.mock.calls.map(([f]) => String(f));
    expect([ok.errors, ok.size, sent.length > 1]).toEqual([0, 160, true]);
    for (const f of sent) expect(encodeURIComponent(f).length).toBeLessThanOrEqual(FACET_FILTER_MAX_CHARS);
    expect(sent.join(",").match(/and\(food_key/g)).toHaveLength(160);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const catKeys = makeKeys((i) => `catalog_revision:${100_000 + i}`);
    let call = 0;
    db.or.mockImplementation((f: string) => paged({ then: (res: (v: unknown) => unknown, rej: (r: unknown) => unknown) =>
      (++call === 1 ? Promise.reject(new TypeError("fetch failed")) : Promise.resolve({ data: rowsFor(catKeys, f), error: null }))
        .then(res, rej) }));
    const partial = await readFacets(catKeys, ["human_food"]);
    expect([call > 1, partial.errors, partial.size > 0 && partial.size < 160]).toEqual([true, 1, true]);
    for (const k of catKeys) expect(partial.failed(k) ? partial.get(ck(k)) : "ok").toBe(partial.failed(k) ? undefined : "ok");
    expect(catKeys.filter((k) => partial.failed(k)).length).toBe(160 - partial.size);
    expect(warn).toHaveBeenCalledWith("[facets] cache read failed", expect.objectContaining({ message: "fetch failed" }));
  });
});
