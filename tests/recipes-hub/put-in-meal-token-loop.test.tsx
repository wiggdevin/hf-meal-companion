// @vitest-environment jsdom
/**
 * W1 (JA-014, second review): Put in Meal reads the eligible set and the plans again on a rules
 * signal. With v8 known, an eligible answer still stamped v7 made each read a new signal, so an open
 * picker read without end. Real eligible client, real snapshot store, a server double.
 */
import "fake-indexeddb/auto";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PutInMealPicker } from "@/components/recipes-hub/PutInMeal";
import { markAccountReady, unbindAccount } from "@/lib/device/account";
import { resetEligibleCache } from "@/lib/foods/eligible-client";
import { resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { openSnapshot } from "@/tests/helpers/open-snapshot";

const ACCOUNT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const recipe = { recipeId: "r", revisionId: "rev", name: "Satay", ingredients: [], nutritionPerServing: {} } as unknown as RecipeCandidate;
let eligibleReads = 0;

beforeEach(async () => {
  markAccountReady(await resetTestAccount(ACCOUNT));
  resetEligibleCache(); resetFoodRulesMemoryForTests();
  eligibleReads = 0;
  const behind = openSnapshot({ accountId: ACCOUNT, rulesVersion: 7, evidenceVersion: 3 });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/foods/rules-version") return Response.json({ rulesVersion: 8, evidenceVersion: 3, world: "open" });
    if (url === "/api/foods/eligible?v=3") {
      eligibleReads += 1;
      // A loop stops here, so it fails on the count below and not on a timeout.
      return eligibleReads > 20 ? new Promise<Response>(() => {}) : Response.json(behind);
    }
    return new Response("", { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

it("an eligible answer behind the known token does not make an open picker read without end", async () => {
  const loadSelections = vi.fn(async () => []);
  render(<PutInMealPicker recipe={recipe} loadSelections={loadSelections} />);
  await act(async () => { await new Promise((done) => setTimeout(done, 1_500)); });
  expect(eligibleReads).toBeGreaterThan(0);
  // Two per pass (one retry of a stale answer); one pass at the opening, one for the first sighting.
  expect(eligibleReads).toBeLessThanOrEqual(4);
  const settled = eligibleReads;
  await act(async () => { await new Promise((done) => setTimeout(done, 300)); });
  expect(eligibleReads).toBe(settled);
});
