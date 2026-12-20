// @vitest-environment jsdom
/** W1 (JA-014): stale eligible answers or constraint revisions must not make an open picker loop. */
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
const recipe = { recipeId: "r", revisionId: "rev", name: "Satay", ingredients: [],
  nutritionPerServing: {} } as unknown as RecipeCandidate;
let eligibleReads = 0, answer: unknown, token: Record<string, unknown>;
beforeEach(async () => {
  markAccountReady(await resetTestAccount(ACCOUNT)); resetEligibleCache(); resetFoodRulesMemoryForTests(); eligibleReads = 0;
  token = { rulesVersion: 8, evidenceVersion: 3, world: "open", ruleBoundaryAt: null };
  answer = openSnapshot({ accountId: ACCOUNT, rulesVersion: 7, evidenceVersion: 3 });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/foods/rules-version") return Response.json(token);
    if (url === "/api/foods/eligible?v=3") {
      eligibleReads += 1; return eligibleReads > 20 ? new Promise<Response>(() => {}) : Response.json(answer);
    }
    return new Response("", { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });
async function opensAndSettles() {
  render(<PutInMealPicker recipe={recipe} loadSelections={vi.fn(async () => [])} />);
  await act(async () => { await new Promise((done) => setTimeout(done, 1_500)); });
  expect(eligibleReads).toBeGreaterThan(0); expect(eligibleReads).toBeLessThanOrEqual(4);
  const settled = eligibleReads; await act(async () => { await new Promise((done) => setTimeout(done, 300)); });
  expect(eligibleReads).toBe(settled);
}
it("an eligible answer behind the known token does not make an open picker read without end", opensAndSettles);
it.each([
  ["open", () => { const b = openSnapshot({ accountId: ACCOUNT, rulesVersion: 8, evidenceVersion: 3 });
    return { ...b, eligible: { ...b.eligible, rulesRevision: 7 } }; }],
  ["closed", () => ({ schemaVersion: SNAPSHOT_SCHEMA_VERSION, rankingVersion: RANKING_VERSION, accountId: ACCOUNT,
    computedAt: new Date().toISOString(), inputsHash: "h", foods: {}, eligible: { eligibleRefIds: [],
      eligibleFoodIds: [], eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 7, preferenceFlags: [] } })],
])("an answer behind the known constraint revision does not loop (%s food world)", async (world, body) => {
  token.world = world; answer = body(); noteRulesRevision(8, ACCOUNT); await opensAndSettles();
  expect(screen.queryByText(/Checking/)).toBeNull();
  for (const b of screen.getAllByRole("button")) expect(b).toHaveProperty("disabled", false);
});
