import { beforeEach, describe, expect, it, vi } from "vitest";

const saveRecipe = vi.hoisted(() => vi.fn(async (_input: unknown) => ({ recipeId: "recipe-1", rev: 1 })));
vi.mock("@/lib/recipes-client", () => ({ saveRecipe }));
vi.mock("@/lib/sync/idb", async (orig) => ({ ...(await orig<typeof import("@/lib/sync/idb")>()), getRow: async () => undefined }));
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }),
}));

import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { applySaveRecipe } from "@/lib/coach/apply-recipe";
import { filterRecipeActions } from "@/lib/coach/recipe-policy";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { resetTestAccount } from "@/tests/helpers/account";
import { TEST_PROFILE as DEFAULT_PROFILE } from "@/tests/helpers/constraint-profile";
import { facts, judgment, recipeItem, recipeRef as REF } from "../_w4c3_suggest_harness";

const action = (items: GroundedActionItem[], refusals?: string[]): Extract<CoachAction, { kind: "save_recipe" }> => ({
  kind: "save_recipe", actionId: "action-1", flagged: [], name: "Dinner", items, ...(refusals ? { refusals } : {}),
});

describe("save_recipe persistence gate", () => {
  beforeEach(async () => { saveRecipe.mockClear(); await resetTestAccount(); });
  it("persists only allowed ingredients and returns every refusal on the action result", async () => {
    const refusals = [
      "Skipped smoked tofu: contains soy (your no-soy preference).",
      "Cannot verify chicken stock for your low-FODMAP preference — marked Not verified.",
    ];
    const result = await applySaveRecipe(action([
      recipeItem("chicken breast", REF("c1")),
      recipeItem("smoked tofu", REF("t1"), "blocked"),
      recipeItem("chicken stock", REF("s1"), "unverified"),
    ], refusals));
    expect(saveRecipe).toHaveBeenCalledOnce();
    expect((saveRecipe.mock.calls[0]?.[0] as { items: { foodRefId: string }[] }).items.map((i) => i.foodRefId)).toEqual([REF("c1")]);
    expect(result).toMatchObject({ status: "applied", notices: refusals });
  });
  it.each([
    ["all refused", [recipeItem("smoked tofu", REF("t1"), "blocked")]],
    ["mixed without server refusals", [recipeItem("chicken breast", REF("c1")), recipeItem("smoked tofu", REF("t1"), "blocked")]],
  ])("fails closed without saving: %s", async (_l, items) => {
    expect(await applySaveRecipe(action(items))).toEqual({ status: "failed", reason: "Could not verify this recipe; try again." });
    expect(saveRecipe).not.toHaveBeenCalled();
  });
  it("refuses the whole recipe once server grounding marks any ingredient blocked or unverified", async () => {
    const [chicken, tofu, stock] = [recipeItem("chicken breast", REF("c1")), recipeItem("smoked tofu", REF("t1")),
      recipeItem("chicken stock", REF("s1"))];
    const evidence: SuggestionEvidence = {
      status: "ready", preferenceFlags: ["no_soy", "low_fodmap"],
      byIdentity: {
        [`ref:${chicken.foodRefId}`]: facts({ noCook: true, facets: { human_food: judgment(1), contains_soy: judgment(0),
          onion_garlic: judgment(0), beans: judgment(0) } }),
        [`ref:${tofu.foodRefId}`]: facts({ noCook: true, facets: { human_food: judgment(1), contains_soy: judgment(1),
          onion_garlic: judgment(0), beans: judgment(0) } }),
        [`ref:${stock.foodRefId}`]: facts({ noCook: true, policyCategories: null, role: null,
          facets: { human_food: judgment(1), contains_soy: judgment(0) } }),
      },
    };
    const res = await filterRecipeActions("u1", [action([chicken, tofu, stock])], DEFAULT_PROFILE, { evidence });
    expect([tofu.verdict, stock.verdict, res.actions]).toEqual(["allowed", "allowed", []]);
    expect(res.refusals.length).toBeGreaterThan(0);
    expect(saveRecipe).not.toHaveBeenCalled();
  });
});
