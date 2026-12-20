import { describe, expect, it, vi } from "vitest";
import { hydrateResolvedTool } from "@/lib/coach/blocks";
import type { ComposedMeal } from "@/lib/coach/compose";
import { REQUIRES_PREPARATION_MESSAGE } from "@/lib/coach/suggest-messages";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { defaultPorts } from "@/lib/server/coach-ports";
import { fastSuggestionReply } from "@/lib/server/coach-turn/fast-path-copy";

vi.mock("@/lib/server/recipe-access", () => ({ recipeAccessEnabled: () => false }));

const macros = { kcal: 160, protein: 2, carbs: 8, fat: 15 };
const meal: ComposedMeal = {
  wish: "no-cook", slot: null, flagged: [], fitsTarget: true, totals: macros, target: macros,
  items: [{ name: "Avocado", foodRefId: "avocado", catalogFoodRevisionId: 1, grams: 100,
    kcalPer100g: 160, proteinPer100g: 2, carbsPer100g: 8, fatPer100g: 15, macros, verdict: "allowed" }],
};
const makePorts = () => {
  const ports = defaultPorts({} as never, {} as never, () => "id", { date: "2026-11-15", tz: "UTC" });
  return { ports, recipe: ports.suggest };
};

describe("gated no-cook recipe discovery offers only checked meal ideas", () => {
  it("forwards no-cook wishes, keeps evidence failure, and rejects exclusions or non-no-cook wishes", async () => {
    const p0 = makePorts();
    const admitted = vi.fn().mockResolvedValue([meal]);
    p0.ports.suggest = admitted;
    expect(await p0.recipe("owner", { kind: "recipe", wish: "recipes without cooking", count: 3 })).toEqual([meal]);
    expect(admitted).toHaveBeenCalledWith("owner", expect.objectContaining({
      kind: "meal", wish: "recipes without cooking", count: 3,
    }));
    const p1 = makePorts();
    p1.ports.suggest = vi.fn().mockResolvedValue(Object.assign([], { message: REQUIRES_PREPARATION_MESSAGE }));
    expect(await p1.recipe("owner", { kind: "recipe", wish: "no cooking" })).toMatchObject({
      candidates: [], noResultReasons: [expect.stringContaining(REQUIRES_PREPARATION_MESSAGE)],
    });
    const p2 = makePorts();
    p2.ports.suggest = vi.fn();
    for (const wish of ["no-cook without soy", "find chicken recipes"]) {
      expect(await p2.recipe("owner", { kind: "recipe", wish })).toMatchObject({ candidates: [] });
    }
    expect(p2.ports.suggest).not.toHaveBeenCalled();
  });
  it("renders the admitted result as food ideas and calls the fallback meal ideas", () => {
    const hydrated = hydrateResolvedTool("suggest_options", { kind: "recipe" }, [meal], {
      admin: {} as never, userId: "owner", date: "2026-11-15", tz: "UTC", context: null,
      profile: EMPTY_PROFILE, newId: () => "id",
    });
    expect(hydrated.block).toMatchObject({ kind: "food_ideas", ideas: [meal] });
    expect(hydrated.data).toMatchObject({ notice: expect.stringContaining("meal ideas") });
    const reply = fastSuggestionReply("recipe", false, [meal]);
    expect(reply).toContain("meal ideas");
    expect(reply).not.toContain("complete recipes to review");
  });
});
