// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
const fx = vi.hoisted(() => ({
  foods: {} as Record<string, Food>,
  settings: { countryCode: "US", mealsPerDay: 3, dietPrefs: null } as Record<string, unknown>,
  pantry: [] as { name: string; confirmedGrams?: number | null }[], ranked: false, accept: vi.fn(), rename: vi.fn(), addLine: vi.fn(), preview: vi.fn(), create: vi.fn(),
}));
const account = { userId: "u1", epoch: 1 };
vi.mock("@/lib/device/account", () => ({
  AccountChanged: class AccountChanged extends Error {}, currentAccountOrNull: () => account,
  onAccountReady: () => () => {}, onAccountGone: () => () => {},
}));
vi.mock("@/lib/store", () => ({ loadStore: () => ({ foods: fx.foods, settings: fx.settings }) }));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: async () => [{ kind: "food", id: "r9", name: "Greek yogurt", sort: 1 }] }));
vi.mock("@/lib/foods/taste-client", () => ({ loadTaste: async () => ({ status: "ok", items: [{ name: "Bananas" }] }) }));
vi.mock("@/lib/recipes-client", () => ({ listRecipes: async () => [{ id: "rec1", name: "Dal",
  items: [{ food_ref_id: "ref-lentils" }, { food_ref_id: "ref-unknown" }, { food_revision_id: 7 }] }] }));
