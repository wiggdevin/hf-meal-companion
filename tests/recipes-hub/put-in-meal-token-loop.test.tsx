// @vitest-environment jsdom
/**
 * W1 (JA-014, second review): Put in Meal reads the eligible set and the plans again on a rules
 * signal. With v8 known, an eligible answer still stamped v7 made each read a new signal, so an open
 * picker read without end. The same holds for an answer whose constraint revision is behind the known
 * one. Real eligible client, real snapshot store, a server double.
 */
import "fake-indexeddb/auto";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PutInMealPicker } from "@/components/recipes-hub/PutInMeal";
import { markAccountReady, unbindAccount } from "@/lib/device/account";
import { resetEligibleCache } from "@/lib/foods/eligible-client";
import { noteRulesRevision, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { RANKING_VERSION, SNAPSHOT_SCHEMA_VERSION } from "@/lib/meals/snapshot";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { openSnapshot } from "@/tests/helpers/open-snapshot";

const ACCOUNT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const recipe = { recipeId: "r", revisionId: "rev", name: "Satay", ingredients: [], nutritionPerServing: {} } as unknown as RecipeCandidate;
let eligibleReads = 0;
let answer: unknown;
let token: Record<string, unknown>;

beforeEach(async () => {
  markAccountReady(await resetTestAccount(ACCOUNT));
  resetEligibleCache(); resetFoodRulesMemoryForTests();
  eligibleReads = 0;
  token = { rulesVersion: 8, evidenceVersion: 3, world: "open", ruleBoundaryAt: null };
  answer = openSnapshot({ accountId: ACCOUNT, rulesVersion: 7, evidenceVersion: 3 });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/foods/rules-version") return Response.json(token);
    if (url === "/api/foods/eligible?v=3") {
      eligibleReads += 1;
      // A loop stops here, so it fails on the count below and not on a timeout.
      return eligibleReads > 20 ? new Promise<Response>(() => {}) : Response.json(answer);
    }
    return new Response("", { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

async function opensAndSettles() {
  const loadSelections = vi.fn(async () => []);
  render(<PutInMealPicker recipe={recipe} loadSelections={loadSelections} />);
  await act(async () => { await new Promise((done) => setTimeout(done, 1_500)); });
  expect(eligibleReads).toBeGreaterThan(0);
  // Two per pass (one retry of a stale answer); one pass at the opening, one for the first sighting.
  expect(eligibleReads).toBeLessThanOrEqual(4);
  const settled = eligibleReads;
  await act(async () => { await new Promise((done) => setTimeout(done, 300)); });
  expect(eligibleReads).toBe(settled);
}

it("an eligible answer behind the known token does not make an open picker read without end", opensAndSettles);

it.each([
  ["open", () => {
    const body = openSnapshot({ accountId: ACCOUNT, rulesVersion: 8, evidenceVersion: 3 });
    return { ...body, eligible: { ...body.eligible, rulesRevision: 7 } };
  }],
  ["closed", () => ({ schemaVersion: SNAPSHOT_SCHEMA_VERSION, rankingVersion: RANKING_VERSION, accountId: ACCOUNT,
    computedAt: new Date().toISOString(), inputsHash: "h", foods: {}, eligible: { eligibleRefIds: [],
      eligibleFoodIds: [], eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 7, preferenceFlags: [] } })],
])("an answer behind the known constraint revision does not either (%s food world), and the picker can be used",
  async (world, body) => {
    token.world = world;
    answer = body();
    noteRulesRevision(8, ACCOUNT);
    await opensAndSettles();
    // The days can be picked: nothing is left waiting on a read that never settles.
    expect(screen.queryByText(/Checking/)).toBeNull();
    for (const button of screen.getAllByRole("button")) expect(button).toHaveProperty("disabled", false);
  });
