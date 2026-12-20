// @vitest-environment jsdom
// JA-014: anything moving while sizing a swap recipe stops the write with a message.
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
const sized = { previewId: "p", recipe: { revisionId: "v1" }, approximateFitAvailable: true, exactFitAvailable: true,
  ruleMark: null, ruleFlags: [] };
const commit = () => commitSwapRecipe({ account: bindAccount(ACCOUNT), slot: "meal-2", stale: false,
  admitted: { servingFraction: 1, recipe: { recipeId: "r1", revisionId: "v1", ruleMarkRulesKey: phoneRulesKey(),
    ingredients: [{ seq: 1, name: "Noodles", foodRefId: "n" }] } } as unknown as AdmittedSwapRecipe });
beforeEach(() => { resetFoodRulesMemoryForTests(); bindAccount(ACCOUNT); plan.accept.mockReset().mockResolvedValue({}); });
afterEach(() => { unbindAccount(); localStorage.clear(); });
it("places a clean swap recipe and blocks writes after any rule/token/avoid/preview drift", async () => {
  plan.preview.mockResolvedValue(sized); await commit(); expect(plan.accept).toHaveBeenCalledOnce(); plan.accept.mockClear();
  for (const make of [() => { noteRulesToken({ rulesVersion: 8, evidenceVersion: 3 }, ACCOUNT); return sized; },
    () => { localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [ACCOUNT]:
      { "membership:noodles": { status: "avoid", note: null, rev: 1 } } })); return sized; },
    () => ({ ...sized, ruleFlags: undefined }), () => ({ ...sized, ruleFlags: [null] }),
    () => ({ ...sized, ruleFlags: ["unknown_future_diet"] }), () => ({ ...sized, ruleFlags: ["vegan"] }),
    () => ({ ...sized, ruleMark: { verdict: "blocked", reason: "x" } })]) {
    plan.preview.mockImplementation(async () => make());
    await expect(commit()).rejects.toThrow(CHANGED); expect(plan.accept).not.toHaveBeenCalled();
  }
});
