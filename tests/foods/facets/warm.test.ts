import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allYes, catalogFood, makeFacetAdmin } from "./_helpers";

vi.mock("server-only", () => ({}));
const spy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/typesafe", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/typesafe")>()),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, o?: object) =>
    spy(p.state, p.questions, { ...o, purpose: p.purpose }) }));

const [{ FACET_BATCH_TOKEN_LIMIT, ensureFacets }, { FACETS, facetRubricVersion }, { inputHash },
  { facetState }, { claimJevCall, withJevBudget }] = await Promise.all([
  import("@/lib/foods/facet-warm"), import("@/lib/foods/facets"), import("@/lib/foods/facet-keys"),
  import("@/lib/foods/facet-questions"), import("@/lib/ai/request-budget")]);
const hashOf = (f: ReturnType<typeof catalogFood>) => inputHash({
  name: f.name, brand: f.brand, description: f.category, preparation: f.serving, ingredientsText: f.ingredientsText });
const cached = <F extends string>(id: number, facets: readonly F[], rubric: (f: F) => number) =>
  facets.map((facet) => ({ food_key: `catalog_revision:${id}`, input_hash: hashOf(catalogFood(id)),
    facet, rubric_version: rubric(facet) }));
const U = { userId: "accounting-user" };
const warm = (foods: Parameters<typeof ensureFacets>[0], opts: Partial<Parameters<typeof ensureFacets>[1]> = {},
  admin = makeFacetAdmin()) => ensureFacets(foods, { admin: admin.client, ...opts }).then((res) => ({ res, admin }));
