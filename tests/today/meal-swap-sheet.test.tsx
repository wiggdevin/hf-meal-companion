// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";
import type { Food } from "@/lib/foods";
import type { ResolvedSlot } from "@/lib/types";
import type { SwapAlternative } from "@/lib/today/swap-alternatives";
import { alertEl, btn, btns, click, deferred, dlg, fbtn, fbtns, fclick, ftxt, list, makeFood, OTHER_ACCOUNT, qbtn, qtxt } from "./_fixtures";

const listRecipes = vi.hoisted(() => vi.fn(async () => []));
const allRows = vi.hoisted(() => vi.fn(async () => []));
const loadEligible = vi.hoisted(() => vi.fn(async () => new Set(["chicken", "turkey", "salmon", "tofu", "beans", "eggs", "rice", "oil"])));
const ranked = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], results: [] as unknown[] }));
vi.mock("@/lib/recipes-client", () => ({ listRecipes }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: loadEligible }));
vi.mock("@/lib/sync/idb", async (o) => ({ ...(await o<typeof import("@/lib/sync/idb")>()), allRows }));
vi.mock("@/lib/today/swap-alternatives", async (o) => {
  const actual = await o<typeof import("@/lib/today/swap-alternatives")>();
  return { ...actual, swapAlternatives: (i: Parameters<typeof actual.swapAlternatives>[0]) => {
    ranked.calls.push(i); const r = actual.swapAlternatives(i); ranked.results.push(r); return r;
  } };
});

import MealSwapSheet from "@/components/MealSwapSheet";

const target = { kcal: 685, protein: 45, carbs: 70, fat: 20 };
const foods = Object.fromEntries([
  ...["chicken", "turkey", "salmon", "tofu", "beans", "eggs"].map((id) => [id, makeFood(id, "protein", { protein: 10, carbs: 0, fat: 1 })]),
  ["rice", makeFood("rice", "carb", { protein: 0, carbs: 10, fat: 0 })],
  ["oil", makeFood("oil", "fat", { protein: 0, carbs: 0, fat: 5 })],
]) as Record<string, Food>;
const slot: ResolvedSlot = {
  slot: "meal-2", label: "Meal 2", time: "12:30", eaten: false, components: [], macros: target,
  meal: { id: "compose:today", name: "Today meal", slot: "meal-2", components: [], macros: target, prepMinutes: 10, tags: [] },
};
const open = (currentOverride = false, extra: { slot?: ResolvedSlot; foods?: Record<string, Food>; date?: string } = {}) => {
  const callbacks = { onSelect: vi.fn(async (_o: SwapAlternative) => {}), onReset: vi.fn(async () => {}), onEdit: vi.fn(), onClose: vi.fn() };
  const { container } = render(<MealSwapSheet slot={extra.slot ?? slot} date={extra.date} target={target}
    foods={extra.foods ?? foods} currentOverride={currentOverride} {...callbacks} />);
  return { ...callbacks, container };
};
const choose = async (i = 0) => { fireEvent.click((await fbtns(/calories/))[i]); await fclick("Swap to this"); };

beforeEach(async () => {
  await resetTestAccount();
  listRecipes.mockClear(); allRows.mockClear(); loadEligible.mockClear();
  ranked.calls = []; ranked.results = [];
});
afterEach(cleanup);

