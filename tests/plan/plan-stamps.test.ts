/**
 * JG-002: Plan's two answers of its own (a chip's idea cards, a read document) carry the stamp
 * their foods were judged under, because the phone writes nothing from an answer without one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentDeps } from "@/lib/server/plan-document";

const mocks = vi.hoisted(() => ({ evidence: vi.fn(), profile: vi.fn() }));
vi.mock("@/lib/coach/suggest-policy", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/suggest-policy")>(), loadSuggestionEvidence: mocks.evidence,
}));
vi.mock("@/lib/server/policy-profile", () => ({ readPolicyProfile: mocks.profile }));
vi.mock("@/lib/server/meal-snapshot-v3", () => ({ mealSnapshotV3: vi.fn() }));
vi.mock("@/lib/server/day-context", () => ({ foodsFor: vi.fn(), userFoodRefIds: vi.fn() }));
vi.mock("@/lib/server/coach-ports", () => ({ suggestionTarget: vi.fn(async () => MAIN) }));
vi.mock("@/lib/server/viewed-day", () => ({ viewedDay: () => ({ viewed: Promise.resolve({}),
  slotClock: async () => "12:30", timeOfDay: () => "12:30 PM" }) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/compose-pool-ports", () => ({ composePoolPorts: () => ({ focus: async () => undefined }) }));

import { mealSnapshotV3 } from "@/lib/server/meal-snapshot-v3";
import { foodsFor, userFoodRefIds } from "@/lib/server/day-context";
import { planIdeas } from "@/lib/server/plan-ideas";
import { readDocument } from "@/lib/server/plan-document";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { clearEvidence } from "@/tests/coach/fixtures/read-evidence";
import { readyPlanEvidence } from "@/tests/helpers/plan-evidence";
import { eats, F, MAIN } from "@/tests/helpers/meal-foods";

let clock = { rules_rev: 4, evidence_rev: 9 as number | undefined };
const client = { from: () => {
  const chain = { select: () => chain, eq: () => chain,
    maybeSingle: async () => ({ data: clock.evidence_rev === undefined ? null : { ...clock }, error: null }) };
  return chain;
} } as never;
const CLOSED = eats(F.eggs, F.chicken, F.tofu, F.rice, F.bread, F.broccoli, F.banana, F.oliveOil);
const STAMP = { rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null };

beforeEach(() => {
  vi.stubEnv("OPENROUTER_ATTESTED", "1");
  clock = { rules_rev: 4, evidence_rev: 9 };
  mocks.evidence.mockReset().mockImplementation(clearEvidence);
  mocks.profile.mockReset().mockResolvedValue({ profile: EMPTY_PROFILE, rev: 1, instances: [] });
  vi.mocked(foodsFor).mockReset().mockResolvedValue(CLOSED);
  vi.mocked(userFoodRefIds).mockResolvedValue(Object.fromEntries(Object.keys(CLOSED)
    .map((id, index) => [id, `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`])));
  vi.mocked(mealSnapshotV3).mockResolvedValue({ schemaVersion: 2, rankingVersion: "x", accountId: "u1",
    computedAt: "2026-10-08T00:00:00Z", inputsHash: "h", foods: {}, eligible: { eligibleRefIds: [],
      eligibleFoodIds: Object.keys(CLOSED), eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1 } } as never);
});

afterEach(() => vi.unstubAllEnvs());

describe("idea cards", () => {
  const ideas = () => planIdeas(client, {} as never, "u1",
    { chip: "choose", slot: "meal-2", date: "2026-10-08", zone: "America/Denver" });

  it("carry the rules they were built under", async () => {
    const answer = await ideas();
    expect(answer.cards.length).toBeGreaterThan(0);
    expect(answer.rules).toEqual(STAMP);
    expect(mocks.evidence).not.toHaveBeenCalled();
  });

  it("are judged again when a counter moved during the build", async () => {
    vi.mocked(foodsFor).mockImplementationOnce(async () => { clock.rules_rev = 5; return CLOSED; });
    expect((await ideas()).rules).toEqual({ ...STAMP, rulesVersion: 5 });
    expect(mocks.evidence).toHaveBeenCalledOnce();
  });

  it("get no stamp when one of their foods no longer passes, or the counters cannot be read", async () => {
    vi.mocked(foodsFor).mockImplementationOnce(async () => {
      clock.rules_rev = 5;
      mocks.evidence.mockResolvedValue({ status: "unavailable", preferenceFlags: [], byIdentity: {} });
      return CLOSED;
    });
    expect((await ideas()).rules).toBeNull();
    clock.evidence_rev = undefined;
    expect((await ideas()).rules).toBeNull();
  });
});

describe("a read document's matched meal", () => {
  const document = () => readDocument({} as never, client, "u", { kind: "text", text: "Lunch: rice",
    localDate: "2026-10-05", slot: "meal-2", slotTime: "12:30", targetKcal: 600 }, {
    generate: vi.fn().mockResolvedValue({ kind: "meal_plan", title: null, ingredients: [], menu: [],
      days: [{ label: "Monday", meals: [{ name: "Lunch", time: "12:30",
        foods: [{ name: "rice", amount: "150 g", grams: 150 }] }] }] }) as unknown as DocumentDeps["generate"],
    readPolicy: async () => EMPTY_PROFILE, evidence: readyPlanEvidence(),
    searchFoods: async () => [{ foodRefId: "rice-ref-1", name: "Rice, white, cooked", brand: null,
      prefStatus: null, kcalPer100g: 130, proteinPer100g: 3, carbsPer100g: 28, fatPer100g: 0,
      catalogFoodRevisionId: 1, allergenTags: [], category: [], portionGrams: 158, portionLabel: "1 cup" }],
  });

  it("carries a stamp taken after its lookups", async () => {
    const out = await document();
    if (out.kind !== "meal_plan") throw new Error(`expected a meal plan, got ${out.kind}`);
    expect(out.match?.items).toHaveLength(1);
    expect(out.match?.rules).toEqual(STAMP);
  });

  it("carries none when the rules cannot be read, and is still shown", async () => {
    mocks.profile.mockRejectedValue(new Error("settings down"));
    const out = await document();
    expect(out).toMatchObject({ kind: "meal_plan", match: { rules: null, items: [{ verdict: "allowed" }] } });
  });
});