beforeEach(() => { vi.clearAllMocks(); spy.mockImplementation(async (_s, qs) => allYes(qs, 0.8764)); });
afterEach(() => vi.restoreAllMocks());
describe("ensureFacets", () => {
  it("judges every v1 facet with food-only canonical state and persists exact identities", async () => {
    const food = catalogFood(41, { userId: "private-user-canary", weight: "private-weight-canary",
      notes: "private-gut-note-canary" });
    const { res, admin } = await warm([food], U);
    const [state, qs, opts] = spy.mock.calls[0];
    const rows = admin.upsert.mock.calls[0][0] as Record<string, unknown>[];
    expect([res, spy.mock.calls.length, Object.keys(qs).length, rows.length]).toEqual([
      expect.objectContaining({ judged: FACETS.length, skipped: 0, unknown: 0, writes: FACETS.length, errors: 0 }),
      1, FACETS.length, FACETS.length]);
    expect(state).toEqual({ foods: [facetState({ name: food.name, brand: food.brand,
      description: food.category, preparation: food.serving, ingredientsText: food.ingredientsText })] });
    expect(Object.values(qs as Record<string, { type: string }>).every((q) => q.type === "noul")).toBe(true);
    expect(opts).toMatchObject({ purpose: "food_facets", ...U });
    for (const c of ["private-user-canary", "private-weight-canary", "private-gut-note-canary", "accounting-user"]) {
      expect(JSON.stringify(state)).not.toContain(c);
    }
    expect(rows[0]).toMatchObject({ food_key: "catalog_revision:41", facet: FACETS[0], rubric_version: 1,
      p: 0.876, model: "jev-latest", user_id: null, input_hash: hashOf(catalogFood(41)) });
  });
  it("asks full questions, stores missing facets, skips cached foods, and re-warms v1 occasion facets at v2", async () => {
    const p = await warm([catalogFood(7)], U, makeFacetAdmin(cached(7, FACETS.slice(0, 2), () => 1)));
    expect(p.res).toMatchObject({ judged: FACETS.length - 2, skipped: 2, unknown: 0 });
    expect(Object.keys(spy.mock.calls[0][1])).toHaveLength(FACETS.length);
    expect((p.admin.upsert.mock.calls[0][0] as { facet: string }[]).map((r) => r.facet)).toEqual(FACETS.slice(2));
    const v2 = await warm([catalogFood(81)], U, makeFacetAdmin(cached(81, FACETS, () => 1)));
    const v2Rows = v2.admin.upsert.mock.calls[0][0] as { facet: string; rubric_version: number }[];
    expect(v2.res).toMatchObject({ judged: 4, skipped: FACETS.length - 4, unknown: 0, errors: 0 });
    expect((spy.mock.calls[1][1] as Record<string, { instructions: string }>).food_0__breakfast_fit.instructions)
      .toMatch(/typical choice at breakfast for most people who eat this food/);
    expect([v2Rows.map((r) => r.facet), v2Rows.every((r) => r.rubric_version === 2), v2.admin.upsert.mock.calls[0][1]])
      .toEqual([["breakfast_fit", "lunch_fit", "dinner_fit", "snack_fit"], true, expect.objectContaining({ ignoreDuplicates: true })]);
    spy.mockClear();
    expect((await warm([catalogFood(8)], U, makeFacetAdmin(cached(8, FACETS, facetRubricVersion)))).res)
      .toMatchObject({ judged: 0, skipped: FACETS.length, unknown: 0, errors: 0 });
    expect(spy).not.toHaveBeenCalled();
  });
  it("splits oversized batches by measured bytes and skips dry runs cleanly", async () => {
    const block = "ingredient ".repeat(3_000);
    const { res: split } = await warm([catalogFood(1, { ingredientsText: `${block}one` }),
      catalogFood(2, { ingredientsText: `${block}two` })], U);
    expect([split.batches.length, spy.mock.calls.length,
      split.batches.every((b) => b.estimatedTokens <= FACET_BATCH_TOKEN_LIMIT && b.foods === 1)]).toEqual([2, 2, true]);
    spy.mockClear();
    const dry = await warm([catalogFood(11)], { dryRun: true });
    expect([dry.res.batches.length, spy.mock.calls.length, dry.admin.upsert.mock.calls.length]).toEqual([1, 0, 0]);
    expect(dry.res).toMatchObject({ judged: 0, skipped: 0, unknown: FACETS.length, writes: 0 });
  });
  it.each([
    ["returns null", () => spy.mockResolvedValue(null), "accounting-user", null, 0, false],
    ["throws", () => spy.mockRejectedValue(new Error("provider unavailable")), "accounting-user", null, FACETS.length, false],
    ["has no accounting user", () => {}, undefined, null, FACETS.length, true],
    ["fails cache write", () => {}, "accounting-user", { message: "write unavailable" }, 0, false],
  ] as const)("leaves misses unknown when provider %s", async (_l, setup, userId, writeErr, retryable, noCall) => {
    setup();
    const { res, admin } = await warm([catalogFood(9)], userId ? { userId } : {}, makeFacetAdmin([], writeErr));
    expect(res).toMatchObject({ judged: 0, skipped: 0, unknown: FACETS.length, writes: 0, errors: 1,
      ...(retryable ? { retryableUnknown: retryable, nonRetryable: [] } : {}) });
    if (!writeErr) expect(admin.facetWrites()).toEqual([]);
    if (noCall) expect(spy).not.toHaveBeenCalled();
  });
  it("rejects oversized catalog and user foods as non-retryable and trims user food fields (§9 R4)", async () => {
    const over = (await warm([catalogFood(93, { ingredientsText: "oversized ".repeat(FACET_BATCH_TOKEN_LIMIT) })], U)).res;
    const longUser = (await warm([{ identity: { kind: "user_food", id: "22222222-2222-4222-8222-222222222222", rev: 1 },
      name: "Long", ingredientsText: "rice, ".repeat(1_000), ownerUserId: "owner" }], U)).res;
    expect(over).toMatchObject({ judged: 0, unknown: FACETS.length, retryableUnknown: 0, writes: 0, errors: 1,
      nonRetryable: [{ foodKey: "catalog_revision:93", unknown: FACETS.length, reason: "oversized" }] });
    expect([longUser.nonRetryable.length, spy.mock.calls.length]).toEqual([1, 0]);
    await warm([{ identity: { kind: "user_food", id: "11111111-1111-4111-8111-111111111111", rev: 1 },
      name: "N".repeat(300), brand: "B".repeat(300), ingredientsText: "oats, salt",
      category: "private note: my colitis food", serving: "after my flare", ownerUserId: "owner" }], U);
    expect(spy.mock.calls[0][0]).toEqual({ foods: [{ name: "N".repeat(160), brand: "B".repeat(120),
      ingredientsText: "oats, salt" }] });
  });
  it("records deterministic allergen evidence even on facet outages and logs coverage userId", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { res, admin } = await warm([catalogFood(95, { labelComplete: true,
      ingredientsText: "Water, rice flour, salt, milk powder" })], U);
    const ev = admin.writes.find((w) => w.table === "food_allergen_evidence")?.rows as
      { allergen: string; level: string; label_complete: boolean }[];
    expect(ev.find((r) => r.allergen === "dairy")).toMatchObject({ level: "listed" });
    expect(ev.find((r) => r.allergen === "egg")).toMatchObject({ level: "not_listed", label_complete: true });
    expect(res.allergenEvidence).toMatchObject({ coverage: 1, errors: 0 });
    expect(info).toHaveBeenCalledWith("[allergen-coverage]", expect.stringContaining('"coverage":1'));
    expect(info).toHaveBeenCalledWith("[allergen-coverage]", expect.stringContaining('"userId":"accounting-user"'));
    const outage = makeFacetAdmin([], null, { message: "synthetic outage" });
    await warm([catalogFood(97, { labelComplete: true, ingredientsText: "Water, rice flour, salt" })], U, outage);
    const rows = outage.writes.filter((w) => w.table === "food_allergen_evidence")
      .flatMap((w) => w.rows as { allergen: string; level: string; source: string }[]);
    expect([rows.find((r) => r.allergen === "egg"), rows.some((r) => r.source === "jev")])
      .toEqual([expect.objectContaining({ level: "not_listed", source: "label" }), false]);
    await warm([catalogFood(96, { labelComplete: true, ingredientsText: "Water, rice flour, salt, milk powder" })]);
    expect(info).toHaveBeenCalledWith("[allergen-coverage]", expect.stringContaining('"userId":null'));
  });
  it("warms outside a request scope whose three logical calls are already spent", async () => {
    spy.mockImplementation(async (_s, qs, opts) => claimJevCall(opts.purpose, "facet-warm-test") ? allYes(qs, 0.8764) : null);
    const { res } = await withJevBudget(async () => {
      for (const [purpose, id] of [["intent", "1"], ["ranking", "2"], ["sanity", "3"]] as const) {
        expect(claimJevCall(purpose, id)).toBe(true);
      }
      return warm([catalogFood(95)], U);
    });
    expect([res.judged, spy.mock.calls.length]).toEqual([FACETS.length, 1]);
  });
});
