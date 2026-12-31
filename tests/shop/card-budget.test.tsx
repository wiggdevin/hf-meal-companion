// @vitest-environment jsdom
/** The whole /shop page: at most two primary cards and one main button, in every state, and never two sheets at once. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { unbindAccount } from "@/lib/device/account";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { localToday } from "@/lib/shopping/labels";
import { fdaRecordLink, identityKey } from "@/lib/shopping/recall-alerts";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { bindReady, btn, clickBtn, dlg, fBtn, jsonRes, mkLine, mkPantry, mkPeriod, mkPlanLine, mkStore, mkWindow } from "../shopping/_s3_ui";
import { identity } from "../shopping/fixture";

const api = vi.hoisted(() => ({
  periods: vi.fn(), period: vi.fn(), pantry: vi.fn(), removePantry: vi.fn(), stores: vi.fn(), week: vi.fn(),
}));
vi.mock("@/lib/recipe-access-client", () => ({
  useRecipeAccess: () => ({ enabled: true, loading: false, unavailable: false, retry: () => {} }),
}));
vi.mock("@/components/HeaderAvatar", () => ({ default: () => null }));
vi.mock("@/lib/rule-review-client", () => ({
  loadRuleReview: async () => ({ required: false, candidateAllergens: [], candidateCategories: [], rev: 1 }),
}));
vi.mock("@/lib/shopping-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping-client")>()),
  listShoppingPeriods: api.periods, getShoppingPeriod: api.period, listPantry: api.pantry, removePantryItem: api.removePantry,
}));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()), loadStores: api.stores,
}));
vi.mock("@/lib/shopping/week/load", () => ({ WEEK_DAYS_MAX: 14, readWeek: api.week, stampNow: api.week }));
import ShopView from "@/app/shop/ShopView";

const today = localToday(), WEEK = mkPeriod("p1", addDays(today, -1), addDays(today, 5), "Big shop");
const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const EGGS = mkPlanLine({ id: "eggs", name: "Eggs", identity: eggs,
  pantryCheck: { staleGrams: 400, confirmedAt: `${addDays(today, -12)}T12:00:00Z`, prompt: "Do you still have 400 g?" } });
const LINES = [EGGS, mkLine({ id: "oats", name: "Oats", ruleMark: { verdict: "unknown", reason: "Not checked." } }),
  mkLine({ id: "soap", name: "Dish soap", checked: true })];
const OLD_EGGS = mkPantry({ id: "pi1", name: "Eggs", identity: eggs, confirmedGrams: 400, confirmedAt: `${addDays(today, -12)}T12:00:00Z` });
const alert = (kind: "line" | "pantry", id: string) => ({ kind, id, identityKey: identityKey(eggs), recallNumber: "F-0001-2026", reason: "Salmonella",
  classification: "Class I", status: "Ongoing", codeInfo: "Lot 7", reportDate: "2026-12-01", link: fdaRecordLink("F-0001-2026") });

const list = (lines: ShoppingLine[], pantry: PantryItem[] = []) => {
  api.periods.mockResolvedValue([WEEK]); api.period.mockResolvedValue({ period: WEEK, lines, readComplete: true });
  api.pantry.mockResolvedValue(pantry);
};
const cards = () => [...document.querySelectorAll<HTMLElement>("[data-primary-card]")].map((el) => el.dataset.primaryCard);
const mainButtons = () => [...document.querySelectorAll("main .btn-primary")].map((el) => el.textContent);
const openPage = async () => {
  render(<main><ShopView /></main>);
  return within(await screen.findByRole("region", { name: "This week's groceries" }));
};
const openMore = (name: string) => { clickBtn("More"); clickBtn(name); };

beforeEach(() => {
  bindReady();
  api.periods.mockResolvedValue([]); api.period.mockResolvedValue({ period: null, lines: [] }); api.pantry.mockResolvedValue([]);
  api.stores.mockResolvedValue([]); api.week.mockReturnValue(new Promise(() => {}));
  vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).startsWith("/api/shopping/recalls")
    ? Promise.resolve(jsonRes({ periodId: "p1", alerts: [alert("line", "eggs"), alert("pantry", "pi1")] })) : new Promise(() => {}))));
});
afterEach(() => { cleanup(); unbindAccount(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe("the /shop page", () => {
  it("has two primary cards and one main button with nothing on the list", async () => {
    const card = await openPage();
    expect(card.getByRole("heading", { name: "Get this week's groceries" })).toBeTruthy();
    expect([cards(), mainButtons()]).toEqual([["week", "list"], ["Get my groceries"]]);
  });

  it("has the same two cards with a full list: food left to buy, a check, a mark, bought items and old stock", async () => {
    list(LINES, [OLD_EGGS]);
    const card = await openPage();
    expect(card.getByRole("heading", { name: "2 left" })).toBeTruthy();
    expect(card.getByRole("progressbar", { name: "In your cart" }).getAttribute("aria-valuetext")).toBe("1 of 3 in your cart");
    expect(screen.getByRole("checkbox", { name: "Oats, to buy. Check: Not checked." })).toBeTruthy();
    for (const name of ["Confirm or update pantry stock for Eggs", /^In cart/]) expect(btn(name)).toBeTruthy();
    expect([cards(), mainButtons()]).toEqual([["week", "list"], ["Find a store near me"]]);
  });

  it("names the store picked for most of the list, and says when all is picked up", async () => {
    api.stores.mockResolvedValue([mkStore("st1", "Valley Market")]);
    list(LINES.map((l) => ({ ...l, storePlaceId: "st1" })));
    let card = await openPage();
    await waitFor(() => expect(card.getByRole("heading").textContent).toBe("2 left at Valley Market"));
    expect(mainButtons()).toEqual(["Go or get it delivered"]);
    cleanup(); list(LINES.map((l) => ({ ...l, checked: true })));
    card = await openPage();
    expect(card.getByRole("heading", { name: "All picked up." })).toBeTruthy();
    expect([cards(), mainButtons()]).toEqual([["week", "list"], ["Get my groceries"]]);
  });

  it("opens one sheet at a time and adds no primary card under it", async () => {
    list(LINES, [OLD_EGGS]); await openPage();
    const open: [string, () => void][] = [["Your lists", () => openMore("Your lists")], ["Your kitchen", () => openMore("Your kitchen")],
      ["This week's foods", () => clickBtn("Add this week's foods")], ["Your store", () => clickBtn("Find a store near me")]];
    for (const [title, act] of open) {
      act(); await screen.findByRole("dialog", { name: title });
      // On a slow machine a dialog with this title says "Opening…" first, and the sheet then takes its place.
      await waitFor(() => expect(screen.queryByText("Opening…")).toBeNull());
      const sheet = dlg(title);
      expect(screen.getAllByRole("dialog"), title).toHaveLength(1);
      expect(cards(), title).toEqual(["week", "list"]);
      fireEvent.click(within(sheet).getAllByRole("button", { name: "Close" })[0]);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
  });
});

describe("your kitchen", () => {
  it("opens from a row that asks, and puts the focus on that item's still have it button", async () => {
    list(LINES, [OLD_EGGS]); await openPage();
    clickBtn("Confirm or update pantry stock for Eggs");
    const yes = await fBtn("Yes, I still have Eggs");
    await waitFor(() => expect(document.activeElement).toBe(yes));
  });

  it("puts the photo step in the place of the list, and comes back", async () => {
    list(LINES, [OLD_EGGS]); await openPage(); openMore("Your kitchen");
    fireEvent.click(await fBtn("Snap your pantry"));
    expect(screen.getAllByRole("dialog")).toEqual([dlg("Snap your kitchen")]);
    clickBtn("Cancel");
    expect(screen.getAllByRole("dialog")).toEqual([dlg("Your kitchen")]);
  });

  it("keeps an item whose remove fails, and says so", async () => {
    api.removePantry.mockRejectedValue(new Error("Eggs did not save."));
    list(LINES, [OLD_EGGS]); await openPage(); openMore("Your kitchen");
    fireEvent.click(await fBtn("Remove Eggs from Have already"));
    expect(await screen.findByText("Eggs did not save.")).toBeTruthy();
    expect(btn("Remove Eggs from Have already").disabled).toBe(false);
  });

  it("shows a recall report on the list row and on the kitchen item it names", async () => {
    list(LINES, [OLD_EGGS]); await openPage();
    expect(await within(screen.getByRole("region", { name: "Shopping list" })).findByText("Recall report")).toBeTruthy();
    // Food at home is behind the menu: the page says that there is a report, and opens it.
    expect(screen.getByText("A food in your kitchen has a recall report.")).toBeTruthy(); clickBtn("See it");
    const sheet = await screen.findByRole("dialog", { name: "Your kitchen" });
    expect(await within(sheet).findByText("Recall report")).toBeTruthy();
  });
  it("names a product they ate above the list, unless a row on the page shows its report", async () => {
    const ate = { id: identityKey(eggs).split("|")[0], name: "Farm eggs", ateOn: today, alerts: [{ ...alert("line", "eggs"), kind: "food" }] };
    vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).startsWith("/api/shopping/recalls")
      ? Promise.resolve(jsonRes(String(url).includes("of=foods") ? { foods: [ate] } : { periodId: "p1", alerts: [alert("line", "eggs")] })) : new Promise(() => {}))));
    const MONTH = mkPeriod("p1", today, addDays(today, 30), "Month"), from = async (start: string) => {
      list([EGGS, LINES[1]]); api.periods.mockResolvedValue([MONTH]);
      api.period.mockResolvedValue({ period: MONTH, lines: [EGGS, LINES[1]], purchaseWindows: [mkWindow("w1", start, addDays(start, 6), { lineId: "eggs", buyGrams: 100 })], readComplete: true });
      await openPage();
    };
    await from(today); expect(await within(screen.getByRole("region", { name: "Shopping list" })).findByText("Recall report")).toBeTruthy();
    expect(screen.queryByText("Farm eggs")).toBeNull(); cleanup();
    // The eggs are for the next week of this list, so no row says it.
    await from(addDays(today, 7)); expect(await screen.findByText("Farm eggs")).toBeTruthy();
    clickBtn("Got it"); await waitFor(() => expect(document.activeElement?.closest("[data-primary-card=week]")).not.toBeNull());
  });
});
