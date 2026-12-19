import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentDeps } from "@/lib/server/plan-document";
import { ADMIN_STUB, makeFoodHit, mockMaybeSingleClient } from "./_doc";

const mocks = vi.hoisted(() => ({ evidence: vi.fn(), profile: vi.fn() }));
vi.mock("@/lib/coach/suggest-policy", async (orig) =>
  ({ ...await orig<typeof import("@/lib/coach/suggest-policy")>(), loadSuggestionEvidence: mocks.evidence }));
vi.mock("@/lib/server/policy-profile", () => ({ readPolicyProfile: mocks.profile }));
vi.mock("@/lib/server/meal-snapshot-v3", () => ({ mealSnapshotV3: vi.fn() }));
vi.mock("@/lib/server/day-context", () => ({ foodsFor: vi.fn(), userFoodRefIds: vi.fn() }));
vi.mock("@/lib/server/coach-ports", () => ({ suggestionTarget: vi.fn(async () => MAIN) }));
vi.mock("@/lib/server/viewed-day", () => ({ viewedDay: () => ({ viewed: Promise.resolve({}),
  slotClock: async () => "12:30", timeOfDay: () => "12:30 PM" }) }));
vi.mock("@/lib/server/constraints", () => ({ getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/compose-pool-ports", () => ({ composePoolPorts: () => ({ focus: async () => undefined }) }));

import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { foodsFor, userFoodRefIds } from "@/lib/server/day-context";
import { mealSnapshotV3 } from "@/lib/server/meal-snapshot-v3";
import { readDocument } from "@/lib/server/plan-document";
import { planIdeas } from "@/lib/server/plan-ideas";
import { clearEvidence } from "@/tests/coach/fixtures/read-evidence";
import { eats, F, MAIN } from "@/tests/helpers/meal-foods";
import { readyPlanEvidence } from "@/tests/helpers/plan-evidence";

let clock = { rules_rev: 4, evidence_rev: 9 as number | undefined };
const { client } = mockMaybeSingleClient(() => ({ data: clock.evidence_rev === undefined ? null : { ...clock }, error: null }));
const CLOSED = eats(F.eggs, F.chicken, F.tofu, F.rice, F.bread, F.broccoli, F.banana, F.oliveOil);
const STAMP = { rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null };
beforeEach(() => {
  vi.stubEnv("OPENROUTER_ATTESTED", "1");
  clock = { rules_rev: 4, evidence_rev: 9 };
  mocks.evidence.mockReset().mockImplementation(clearEvidence);
  mocks.profile.mockReset().mockResolvedValue({ profile: EMPTY_PROFILE, rev: 1, instances: [] });
  vi.mocked(foodsFor).mockReset().mockResolvedValue(CLOSED);
  vi.mocked(userFoodRefIds).mockResolvedValue(Object.fromEntries(Object.keys(CLOSED)
    .map((id, i) => [id, `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`])));
  vi.mocked(mealSnapshotV3).mockResolvedValue({ schemaVersion: 2, rankingVersion: "x", accountId: "u1",
    computedAt: "2026-10-08T00:00:00Z", inputsHash: "h", foods: {}, eligible: { eligibleRefIds: [],
      eligibleFoodIds: Object.keys(CLOSED), eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1 } } as never);
});
afterEach(() => vi.unstubAllEnvs());
describe("idea cards and read document stamps (JG-002)", () => {
  const ideas = () => planIdeas(client, ADMIN_STUB, "u1",
    { chip: "choose", slot: "meal-2", date: "2026-10-08", zone: "America/Denver" });
  const document = () => readDocument(ADMIN_STUB, client, "u", { kind: "text", text: "Lunch: rice",
    localDate: "2026-10-05", slot: "meal-2", slotTime: "12:30", targetKcal: 600 }, {
    generate: vi.fn().mockResolvedValue({ kind: "meal_plan", title: null, ingredients: [], menu: [],
      days: [{ label: "Monday", meals: [{ name: "Lunch", time: "12:30",
        foods: [{ name: "rice", amount: "150 g", grams: 150 }] }] }] }) as unknown as DocumentDeps["generate"],
    readPolicy: async () => EMPTY_PROFILE, evidence: readyPlanEvidence(),
    searchFoods: async () => [makeFoodHit("Rice, white, cooked", { foodRefId: "rice-ref-1", kcalPer100g: 130,
      proteinPer100g: 3, carbsPer100g: 28, fatPer100g: 0, portionGrams: 158, portionLabel: "1 cup" })],
  });
  it("stamps idea cards, re-judges on moved counters, and drops stamp on failure or missing counters", async () => {
    const answer = await ideas(), c0 = mocks.evidence.mock.calls.length;
    vi.mocked(foodsFor).mockImplementationOnce(async () => { clock.rules_rev = 5; return CLOSED; });
    const moved = await ideas(), c1 = mocks.evidence.mock.calls.length;
    clock.rules_rev = 4;
    vi.mocked(foodsFor).mockImplementationOnce(async () => {
      clock.rules_rev = 5; mocks.evidence.mockResolvedValue({ status: "unavailable", preferenceFlags: [], byIdentity: {} });
      return CLOSED;
    });
    const failed = await ideas(); clock.evidence_rev = undefined;
    expect([answer.cards.length > 0, answer.rules, c0, moved.rules, c1, failed.rules, (await ideas()).rules])
      .toEqual([true, STAMP, 0, { ...STAMP, rulesVersion: 5 }, 1, null, null]);
  });
  it("stamps a read document's matched meal and shows it with null stamp when rules fail", async () => {
    const out = await document();
    if (out.kind !== "meal_plan") throw new Error(`expected a meal plan, got ${out.kind}`);
    expect([out.match?.items.length, out.match?.rules]).toEqual([1, STAMP]);
    mocks.profile.mockRejectedValue(new Error("settings down"));
    expect(await document()).toMatchObject({ kind: "meal_plan", match: { rules: null, items: [{ verdict: "allowed" }] } });
  });
});
