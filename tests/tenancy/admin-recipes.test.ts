import "./local-only";
import { describe, expect, it } from "vitest";
import { previewRecipe } from "@/lib/server/recipe-plan";
import { seedPilotCatalog } from "@/lib/server/recipe-catalog-seed";
import { HAS_BRANCH, HAS_DB, accountSnapshot, adminClient, must, pair, seedTarget } from "./_admin-canary-helpers";
describe.skipIf(!HAS_BRANCH || !HAS_DB)("recipe plan admin canary", () => {
  let recipeId = "";
  const c = pair({ purge: true, clients: true, setup: async ({ a, b }) => {
    await seedPilotCatalog(adminClient());
    const recipe = await must(adminClient().from("recipe_catalog").select("id").eq("slug", "lentil-carrot-tomato-stew").single());
    if (!recipe.data) throw new Error("recipe missing"); recipeId = recipe.data.id;
    for (const [id, kcal] of [[a.id, 2000], [b.id, 3131]] as const) await seedTarget(id, "2099-04-01", kcal, { rev: 1 });
  } });
  it("issues A's preview from A's target and leaves B's canary rows unchanged", async () => {
    const input = { date: "2099-04-01", slotId: "meal-1" as const, servingFraction: 1 };
    const bPreview = await previewRecipe(c.asB, c.b.id, recipeId, input);
    expect(bPreview.authority.targetRevisionId).toBeTruthy();
    const bBefore = accountSnapshot(c.b.id), aPreview = await previewRecipe(c.asA, c.a.id, recipeId, input);
    expect(aPreview.authority.targetRevisionId).not.toBe(bPreview.authority.targetRevisionId);
    expect(aPreview.mealTarget?.kcal).not.toBe(bPreview.mealTarget?.kcal);
    expect(accountSnapshot(c.b.id)).toEqual(bBefore);
    const aRow = await adminClient().from("recipe_plan_previews").select("user_id").eq("id", aPreview.previewId).single();
    expect(aRow.data?.user_id).toBe(c.a.id);
  });
});
