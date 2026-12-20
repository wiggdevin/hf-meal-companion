import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ readFacets: vi.fn(), systemOne: vi.fn() }));
vi.mock("@/lib/foods/facets", async (o) => ({ ...await o<typeof import("@/lib/foods/facets")>(), readFacets: mocks.readFacets }));
vi.mock("@/lib/ai/typesafe", async (o) => ({ ...await o<typeof import("@/lib/ai/typesafe")>(),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, opts?: object) =>
    mocks.systemOne(p.state, p.questions, { ...opts, purpose: p.purpose }) }));
import { facetCacheKey, type FacetReadResult } from "@/lib/foods/facets";
import { checkSanity, type SanityDraft } from "@/lib/log/sanity";
import { FACET_THRESHOLDS, PORTION_LEVEL_THRESHOLDS } from "@/lib/foods/facet-thresholds";

const KEY = { foodKey: "catalog_revision:7", inputHash: "\\xabc" }, UNKNOWN = { sanityStatus: "unknown", warnings: [] };
const MID_HUMAN = (FACET_THRESHOLDS.human_food.mark.absent + FACET_THRESHOLDS.human_food.mark.present) / 2;
const MID_LARGE = (PORTION_LEVEL_THRESHOLDS.large.warn.absent + PORTION_LEVEL_THRESHOLDS.large.warn.present) / 2;
const FOOD = { name: "Cooked rice", brand: "Plain Foods", description: "Long grain",
  preparation: "cooked", ingredientsText: "rice, water" };
const AMOUNTS = { gramsPerServing: 180, kcalPerServing: 230 }, human = { type: "noul", noul: 0 };
const draft = (over: Partial<SanityDraft> = {}): SanityDraft =>
  ({ itemId: "item-7", food: FOOD, amounts: AMOUNTS, facetKey: KEY, ...over });
const facets = (p?: number): FacetReadResult => {
  const m = new Map();
  if (p !== undefined) m.set(facetCacheKey(KEY), { human_food: { p, rubricVersion: 1, judgedAt: "2026-09-20T00:00:00Z" } });
  return Object.assign(m, { errors: 0 }) as FacetReadResult;
};
const portion = (index: number, prob = 0.99) => ({
  type: "score", score: index, confidence: prob,
  legend: {
    "0": "Far too small to be a plausible serving of this food in the stated context.",
    "1": "Small but still a plausible serving of this food in the stated context.",
    "2": "A typical plausible serving of this food in the stated context.",
    "3": "Large but still a plausible serving of this food in the stated context.",
    "4": "Far too large to be a plausible serving of this food in the stated context.",
  },
  probabilities: Object.fromEntries([0, 1, 2, 3, 4].map((k) => [String(k), k === index ? prob : (1 - prob) / 4])),
});
const run = (p?: number, ans?: unknown, d = draft(), opts = {}) => {
  mocks.readFacets.mockResolvedValue(facets(p));
  if (ans !== undefined) mocks.systemOne.mockResolvedValue(ans);
  return checkSanity(d, opts);
};
beforeEach(() => { mocks.readFacets.mockReset(); mocks.systemOne.mockReset(); });

describe("async sanity contract", () => {
  it("short-circuits deterministic warn, cached not-food, missing amounts, and aborted signals", async () => {
    await expect(checkSanity(draft({ amounts: { gramsPerServing: 2_000, kcalPerServing: 250 } }), {}))
      .resolves.toMatchObject({ sanityStatus: "warn" });
    expect([mocks.readFacets.mock.calls.length, mocks.systemOne.mock.calls.length]).toEqual([0, 0]);
    await expect(run(0.99, undefined, draft({ amounts: { gramsPerServing: null, kcalPerServing: null } }))).resolves.toEqual(UNKNOWN);
    await expect(run(0.01)).resolves.toMatchObject({ sanityStatus: "warn",
      warnings: [{ itemId: "item-7", kind: "not_food", level: "not_food" }] });
    const ac = new AbortController(); ac.abort();
    await expect(run(undefined, undefined, draft(), { signal: ac.signal })).resolves.toEqual(UNKNOWN);
    expect(mocks.systemOne).not.toHaveBeenCalled();
  });

  it("uses cached human evidence, runs direct rubric on abstain, warns on outlier, sends only food+amounts", async () => {
    await expect(run(0.99, { portion_level: portion(2) })).resolves.toEqual({ sanityStatus: "ok", warnings: [] });
    expect(Object.keys(mocks.systemOne.mock.calls[0][1])).toEqual(["portion_level"]);
    await expect(run(MID_HUMAN, { not_human_food: human, portion_level: portion(2) })).resolves.toMatchObject({ sanityStatus: "ok" });
    expect(mocks.systemOne.mock.calls[1][1]).toHaveProperty("not_human_food");
    await expect(run(undefined, { not_human_food: human, portion_level: portion(4) }))
      .resolves.toMatchObject({ sanityStatus: "warn", warnings: [{ kind: "portion", level: "far_too_large" }] });
    await run(undefined, { not_human_food: human, portion_level: portion(2) },
      { ...draft(), condition: "private-condition", note: "private-note", weight: 123, preferenceFlags: ["private-flag"] } as never);
    expect(mocks.systemOne.mock.calls[3][0]).toEqual({ food: FOOD, amounts: AMOUNTS });
    expect(JSON.stringify(mocks.systemOne.mock.calls[3][0])).not.toMatch(/private/i);
  });

  it.each([
    ["empty", undefined, {}], ["missing portion", undefined, { not_human_food: { noul: 0 } }],
    ["malformed not-food", undefined, { not_human_food: { noul: 0 }, portion_level: portion(2) }],
    ["malformed dist", undefined, { not_human_food: human, portion_level: { ...portion(2), probabilities: { "2": 0.99 } } }],
    ["prob in warn gap", 0.99, { portion_level: portion(3, MID_LARGE) }],
    ["provider null", undefined, null],
  ])("returns unknown for %s", async (_l, p, ans) => {
    await expect(run(p, ans)).resolves.toEqual(UNKNOWN);
  });

  it("maps provider throw to unknown without throwing", async () => {
    mocks.readFacets.mockResolvedValue(facets());
    mocks.systemOne.mockRejectedValue(new Error("cap or provider failure"));
    await expect(checkSanity(draft(), {})).resolves.toEqual(UNKNOWN);
  });
});
