// @vitest-environment jsdom
/** Phase 20 1b R2 (spec D7): cook from what you have, plus ShoppingPreview price line meter. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CookFromHave from "@/components/shopping/CookFromHave";
import ShoppingPreview from "@/components/ShoppingPreview";
import { RECIPE_AVOID_CHANGED } from "@/lib/recipes/recipe-freshness";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { haveCopy, haveKeys, rankByHave } from "@/lib/shopping/cook-from-have";
import { meterWords, priceList } from "@/lib/shopping/pricing";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { ingredient } from "../recipes/fixture";
import { eligible, pantryRow, shopLine } from "./_s2_plan";
import { identity, period } from "./fixture";

const TODAY = "2026-12-11";
afterEach(cleanup);
const cand = (id: string, names: string[], over: Partial<RecipeCandidate> = {}): RecipeCandidate => ({
  ...eligible({ recipeId: id, name: `Recipe ${id}`,
    ingredients: names.map((name, i) => ingredient({ seq: i + 1, name, foodRefId: null })) }), ruleMark: null, ...over });
const pantry = (name: string, over: Partial<PantryItem> = {}) =>
  pantryRow(name, { userId: "u", confirmedGrams: 200, confirmedAt: "2026-12-05T12:00:00Z", ...over });
const keys = (lines: ShoppingLine[], items: PantryItem[]) => haveKeys({ lines, pantry: items, today: TODAY, zone: "UTC" });
const only = (lines: ShoppingLine[], items: PantryItem[]) => rankByHave([cand("a", ["beans"])], keys(lines, items))[0];
const cook = (search: unknown, lines: ShoppingLine[] = [], onAddMissing = vi.fn(async () => {}), active = true) =>
  render(<CookFromHave lines={lines} pantry={[]} today={TODAY} active={active} onAddMissing={onAddMissing} search={search as never} />);

describe("cook from what you have (D7) and preview price line", () => {
  it("enforces negatives, ranking, foodRefId matching, and eligibility/optional rules", () => {
    expect([only([], [pantry("beans", { confirmedGrams: null })]).had, only([], [pantry("beans", { confirmedGrams: 0 })]).had,
      only([shopLine({ name: "beans", checked: true })], []).had,
      only([], [pantry("beans", { confirmedAt: "2026-11-26T12:00:00Z" })]).had,
      only([], [pantry("beans", { confirmedAt: "2026-11-27T12:00:00Z" })]).had]).toEqual([0, 0, 0, 0, 1]);
    for (const row of [{ had: 0, required: 2, missing: ["a", "b"] }, { had: 2, required: 2, missing: [] }]) {
      expect(haveCopy(row)).not.toMatch(/enough/i);
    }
    const ranked = rankByHave([cand("half", ["beans", "kale"]), cand("none", ["tofu", "kale", "leek"]),
      cand("all", ["rice", "beans", "salt"]), cand("half2", ["rice", "kale", "beans", "leek"])],
    keys([shopLine({ name: "Rice" }), shopLine({ name: "  BEANS " })], [pantry("salt")]));
    const byRef = cand("a", []);
    byRef.ingredients = [ingredient({ seq: 1, name: "beans", foodRefId: "ref-beans" })];
    const opt = cand("o", ["beans"]);
    opt.ingredients.push(ingredient({ seq: 9, name: "parsley", required: false, foodRefId: null }));
    expect([ranked.map((r) => r.recipe.recipeId), haveCopy(ranked[0]), haveCopy(ranked[1]),
      rankByHave([byRef], keys([], [pantry("black beans", { identity: { ...identity("x"), foodRefId: "ref-beans" } })]))[0].had,
      rankByHave([cand("b", ["beans"], { eligibility: { status: "blocked", reasons: [] } }),
        cand("m", ["beans"], { ruleMark: { verdict: "unknown", reason: "x" } as never }), opt],
      keys([shopLine({ name: "beans" })], [])).map((r) => [r.recipe.recipeId, r.required])])
      .toEqual([["all", "half", "half2", "none"], "3 of 3 in pantry or on list",
        "1 of 2 in pantry or on list · Missing 1", 1, [["o", 1]]]);
  });

  it("leaves tap water out and names a cooked food as it is bought", () => {
    const soup = cand("soup", ["Water", "cooked lentils", "kale"]);
    soup.ingredients[1].state = "cooked";
    const rank = (names: string[]) => rankByHave([soup], keys(names.map((name) => shopLine({ name })), []))[0];
    expect(rank([])).toMatchObject({ had: 0, required: 2, missing: ["lentils", "kale"] });
    expect(rank(["Lentils", "kale"])).toMatchObject({ had: 2, required: 2, missing: [] });
    expect(rank(["cooked lentils"])).toMatchObject({ had: 1, required: 2, missing: ["kale"] });
  });

  it("handles active-gated read, retry, rule re-read hiding, and ShoppingPreview price meter words", async () => {
    const search = vi.fn(async () => ({ recipes: [cand("a", ["beans", "kale", "leek"])], count: 1, limitations: [] }));
    const onAddMissing = vi.fn(async () => {});
    const { rerender } = cook(search, [shopLine({ name: "beans" })], onAddMissing, false);
    expect(search).not.toHaveBeenCalled();
    rerender(<CookFromHave lines={[shopLine({ name: "beans" })]} pantry={[]} today={TODAY} active
      onAddMissing={onAddMissing} search={search} />);
    expect(await screen.findByText("1 of 3 in pantry or on list · Missing 2")).toBeTruthy();
    expect(search).toHaveBeenCalledWith({ query: "", limit: 64 }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Add missing for Recipe a to list" }));
    await waitFor(() => expect(onAddMissing).toHaveBeenCalledWith(["kale", "leek"]));
    expect(document.body.textContent).not.toMatch(/enough/i);
    cleanup();
    const fail = vi.fn().mockRejectedValueOnce(new Error("Recipe search is unavailable right now."))
      .mockResolvedValueOnce({ recipes: [], count: 0, limitations: [] });
    cook(fail);
    expect(await screen.findByText("Recipe search is unavailable right now.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No recipes fit your rules yet.")).toBeTruthy();
    cleanup();
    const rule = vi.fn().mockResolvedValueOnce({ recipes: [cand("a", ["beans", "kale"])], count: 1, limitations: [] })
      .mockResolvedValue({ recipes: [], count: 0, limitations: [] });
    cook(rule, [shopLine({ name: "beans" })]);
    expect(await screen.findByRole("button", { name: "Add missing for Recipe a to list" })).toBeTruthy();
    act(() => { window.dispatchEvent(new Event(RECIPE_AVOID_CHANGED)); });
    expect([screen.queryByRole("button", { name: "Add missing for Recipe a to list" }), screen.queryByText("Recipe a")])
      .toEqual([null, null]);
    expect(screen.getByText("Checking against your updated food rules…")).toBeTruthy();
    expect(await screen.findByText("No recipes fit your rules yet.", undefined, { timeout: 2000 })).toBeTruthy();
    expect(rule).toHaveBeenCalledTimes(2);
    cleanup();
    const p = period({ id: "p1", userId: "u1", timezone: "UTC", mealCoverage: ["meal-1"],
      variety: "balanced", budgetAmount: 50, locale: null, planRevision: 1, revision: 1 });
    const base = { period: p, lines: [], issues: [], unmetPins: [], accept: vi.fn(),
      price: { estimatedCheckoutAmount: null, currency: "USD", pricedLines: 0, requiredLines: 2, budgetMet: null, unknownReasons: [] } };
    const summary = priceList({ period: p, lines: [], windows: [], quotes: [], asOf: "2026-10-01", readComplete: true });
    render(<ShoppingPreview current={[]} preview={{ ...base, priceSummary: summary }} onAccepted={vi.fn()} onCancel={vi.fn()} />);
    expect([screen.getByText(meterWords(summary)), screen.queryByText(/Prices aren't available yet/)]).toEqual([expect.anything(), null]);
    cleanup();
    render(<ShoppingPreview current={[]} preview={base} onAccepted={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText(/Prices aren't available yet \(0 of 2 items priced\), so there is no total\./)).toBeTruthy();
  });
});
