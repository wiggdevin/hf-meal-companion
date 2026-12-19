// @vitest-environment jsdom
/** Phone previewShopping tests: excludeRecipeIds (UI makeover W7) and flushing queued day edits (JA-013). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import { resetTestAccount } from "@/tests/helpers/account";
import { shoppingPreviewBody } from "@/lib/shopping/preview-contract";
import { planShoppingPeriod, type PlannerInput } from "@/lib/shopping/planner";
import { ingredient } from "../recipes/fixture";
import { eligible, known, planWith } from "./_s2_plan";
const mocked = vi.hoisted(() => ({ allOps: vi.fn(), syncOnce: vi.fn() }));
vi.mock("@/lib/sync/idb", async (original) => ({
  ...(await original<typeof import("@/lib/sync/idb")>()), allOps: mocked.allOps,
}));
vi.mock("@/lib/sync/client", async (original) => ({
  ...(await original<typeof import("@/lib/sync/client")>()), syncOnce: mocked.syncOnce,
}));
import { previewShopping } from "@/lib/shopping-client";
const draft = { startDate: "2026-10-01", endDate: "2026-10-07", timezone: "America/Denver",
  people: 1, mealCoverage: ["dinner"], mode: "balanced", effort: "standard",
  maxActiveMinutes: null, variety: "balanced", budgetAmount: null, currency: null, locale: null, lockMode: "none" };
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const stew = eligible({ recipeId: "stew", revisionId: "stew-v1", name: "Bean stew",
  nutritionPerServing: { kcal: known(500), protein: known(39) } });
const chili = eligible({ recipeId: "chili", revisionId: "chili-v1", name: "Lentil chili",
  ingredients: [ingredient({ seq: 1, name: "lentils" }), ingredient({ seq: 2, name: "salt" })],
  nutritionPerServing: { kcal: known(500), protein: known(20) } });
const slots = ["2026-10-01", "2026-10-02", "2026-10-03"].map((localDate) =>
  ({ localDate, slotId: "meal-3", targetKcal: 500, targetProtein: 40 }));
const runPlan = (over: Partial<PlannerInput> = {}) => planWith({ slots, candidates: [stew, chili], ...over });
const chosen = (r: ReturnType<typeof planShoppingPeriod>) => r.choices.map((c) => c.recipe.recipeId);
const send = vi.fn();
const sentBody = (i: number) => JSON.parse(String((send.mock.calls[i][1] as RequestInit).body)) as Record<string, unknown>;
const queuedDraft = { ...defaultShoppingDraft("2026-12-13", "UTC"), startDate: "2026-12-13", endDate: "2026-12-16" };
const op = (entity_id: string, entity = "plan_days") => ({ entity, entity_id });
beforeEach(async () => {
  await resetTestAccount();
  mocked.allOps.mockReset().mockResolvedValue([]);
  mocked.syncOnce.mockReset().mockResolvedValue({});
  send.mockReset().mockImplementation(async () => new Response(JSON.stringify({ previewId: "p", lines: [] }), { status: 200 }));
  vi.stubGlobal("fetch", send);
});
afterEach(() => { vi.unstubAllGlobals(); });
describe("excludeRecipeIds (W7) and queued days (JA-013)", () => {
  it("validates excludeRecipeIds, filters planner choices, and strips draft title on send", async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => uuid(i + 1));
    expect(shoppingPreviewBody.safeParse({ draft, basket: [] }).success).toBe(true);
    expect(shoppingPreviewBody.safeParse({ draft, basket: [], excludeRecipeIds: [] }).success).toBe(true);
    expect(shoppingPreviewBody.safeParse({ draft, basket: [], excludeRecipeIds: fifty }).data?.excludeRecipeIds).toEqual(fifty);
    for (const bad of [Array.from({ length: 51 }, (_, i) => uuid(i + 1)), ["stew"], [""], [42], uuid(1), null]) {
      expect(shoppingPreviewBody.safeParse({ draft, basket: [], excludeRecipeIds: bad }).success).toBe(false);
    }
    expect(shoppingPreviewBody.safeParse({ draft: { ...draft, title: "Weekly" }, basket: [] }).success).toBe(false);
    const plain = runPlan();
    const without = runPlan({ excludeRecipeIds: ["stew"] });
    const none = runPlan({ excludeRecipeIds: ["stew", "chili"] });
    expect([chosen(plain).includes("stew"), chosen(without).length > 0, chosen(without).every((id) => id === "chili"),
      without.shopping.lines.some((l) => l.name === "beans"), none.choices.length, none.unfilledSlots.length,
      chosen(runPlan({ candidates: [chili], excludeRecipeIds: ["stew"] })).every((id) => id === "chili")])
      .toEqual([true, true, true, false, 0, slots.length, true]);
    for (const excludeRecipeIds of [undefined, [], ["not-a-candidate"]]) expect(runPlan({ excludeRecipeIds })).toEqual(plain);
    const base = defaultShoppingDraft("2026-10-01", "UTC");
    const ids = [uuid(1), uuid(2)];
    await previewShopping({ draft: base, basket: [], excludeRecipeIds: ids }, null);
    await previewShopping({ draft: base, basket: [], excludeRecipeIds: [] }, null);
    await previewShopping({ draft: base, basket: [] }, null);
    await previewShopping({ draft: { ...base, title: "Weekly shop" }, basket: [], excludeRecipeIds: [uuid(3)] }, null);
    expect([sentBody(0).excludeRecipeIds, "excludeRecipeIds" in sentBody(1), "excludeRecipeIds" in sentBody(2),
      "title" in (sentBody(3).draft as object), sentBody(3).draft, shoppingPreviewBody.safeParse(sentBody(3)).success])
      .toEqual([ids, false, false, false, base, true]);
  });
  it.each(["2026-12-13", "2026-12-15", "2026-12-16"])("syncs queued edit on %s before preview", async (date) => {
    mocked.allOps.mockResolvedValue([op(date)]);
    mocked.syncOnce.mockImplementation(async () => { expect(send).not.toHaveBeenCalled(); mocked.allOps.mockResolvedValue([]); });
    await previewShopping({ draft: queuedDraft, basket: [] }, null);
    expect([mocked.syncOnce.mock.calls.length, send.mock.calls.length]).toEqual([1, 1]);
  });
  it("skips sync for out-of-range/other ops and aborts if an in-range edit cannot sync", async () => {
    mocked.allOps.mockResolvedValue([op("2026-12-12"), op("2026-12-17"), op("2026-12-14", "water_log")]);
    await previewShopping({ draft: queuedDraft, basket: [] }, null);
    expect([mocked.syncOnce.mock.calls.length, send.mock.calls.length]).toEqual([0, 1]);
    send.mockClear();
    mocked.allOps.mockResolvedValue([op("2026-12-14")]);
    mocked.syncOnce.mockRejectedValue(new Error("Failed to fetch"));
    await expect(previewShopping({ draft: queuedDraft, basket: [] }, null)).rejects.toThrow(/last change to these days hasn’t saved yet/i);
    expect(send).not.toHaveBeenCalled();
  });
});