vi.mock("@/lib/db/catalog-cache", () => ({ getRevision: async (id: number) => id === 7 ? { description: "Cumin" } : undefined }));
vi.mock("@/lib/sync/idb", () => ({ allRows: async () => [{ id: "m1", name: "Rice bowl", items: [{ name: "Rice" }] }] }));
vi.mock("@/lib/foods/prefs-client", () => ({ readPrefRefCache: () => ({ lentils: { userRefId: "ref-lentils" } }) }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: async () => { throw new Error("offline"); } }));
vi.mock("@/lib/shopping/build-rank-client", () => ({
  rankCandidates: async <T,>(items: T[]) => fx.ranked
    ? { items: [...items].reverse(), provenance: { ai: true, source: "jev", purpose: "shopping-build-rank" } }
    : { items, provenance: { ai: false, source: "app" } },
}));
vi.mock("@/lib/shopping-client", () => ({
  shoppingAnswerStatus: (e: { status?: number }) => e.status ?? null,
  listPantry: async () => fx.pantry,
  createShoppingPeriod: (...a: unknown[]) => fx.create(...a), previewShopping: (...a: unknown[]) => fx.preview(...a),
  acceptShopping: (...a: unknown[]) => fx.accept(...a), addManualShoppingLine: (...a: unknown[]) => fx.addLine(...a),
}));
vi.mock("@/lib/shopping/list-client", () => ({ renameShoppingPeriod: (...a: unknown[]) => fx.rename(...a) }));
import BuildListCard, { listLocale, loadDeck } from "@/components/shopping/BuildListCard";
const food = (id: string, name: string, status: Food["status"]) => ({
  id, name, role: "protein", unit: "g", perUnit: { protein: 1, carbs: 0, fat: 0 }, status, updatedAt: "2026-10-01T00:00:00Z",
}) as Food;
const choice = (slotId: string, recipeId: string, recipeName: string) => ({
  localDate: "2026-10-20", slotId, recipeId, recipeName,
  nutritionSnapshot: { kcal: { value: 520, status: "measured" }, protein: { value: 31.6, status: "measured" } },
});
const click = (n: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name: n })); });
const go = async (...steps: string[]) => { for (const s of steps) await click(s); };
const open = async () => { render(<BuildListCard />); await click("Start"); };
const toSave = () => go("Skip", "Yes to the rest", "Next: meals", "Yes to the rest", "Next: stores", "Skip", "Save list");
const has = (...xs: (string | RegExp)[]) => xs.forEach((x) => expect(screen.getByText(x)).toBeTruthy());
const withEvents = async (names: string[], run: (events: string[]) => Promise<void>) => {
  const events: string[] = [];
  const onEv = (e: Event) => events.push(`${e.type}${(e as CustomEvent).detail?.periodId ? `:${(e as CustomEvent).detail.periodId}` : ""}`);
  names.forEach((n) => window.addEventListener(n, onEv));
  try { await run(events); } finally { names.forEach((n) => window.removeEventListener(n, onEv)); }
};
const NO_RECIPES = new Error("No recipes fit these days.");
beforeEach(() => {
  fx.foods = { eggs: food("eggs", "Eggs", "eats"), lentils: food("lentils", "Lentils", "eats"),
    peanuts: food("peanuts", "Peanuts", "avoid"), milk: food("milk", "Milk", "eats"), tofu: food("tofu", "Tofu", "eats") };
  fx.ranked = false; fx.pantry = [{ name: "Oats" }];
  fx.preview.mockReset().mockResolvedValue({ previewId: "p1", blockingIssues: [],
    choices: [choice("meal-1", "r1", "Shakshuka"), choice("meal-3", "r2", "Dal")] });
  fx.accept.mockReset().mockResolvedValue({ period: { id: "period-1", revision: 1 }, lines: [] });
  fx.rename.mockReset().mockResolvedValue({ id: "period-1", revision: 2 });
  fx.addLine.mockReset().mockResolvedValue({});
  fx.create.mockReset().mockResolvedValue({ id: "period-9", revision: 1 });
});
afterEach(cleanup);
describe("BuildListCard", () => {
  it("offers a food again once its pantry amount is 0", async () => {
    fx.pantry = [{ name: "Tofu", confirmedGrams: 0 }, { name: "Eggs", confirmedGrams: 120 }, { name: "Milk", confirmedGrams: null }];
    const names = (await loadDeck(account as Parameters<typeof loadDeck>[0])).cards.map((c) => c.name);
    expect(["Tofu", "Eggs", "Milk"].map((n) => names.includes(n))).toEqual([true, false, false]);
  });
  it("collapsed with Start, opens the flow in place on Budget/USD, discards on Close, retains currency", async () => {
    const { container } = render(<BuildListCard />);
    expect(screen.getByRole("heading", { name: "Have AI build my list" })).toBeTruthy();
    has("Pick foods and meals, yes or no."); expect(container.querySelector(".card-olive")).not.toBeNull();
    await click("Start");
    has("Step 1 of 5 · Budget", "Budget for this list?", "Your list total tracks against this target once prices are recorded.");
    expect(screen.getByRole("button", { name: "USD" }).getAttribute("aria-pressed")).toBe("true");
    await go("Skip", "Close without saving", "Start");
    has("Step 1 of 5 · Budget"); expect(fx.accept).not.toHaveBeenCalled();
    await go("CAD", "Next", "Yes to the rest", "Next: meals");
    expect(fx.preview.mock.calls[0][0].draft).toMatchObject({ budgetAmount: null, currency: "CAD" });
  });
  it("walks foods/meals, replaces recipes, leaves list saved with title, and emits events", () =>
    withEvents(["shopping-list-saved", "recipe-plan-accepted"], async (events) => {
      await open(); await click("Skip");
      const deck = screen.getByRole("group", { name: "Foods for your list" });
      expect([Boolean(within(deck).getByText("1 of 8")), Boolean(within(deck).getByRole("heading", { name: "Eggs" }))])
        .toEqual([true, true]);
      has("In your usual order", "1 recipe ingredient could not be named on this phone, so it is not shown.");
      expect(screen.queryByText("Peanuts")).toBeNull();
      await go("Yes to Eggs", "Back"); has("1 of 8");
      await go("Back", "Skip", "Yes to Eggs", "No to Lentils", "Yes to the rest"); has("7 of 8 foods on your list.");
      await click("Next: meals"); expect(fx.preview).toHaveBeenCalledTimes(1);
      expect(fx.preview.mock.calls[0][0].draft.mealCoverage).toEqual(["meal-1", "meal-2", "meal-3"]);
      has(/520 kcal · P 32 g/); await go("Yes to Shakshuka", "No to Dal");
      fx.preview.mockResolvedValueOnce({ previewId: "p2", blockingIssues: [],
        choices: [choice("meal-1", "r1", "Shakshuka"), choice("meal-3", "r3", "Pasta")] });
      await click("Find other meals"); expect(fx.preview.mock.calls[1][0].excludeRecipeIds).toEqual(["r2"]);
      await go("Yes to Pasta", "Next: stores", "Skip"); has("7 items · 2 meals");
      fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Sunday shop" } });
      expect(fx.accept).not.toHaveBeenCalled(); await click("Save list");
      expect(fx.accept).toHaveBeenCalledExactlyOnceWith("p2", expect.any(String), account);
      expect(fx.rename).toHaveBeenCalledWith("period-1", "Sunday shop", 1, expect.any(String), account);
      expect(fx.addLine).toHaveBeenCalledWith("period-1", expect.any(String), expect.any(String), account);
      expect(fx.addLine).toHaveBeenCalledTimes(7);
      expect(events).toEqual(["recipe-plan-accepted", "shopping-list-saved:period-1"]);
      has("List saved. It's open below.");
    }));
  it("recovers partial saves with Finish saving and defers event until Close", () =>
    withEvents(["shopping-list-saved"], async (events) => {
      let fail!: () => void;
      fx.addLine.mockImplementation(() => new Promise((_r, rej) => { fail = () => rej(new Error("offline")); }));
      await open(); await toSave();
      expect((screen.getByRole("button", { name: "Close without saving" }) as HTMLButtonElement).disabled).toBe(true);
      fx.addLine.mockRejectedValue(new Error("offline")); await act(async () => { fail(); });
      has("Your list is saved, but a few things did not finish."); expect(events).toEqual([]);
      fx.addLine.mockResolvedValue({}); await click("Finish saving");
      expect(fx.accept).toHaveBeenCalledTimes(1); has("List saved. It's open below.");
    }));
  it("emits partial-save event when closed instead of finished", () =>
    withEvents(["shopping-list-saved"], async (events) => {
      fx.addLine.mockRejectedValue(new Error("offline")); await open(); await toSave(); await click("Close");
      expect(events).toEqual(["shopping-list-saved:period-1"]);
    }));
  it.each([404, 409, 422])("saves a new plan after the server refused the old one (%i), but not after a lost answer", async (status) => {
    const replan = (told: string | RegExp) => { has(told); return go("Change days", "Plan these days", "Yes to the rest", "Next: stores", "Skip", "Save list"); };
    const tryTwice = async (first: Error, told: string | RegExp) => {
      fx.accept.mockReset().mockRejectedValueOnce(first).mockResolvedValue({ period: { id: "period-1", revision: 1 }, lines: [] });
      fx.preview.mockResolvedValueOnce({ previewId: "p1", blockingIssues: [], choices: [choice("meal-1", "r1", "Shakshuka")] })
        .mockResolvedValueOnce({ previewId: "p2", blockingIssues: [], choices: [choice("meal-1", "r1", "Shakshuka")] });
      await open(); await toSave(); await replan(told);
      return fx.accept.mock.calls.map(([previewId, requestId]) => [previewId, requestId]);
    };
    const refused = await tryTwice(Object.assign(new Error("refused"), { status }), "This plan is out of date. Tap Change days to plan again.");
    expect(refused.map(([previewId]) => previewId)).toEqual(["p1", "p2"]); expect(refused[0][1]).not.toBe(refused[1][1]);
    has("List saved. It's open below."); cleanup();
    expect((await tryTwice(new Error("timeout"), "timeout")).map(([previewId]) => previewId)).toEqual(["p1"]);
    has(/may have saved on the last try/);
  });
  it("handles meal-plan failure (retry days or foods-only save) and AI ranked badge", async () => {
    fx.preview.mockRejectedValueOnce(NO_RECIPES);
    await open(); await go("Skip", "Yes to the rest", "Next: meals");
    has("Meals couldn't be planned.", "8 foods go on the list.");
    await go("Change days or meals", "Plan these days");
    expect(fx.preview).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("button", { name: "Yes to Shakshuka" })).toBeTruthy(); cleanup();
    fx.preview.mockRejectedValue(NO_RECIPES);
    await open(); await go("Skip", "Yes to the rest", "Next: meals", "Save just your foods", "Skip");
    has("8 items · no meals"); await click("Save list");
    expect(fx.accept).not.toHaveBeenCalled();
    expect(fx.create).toHaveBeenCalledWith(expect.objectContaining({ title: "Weekly shop" }), expect.any(String), account);
    expect([fx.addLine.mock.calls.length, fx.rename.mock.calls.length]).toEqual([8, 0]); cleanup();
    fx.ranked = true; await open(); await click("Skip");
    has("AI ranked"); expect(screen.queryByText("In your usual order")).toBeNull();
  });
  it("the Dash sheet stays open while a save runs, and closing a part-way save opens the saved list", () =>
    withEvents(["shopping-list-saved", "recipe-plan-accepted"], async (events) => {
      let fail!: () => void;
      fx.addLine.mockImplementation(() => new Promise((_r, rej) => { fail = () => rej(new Error("offline")); }));
      render(<BuildListCard variant="hero" />); await click("Have Dash build my list");
      await screen.findByRole("button", { name: "Skip" }); await toSave();
      const closeAll = async () => {
        await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
        for (const b of screen.queryAllByRole("button", { name: "Close" })) await act(async () => { fireEvent.click(b); });
      };
      await closeAll(); expect([Boolean(screen.queryByRole("dialog")), events]).toEqual([true, []]);
      fx.addLine.mockRejectedValue(new Error("offline")); await act(async () => { fail(); });
      has("Your list is saved, but a few things did not finish.");
      await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); });
      expect([screen.queryByRole("dialog"), events]).toEqual([null, ["recipe-plan-accepted", "shopping-list-saved:period-1"]]);
    }));
});
describe("listLocale", () => {
  afterEach(() => window.localStorage.clear());
  it("reads only the Shopping area, trimmed and capped at 80 chars", () => {
    window.localStorage.setItem("shopping-build-area:u1", "Mission District");
    expect(listLocale("u1")).toBeNull();
    window.localStorage.setItem("shopping-location:u1", ` ${"a".repeat(120)} `);
    expect(listLocale("u1")).toBe("a".repeat(80));
  });
});
