// @vitest-environment jsdom
/** Placing a swap recipe (JA-014): what moves while the portion is sized stops the write, with a message. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { noteRulesToken, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import type { AdmittedSwapRecipe } from "@/lib/meals/swap-catalog-client";

const plan = vi.hoisted(() => ({ preview: vi.fn(), accept: vi.fn() }));
vi.mock("@/lib/recipe-plan-client", () => ({ previewRecipePlan: plan.preview, acceptRecipePlan: plan.accept }));
import { commitSwapRecipe } from "@/lib/meals/swap-catalog-client";
import { phoneRulesKey } from "@/lib/recipes/recipe-freshness";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const CHANGED = "Your food rules changed. Reopen swaps to see safe choices.";
const sized = { previewId: "p", recipe: { revisionId: "v1" }, approximateFitAvailable: true, exactFitAvailable: true, ruleMark: null, ruleFlags: [] };
const avoid = () => localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [ACCOUNT]: {
  "membership:noodles": { status: "avoid", note: null, rev: 1 } } }));
const commit = () => commitSwapRecipe({ account: bindAccount(ACCOUNT), slot: "meal-2", stale: false,
  admitted: { servingFraction: 1, recipe: { recipeId: "r1", revisionId: "v1", ruleMarkRulesKey: phoneRulesKey(),
    ingredients: [{ seq: 1, name: "Noodles", foodRefId: "n" }] } } as unknown as AdmittedSwapRecipe });

beforeEach(() => { resetFoodRulesMemoryForTests(); bindAccount(ACCOUNT); plan.accept.mockReset().mockResolvedValue({}); });
afterEach(() => { unbindAccount(); localStorage.clear(); });

it("places a recipe nothing moved under", async () => {
  plan.preview.mockResolvedValue(sized);
  await commit();
  expect(plan.accept).toHaveBeenCalledOnce();
});

it.each<[string, () => unknown]>([
  ["a newer rules token", () => { noteRulesToken({ rulesVersion: 8, evidenceVersion: 3 }, ACCOUNT); return sized; }],
  ["an Avoid on this phone", () => { avoid(); return sized; }],
  ["a preview that names no diet flags", () => ({ ...sized, ruleFlags: undefined })],
  ["a preview whose diet flag is not a word", () => ({ ...sized, ruleFlags: [null] })],
  ["a preview judged under a diet flag this app does not know", () => ({ ...sized, ruleFlags: ["unknown_future_diet"] })],
  ["a preview judged under other diet flags", () => ({ ...sized, ruleFlags: ["vegan"] })],
  ["a preview the server no longer judged clear", () => ({ ...sized, ruleMark: { verdict: "blocked", reason: "x" } })],
])("places nothing after %s", async (_, preview) => {
  plan.preview.mockImplementation(async () => preview());
  await expect(commit()).rejects.toThrow(CHANGED);
  expect(plan.accept).not.toHaveBeenCalled();
});