describe("MealSwapSheet alternatives", () => {
  it("renders 5+ cards in an x-only carousel, expands in place, and locks actions after saving", async () => {
    const gate = deferred();
    const cb = open(true); cb.onSelect.mockImplementationOnce(() => gate.promise);
    expect(dlg("Swap Meal 2")).toBeTruthy(); expect(qtxt(/About 685 kcal/)).toBeNull();
    await waitFor(() => expect(allRows).toHaveBeenCalledTimes(1));
    const choices = btns(/calories/); expect(choices.length).toBeGreaterThanOrEqual(5);
    const card = choices[0].closest("[data-recipe-card]")!;
    expect(card.textContent).toMatch(/kcal.*Your foods|Your foods.*kcal/);
    expect(card.querySelector("[data-suggestion-photo]")).toBeTruthy();
    const carousel = list("Meals to swap in");
    expect(carousel.className).toMatch(/\boverflow-x-auto\b/); expect(carousel.className).toMatch(/\boverscroll-x-contain\b/);
    expect(carousel.className).not.toMatch(/overflow-y-auto|overscroll-contain\b/);
    expect(qbtn("Swap to this")).toBeNull(); fireEvent.click(choices[0]);
    const opened = carousel.querySelector("[data-open]") as HTMLElement;
    expect(await fbtn("Swap to this", opened)).toBeTruthy();
    expect(within(opened).getByRole("list", { name: /foods$/ }).textContent).toContain("kcal");
    expect(cb.onSelect).not.toHaveBeenCalled();
    click("Swap to this", opened);
    await waitFor(() => expect(btn("Swap to this").getAttribute("aria-busy")).toBe("true"));
    await waitFor(() => expect(cb.onSelect).toHaveBeenCalledTimes(1));
    expect(cb.onSelect.mock.calls[0][0]).toMatchObject({ source: "Your foods", components: expect.any(Array), macros: { kcal: expect.any(Number) } });
    await act(async () => { gate.resolve(); });
    expect(await screen.findByText("Swapped", { selector: '[role="status"]' })).toBeTruthy();
    expect(cb.onClose).not.toHaveBeenCalled();
    click("Swap to this"); click("Back to the suggested meal"); click("Edit this meal");
    await new Promise((r) => setTimeout(r, 50));
    expect([cb.onSelect.mock.calls.length, cb.onReset.mock.calls.length, cb.onEdit.mock.calls.length, loadEligible.mock.calls.length]).toEqual([1, 0, 0, 2]);
    await waitFor(() => expect(cb.onClose).toHaveBeenCalledTimes(1), { timeout: 3000 });
  });

  it("handles back to suggested meal, edit this meal, closes mid-save, stale account, and gates on eligibility", async () => {
    const g1 = deferred(); const c1 = open(); c1.onSelect.mockImplementationOnce(() => g1.promise);
    await choose(); fireEvent.click(btns("Close").at(-1)!); expect(c1.onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(c1.onSelect).toHaveBeenCalledTimes(1));
    await act(async () => { g1.resolve(); }); await new Promise((r) => setTimeout(r, 1800));
    expect(c1.onClose).toHaveBeenCalledTimes(1);
    cleanup();
    const ov = open(true); click("Back to the suggested meal");
    await waitFor(() => expect(ov.onReset).toHaveBeenCalledTimes(1)); expect(ov.onClose).toHaveBeenCalledTimes(1);
    cleanup();
    const plain = open(); expect(qbtn("Back to the suggested meal")).toBeNull(); click("Edit this meal"); expect(plain.onEdit).toHaveBeenCalledTimes(1);
    cleanup();
    const stale = open(); await fbtns(/calories/); bindAccount(OTHER_ACCOUNT); await choose();
    await waitFor(() => expect(stale.onClose).toHaveBeenCalledTimes(1)); expect(stale.onSelect).not.toHaveBeenCalled();
    cleanup(); await resetTestAccount();
    const g2 = deferred<Set<string>>(); loadEligible.mockImplementationOnce(() => g2.promise);
    open(); expect(qbtn(/calories/)).toBeNull(); g2.resolve(new Set(["chicken", "rice", "oil"]));
    await waitFor(() => expect(btns(/calories/)).toHaveLength(1)); expect(qtxt("turkey")).toBeNull();
    cleanup();
    loadEligible.mockRejectedValueOnce(new Error("Couldn’t check your food rules. Try again."));
    open(); await ftxt("Couldn’t check your food rules. Try again.");
    expect(qbtn(/calories/)).toBeNull(); expect(qtxt(/No close matches/)).toBeNull(); expect(btn("Edit this meal")).toBeTruthy();
    click("Try again"); await waitFor(() => expect(qtxt("Couldn’t check your food rules. Try again.")).toBeNull());
    cleanup();
    loadEligible.mockResolvedValueOnce(new Set(Object.keys(foods))).mockResolvedValueOnce(new Set());
    const c2 = open(); await choose(); await alertEl(); expect(c2.onSelect).not.toHaveBeenCalled();
  });

  it("passes slot clock, viewed date, and eligible set into every ranking", async () => {
    loadEligible.mockResolvedValueOnce(new Set(["eggs", "oats"]));
    const { container } = open(false, {
      slot: { ...slot, slot: "meal-1", label: "Meal 1", time: "07:30" }, date: "2026-10-07",
      foods: { eggs: makeFood("eggs", "protein", { protein: 13, carbs: 1, fat: 5 }),
        oats: makeFood("oats", "carb", { protein: 2, carbs: 60, fat: 5 }),
        salmon: makeFood("salmon", "protein", { protein: 13, carbs: 1, fat: 5 }) },
    });
    await waitFor(() => expect(ranked.calls.length).toBe(2));
    const allowed = await loadEligible.mock.results[0].value;
    for (const c of ranked.calls) {
      expect(c).toMatchObject({ slot: "meal-1", clock: "07:30", date: "2026-10-07", eligible: allowed });
      expect(Object.keys(c.foods as Record<string, Food>)).not.toContain("salmon");
    }
    for (const r of ranked.results as { foodIds: string[] }[][]) for (const row of r) expect(row.foodIds).not.toContain("salmon");
    expect(container.textContent?.toLowerCase()).not.toContain("salmon");
  });
});
