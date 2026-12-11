// @vitest-environment jsdom
/** Phase 20 1b R2 (spec D7): cook from what you have. Negatives first. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CookFromHave from "@/components/shopping/CookFromHave";
import { RECIPE_AVOID_CHANGED } from "@/lib/recipes/recipe-freshness";
import { haveCopy, haveKeys, rankByHave } from "@/lib/shopping/cook-from-have";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { ingredient, recipe } from "../recipes/fixture";
import { identity } from "./fixture";

const TODAY = "2026-12-11";
afterEach(cleanup);
const candidate = (id: string, names: string[], over: Partial<RecipeCandidate> = {}): RecipeCandidate => ({
  ...recipe({ recipeId: id, name: `Recipe ${id}`,
    ingredients: names.map((name, i) => ingredient({ seq: i + 1, name, foodRefId: null })) }),
  eligibility: { status: "eligible", reasons: [] }, ruleMark: null, ...over,
});
const line = (name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: name, periodId: "p", origin: "manual", name, identity: null, category: "core",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
  revision: 1, ...over,
});
const pantry = (name: string, over: Partial<PantryItem> = {}): PantryItem => ({
  id: name, userId: "u", name, identity: identity(name), confirmedGrams: 200,
  confirmedAt: "2026-12-05T12:00:00Z", revision: 1, source: "manual", ...over,
});
const keys = (lines: ShoppingLine[], items: PantryItem[]) =>
  haveKeys({ lines, pantry: items, today: TODAY, zone: "UTC" });
const only = (lines: ShoppingLine[], items: PantryItem[]) =>
  rankByHave([candidate("a", ["beans"])], keys(lines, items))[0];

describe("haveKeys negatives (D7)", () => {
  it("a pantry row with no amount, or 0 g, is not had", () => {
    expect(only([], [pantry("beans", { confirmedGrams: null })]).had).toBe(0);
    expect(only([], [pantry("beans", { confirmedGrams: 0 })]).had).toBe(0);
  });
  it("a manual line that is checked off is not had", () => {
    expect(only([line("beans", { checked: true })], []).had).toBe(0);
  });
  it("an expired confirmation (15 days) is not had; 14 days still is", () => {
    expect(only([], [pantry("beans", { confirmedAt: "2026-11-26T12:00:00Z" })]).had).toBe(0);
    expect(only([], [pantry("beans", { confirmedAt: "2026-11-27T12:00:00Z" })]).had).toBe(1);
  });
  it("no copy says enough", () => {
    for (const row of [{ had: 0, required: 2, missing: ["a", "b"] }, { had: 2, required: 2, missing: [] }])
      expect(haveCopy(row)).not.toMatch(/enough/i);
  });
});

describe("rankByHave (D7)", () => {
  it("ranks a recipe with every ingredient had first, then share, then fewer missing", () => {
    const have = keys([line("Rice"), line("  BEANS ")], [pantry("salt")]);
    const ranked = rankByHave([
      candidate("half", ["beans", "kale"]),
      candidate("none", ["tofu", "kale", "leek"]),
      candidate("all", ["rice", "beans", "salt"]),
      candidate("half2", ["rice", "kale", "beans", "leek"]),
    ], have);
    expect(ranked.map((r) => r.recipe.recipeId)).toEqual(["all", "half", "half2", "none"]);
    expect(haveCopy(ranked[0])).toBe("3 of 3 in pantry or on list");
    expect(haveCopy(ranked[1])).toBe("1 of 2 in pantry or on list · Missing 1");
  });
  it("matches by food ref as well as by name", () => {
    const have = keys([], [pantry("black beans", { identity: { ...identity("x"), foodRefId: "ref-beans" } })]);
    const r = candidate("a", []);
    r.ingredients = [ingredient({ seq: 1, name: "beans", foodRefId: "ref-beans" })];
    expect(rankByHave([r], have)[0].had).toBe(1);
  });
  it("lists only eligible recipes with no rule mark, and ignores optional ingredients", () => {
    const blocked = candidate("b", ["beans"], { eligibility: { status: "blocked", reasons: [] } });
    const marked = candidate("m", ["beans"], { ruleMark: { verdict: "unknown", reason: "x" } as never });
    const opt = candidate("o", ["beans"]);
    opt.ingredients.push(ingredient({ seq: 9, name: "parsley", required: false, foodRefId: null }));
    const ranked = rankByHave([blocked, marked, opt], keys([line("beans")], []));
    expect(ranked.map((r) => [r.recipe.recipeId, r.required])).toEqual([["o", 1]]);
  });
});

describe("CookFromHave on Plan", () => {
  it("reads once when active, shows counts and adds the missing names", async () => {
    const search = vi.fn(async () => ({ recipes: [candidate("a", ["beans", "kale", "leek"])], count: 1, limitations: [] }));
    const onAddMissing = vi.fn(async () => {});
    const { rerender } = render(<CookFromHave lines={[line("beans")]} pantry={[]} today={TODAY}
      active={false} onAddMissing={onAddMissing} search={search} />);
    expect(search).not.toHaveBeenCalled();
    rerender(<CookFromHave lines={[line("beans")]} pantry={[]} today={TODAY}
      active onAddMissing={onAddMissing} search={search} />);
    expect(await screen.findByText("1 of 3 in pantry or on list · Missing 2")).toBeTruthy();
    expect(search).toHaveBeenCalledWith({ query: "", limit: 64 }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Add missing for Recipe a to list" }));
    await waitFor(() => expect(onAddMissing).toHaveBeenCalledWith(["kale", "leek"]));
    expect(document.body.textContent).not.toMatch(/enough/i);
  });
  it("shows the error and a retry when the read fails", async () => {
    const search = vi.fn().mockRejectedValueOnce(new Error("Recipe search is unavailable right now."))
      .mockResolvedValueOnce({ recipes: [], count: 0, limitations: [] });
    render(<CookFromHave lines={[]} pantry={[]} today={TODAY} active onAddMissing={vi.fn()} search={search} />);
    expect(await screen.findByText("Recipe search is unavailable right now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No recipes fit your rules yet.")).toBeTruthy();
  });
  it("a rule change hides the shown recipes and their Add missing until the re-read lands (Sol BLOCK)", async () => {
    const search = vi.fn()
      .mockResolvedValueOnce({ recipes: [candidate("a", ["beans", "kale"])], count: 1, limitations: [] })
      .mockResolvedValue({ recipes: [], count: 0, limitations: [] });
    render(<CookFromHave lines={[line("beans")]} pantry={[]} today={TODAY} active onAddMissing={vi.fn()}
      search={search} />);
    expect(await screen.findByRole("button", { name: "Add missing for Recipe a to list" })).toBeTruthy();
    // Kale goes on Avoid (here from an open recipe; a sync pass that moved the rules reads the same).
    act(() => { window.dispatchEvent(new Event(RECIPE_AVOID_CHANGED)); });
    expect(screen.queryByRole("button", { name: "Add missing for Recipe a to list" })).toBeNull();
    expect(screen.queryByText("Recipe a")).toBeNull();
    expect(screen.getByText("Checking against your updated food rules…")).toBeTruthy();
    expect(await screen.findByText("No recipes fit your rules yet.", undefined, { timeout: 2000 })).toBeTruthy();
    expect(search).toHaveBeenCalledTimes(2);
  });
});
