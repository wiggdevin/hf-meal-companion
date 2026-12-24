// @vitest-environment jsdom
/** Shopping panels (S4/S5), F4/F5/F9, UI audit (§4), pick-list/section-move, shop-by-store (S8), shop-mode (D11), and rule marks. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingView from "@/components/ShoppingView";
import ShoppingList, { type ShoppingListActions } from "@/components/ShoppingList";
import ShoppingRow from "@/components/ShoppingRow";
import PickRow from "@/components/shopping/PickRow";
import QuickAddBar from "@/components/shopping/QuickAddBar";
import ShoppingPreview from "@/components/ShoppingPreview";
import ShoppingPurchaseWindowCard from "@/components/ShoppingPurchaseWindowCard";
import ShoppingIngredientPicker from "@/components/ShoppingIngredientPicker";
import StoreGroups, { domSafe } from "@/components/shopping/StoreGroups";
import ShoppingTodayCard, { listRuleMark } from "@/components/today/ShoppingTodayCard";
import { defaultShoppingDraft, draftProblem } from "@/components/ShoppingControls";
import type { Food } from "@/lib/foods";
import type { Aisle } from "@/lib/foods/aisle";
import { identityKey } from "@/lib/shopping/aggregate";
import { groupByStore, storeOfLine } from "@/lib/shopping/by-store";
import { currentWindowChecked, formatMoney, localToday, mealLabel, shoppingDate } from "@/lib/shopping/labels";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { byAisle, pickSources, type PickItem } from "@/lib/shopping/pick-sources";
import type { QuoteInput } from "@/lib/shopping/price-book-client";
import { priceList, type PriceBookQuote } from "@/lib/shopping/pricing";
import { listAsText, MAX_QUICK_ITEMS, planQuickAdd } from "@/lib/shopping/quick-add";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { pantrySavings } from "@/lib/shopping/value";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { PantryItem, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import type { RuleMark } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";
import { identity, period as periodFixture } from "./fixture";
import {
  btn, cbx, chk, clickBtn, clickTab, DRAFT, emptyPv, fBtn, fChk, fill, fTxt, ID1, jsonRes, lbl, listActions,
  mkExtras, mkLine, mkPantry, mkPlanLine, mkQuote, mkShop, mkStore, mkWindow, namedLine, openPlan,
  PERIOD, pickOpt, qBtn, qCbx, qChk, qTab, qTxt, rgn, ShopHarness, shopRow, tab, tap, txt, viewActions,
} from "./_s3_ui";

vi.mock("@/lib/favorites-client", () => ({ listFavorites: vi.fn().mockResolvedValue([]) }));
const origScroll = window.scrollTo;
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); unbindAccount();
  window.scrollTo = origScroll; Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
});
const visible = (n: RegExp | string) => screen.queryByRole("heading", { name: n }) !== null;
const wk = (over = {}) => mkWindow("w1", "2026-09-27", "2026-10-03", { needGrams: 500, confirmedStockGrams: null, buyGrams: 500,
  ...over });
const hdg = (level: number) => screen.getAllByRole("heading", { level }).map((h) => h.textContent);
const rv = (p: Partial<Parameters<typeof ShoppingView>[0]>) =>
  render(<ShoppingView period={PERIOD} lines={[]} initialDraft={DRAFT} actions={viewActions()} {...p} />);

describe("Shopping panels (S4/S5), F4/F5/F9, UI audit (§4), and pick list", () => {
  it("runs S4 tabs, labelled panel, draft persistence, accept return, pantry removal, and S5 jump chips", async () => {
    const scroll = vi.fn(); Element.prototype.scrollIntoView = scroll;
    const a = viewActions(); const accept = vi.fn().mockResolvedValue(undefined);
    a.preview.mockResolvedValue(emptyPv({ lines: [mkLine({ name: "Eggs", category: "core" })], accept }));
    rv({ lines: [mkLine({ name: "Eggs", category: "core" })], actions: a });
    expect(within(screen.getByRole("tablist", { name: "Shopping" })).getAllByRole("tab").map((t) => t.textContent))
      .toEqual(["List", "Plan", "Pantry", "Stores"]);
    expect([tab("List").getAttribute("aria-selected"), visible("Have already"), qBtn("Preview changes"), qBtn(/More options/)])
      .toEqual(["true", false, null, null]);
    expect([btn("Pick from your foods"), txt("Store prices aren't available yet.")]).toBeTruthy();
    fill("Add something else", "Soap"); clickTab("Pantry");
    expect([visible("Have already"), qBtn("Pick from your foods"), screen.getByRole("tabpanel").getAttribute("aria-labelledby")])
      .toEqual([true, null, tab("Pantry").id]);
    clickTab("List"); expect(lbl("Add something else").value).toBe("Soap");
    clickTab("Plan"); expect(visible("This week's meals")).toBe(true);
    clickBtn("Customize plan"); clickBtn("Preview changes"); tap(await fBtn("Accept plan and list"));
    await waitFor(() => expect(accept).toHaveBeenCalled());
    await waitFor(() => expect(tab("List").getAttribute("aria-selected")).toBe("true"));
    expect(await fTxt("Plan accepted.")).toBeTruthy(); cleanup();
    const b = viewActions();
    const rice = { id: "pi1", name: "Rice", confirmedGrams: 500, revision: 1,
      identity: { ...ID1, foodRefId: "f2", catalogFoodRevisionId: 2 } } as unknown as PantryItem;
    rv({ pantry: [rice], actions: b }); clickTab("Pantry"); expect(txt(/Rice · 500 g/)).toBeTruthy();
    clickBtn("Remove Rice from Have already"); await waitFor(() => expect(b.removePantry).toHaveBeenCalled()); cleanup();
    const v = rv({ lines: [mkLine({ name: "Eggs", category: "core" }), mkLine({ id: "l2", name: "Dish soap" }), mkLine({ id: "l3",
      name: "Paper towels" })] });
    const chips = within(screen.getByRole("navigation", { name: "Jump to a section" })).getAllByRole("button");
    const household = chips.find((c) => c.textContent?.startsWith("Household"))!;
    expect([chips.length >= 2, /2$/.test(household.textContent ?? "")]).toEqual([true, true]);
    scroll.mockClear(); tap(household);
    expect([scroll.mock.calls.length, scroll.mock.contexts[0]]).toEqual([1, rgn("Household (non-food)")]);
    v.rerender(<ShoppingView period={PERIOD} initialDraft={DRAFT} actions={viewActions()}
      lines={[mkLine({ name: "Dish soap" }), mkLine({ id: "l2", name: "Paper towels" })]} />);
    expect(screen.queryByRole("navigation", { name: "Jump to a section" })).toBeNull();
  });
  it("verifies F4 savings parity, F5 week-aware Value table, and F9 scroll restoration", async () => {
    const today = localToday(); const d = defaultShoppingDraft(addDays(today, -1), "America/Denver");
    const monthly: ShoppingPeriod = { id: "p1", userId: "u1", ...d, startDate: addDays(today, -1),
      endDate: addDays(today, 27), currency: "USD", planRevision: 1, revision: 1 };
    const eggs = { ...identity("eggs"), foodDbId: "egg-whole-large" };
    const eggLine = (over: Partial<ShoppingLine> = {}) => mkLine({ origin: "plan", name: "Eggs", identity: eggs,
      category: "core", needGrams: 400, confirmedStockGrams: 200, purchaseConversionStatus: "known", ...over });
    const q = mkQuote({ key: identityKey(eggs), basis: "package", amount: 6, quantity: 500, unit: "g",
      gramsPerUnit: 500, observedAt: today, createdAt: `${today}T10:00:00Z` });
    const weeks = (s: number | null) => [mkWindow("w1", today, addDays(today, 6), { needGrams: 200, confirmedStockGrams: s }),
      mkWindow("w2", addDays(today, 7), addDays(today, 13), { needGrams: 200, confirmedStockGrams: null })];
    const sav = pantrySavings({ lines: [eggLine()], windows: weeks(200), quotes: [q], currency: "USD", asOf: today });
    const meter = (st: boolean) => priceList({ period: monthly, lines: [eggLine({ confirmedStockGrams: st ? 200 : null })],
      windows: weeks(st ? 200 : null), quotes: [q], asOf: today, readComplete: true }).knownSubtotal;
    expect([sav, meter(false) - meter(true),
      pantrySavings({ lines: [eggLine({ purchaseConversionStatus: "estimated" })], windows: [], quotes: [q], currency: "USD",
        asOf: today })])
      .toEqual([{ amount: 6, pricedLines: 1, unpricedLines: 0 }, 6, { amount: 0, pricedLines: 0, unpricedLines: 1 }]);
    const scrollTo = vi.fn(); window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    Object.defineProperty(window, "scrollY", { configurable: true, value: 640 });
    rv({ period: monthly, lines: [eggLine()], purchaseWindows: weeks(200), initialDraft: d, extras: mkExtras({ prices: { status: "ready",
      quotes: [q] } }) });
    clickTab("Pantry"); expect(txt("Your stock saved about $6.00 on this list.")).toBeTruthy();
    Object.defineProperty(window, "scrollY", { configurable: true, value: 80 }); expect(scrollTo).not.toHaveBeenCalled();
    clickTab("List"); expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 640 })); cleanup();
    const soap = eggLine({ id: "l2", origin: "manual", name: "Soap", identity: null, needGrams: null,
      confirmedStockGrams: null, purchaseConversionStatus: "unknown" });
    rv({ period: monthly, lines: [eggLine(), soap], initialDraft: d, extras: mkExtras({ prices: { status: "ready", quotes: [q] } }),
      purchaseWindows: [mkWindow("w1", addDays(today, -1), addDays(today, 5), { needGrams: 200, checked: true }),
        mkWindow("w2", addDays(today, 6), addDays(today, 12), { needGrams: 200 })] });
    clickTab("Stores"); const tbl = within(await screen.findByRole("region", { name: "Value" })).getByRole("table");
    expect([within(tbl).queryByRole("row", { name: /Eggs/ }), Boolean(within(tbl).getByRole("row", { name: /Soap/ }))])
      .toEqual([null, true]);
  });
  it("pastes a list copied from the app as its foods, without the title and headings", async () => {
    const copied = listAsText("Shopping 20 Dec – 26 Dec", [mkPlanLine({ id: "r", name: "Rice, white", buyGrams: 400, storePlaceId: "s1" }),
      mkPlanLine({ id: "m", name: "Milk", checked: true })], { stores: [{ placeId: "s1", name: "Harbor Market" }] });
    const onAdd = vi.fn().mockResolvedValue(undefined); render(<QuickAddBar lines={[]} onAdd={onAdd} />);
    const box = lbl("Add something else"), paste = (text: string) => fireEvent.paste(box, { clipboardData: { getData: () => text } });
    fill("Add something else", "eggs");
    expect([paste(copied), box.value]).toEqual([false, "eggs ☐ Rice, white ☐ Milk"]);
    clickBtn("Add"); await fTxt("3 items added.");
    expect(onAdd).toHaveBeenCalledWith(["eggs", "Rice, white", "Milk"]);
    // Anything else goes in as it is, also a copied list that somebody added foods to.
    expect(["oat milk, bread", "oat milk\nbread", "Recipe\n\noat milk", `${copied}\nbutter`, `${copied}\n\nbutter\noat milk`,
      "Groceries\n\nmilk\nbread\n☐ eggs", "Week\n\n☐ Milk\n\nbutter\n☐ Eggs"].map(paste)).toEqual(Array(7).fill(true));
    // What was typed after the cursor stays its own food, and a paste replaces what is selected.
    fill("Add something else", "eggs, bread"); box.setSelectionRange(4, 4);
    expect([paste("Week\n\n☐ Milk"), box.value]).toEqual([false, "eggs, bread ☐ Milk"]);
    fill("Add something else", "old text"); box.setSelectionRange(0, 8);
    expect([paste("Week\r\n\r\n☐ Milk\r\n\r\nIn cart\r\n☑ Rice"), box.value]).toEqual([false, "☐ Milk ☐ Rice"]);
  });
  it("holds UI audit §4 fixes: quick-add cap, queued untick, monthly ticks, planner validation, and labels", async () => {
    const plan = planQuickAdd(["beans", ...Array.from({ length: 25 }, (_, i) => `item ${i + 1}`)].join(", "), [mkPlanLine()]);
    expect([plan.items.length, plan.rest, plan.duplicates]).toEqual([MAX_QUICK_ITEMS, "item 21, item 22, item 23, item 24, item 25", 1]);
    const onAdd = vi.fn().mockResolvedValue(undefined); render(<QuickAddBar lines={[]} onAdd={onAdd} />);
    fill("Add something else", Array.from({ length: 22 }, (_, i) => `food ${i}`).join(", ")); clickBtn("Add");
    expect([await fTxt("20 items added; 2 more left in the box."), onAdd.mock.calls[0][0].length, lbl("Add something else").value])
      .toEqual([expect.anything(), 20, "food 20, food 21"]); cleanup();
    render(<QuickAddBar lines={[mkPlanLine({ origin: "manual", category: "manual" })]} onAdd={vi.fn()} />);
    fill("Add something else", "beans"); expect([btn("Add").disabled, txt("Already on your list.")]).toEqual([true, expect.anything()]);
    cleanup();
    let finish!: (v: ShoppingLine) => void; const setChecked = vi.fn().mockImplementationOnce(() =>
      new Promise<ShoppingLine>((r) => { finish = r; })); const la = { ...listActions(), setChecked };
    const lv = render(<ShoppingList title="This week" lines={[mkPlanLine()]} actions={la} />);
    tap(chk(/Beans, to buy/)); clickBtn(/In cart/); tap(await fChk(/Beans, in cart/));
    expect(la.setChecked).toHaveBeenCalledTimes(1);
    lv.rerender(<ShoppingList title="This week" lines={[mkPlanLine({ checked: true, revision: 2 })]} actions={la} />);
    expect(txt(/0 of 1 in cart/)).toBeTruthy(); await act(async () => { finish(mkPlanLine({ checked: true, revision: 2 })); });
    await waitFor(() => expect(la.setChecked).toHaveBeenCalledTimes(2));
    expect([setChecked.mock.calls[1][0].revision, setChecked.mock.calls[1][1], qTxt(/changed elsewhere/)])
      .toEqual([2, false, null]); cleanup();
    rv({ period: { ...PERIOD, endDate: "2026-10-26" }, lines: [mkPlanLine(), mkPlanLine({ id: "l2", name: "Rice" })],
      purchaseWindows: [wk({ checked: true })], actions: viewActions({ patchWindow: vi.fn().mockResolvedValue(undefined) }) });
    expect([qChk(/Beans, /), chk(/Rice, to buy/), txt(/1 of 2 in cart/), txt(/Bought this week ·/)]).toBeTruthy();
    const rows = [wk({ checked: true }), mkWindow("w2", "2026-10-04", "2026-10-10", { needGrams: 500, confirmedStockGrams: null,
      buyGrams: 500 })];
    expect(["2026-09-29", "2026-10-05", "2026-09-01", "x"].map((d) => currentWindowChecked(d === "x" ? "other" : "l1", rows, d)))
      .toEqual([true, false, true, null]); cleanup();
    const scroll = vi.fn(); Element.prototype.scrollIntoView = scroll; let finishRm!: () => void;
    const va = viewActions({ removePantry: vi.fn().mockImplementationOnce(() => new Promise<void>((r) => { finishRm = r; })),
      preview: vi.fn().mockResolvedValue(emptyPv({ lines: [mkPlanLine()], accept: vi.fn().mockResolvedValue(undefined) })) });
    rv({ lines: [mkPlanLine()], actions: va, pantry: [{ id: "pan1", name: "Rice", identity: ID1, confirmedGrams: 200,
      revision: 1 } as never] });
    clickTab("Pantry"); const rm = btn("Remove Rice from Have already"); tap(rm); tap(rm);
    expect([va.removePantry.mock.calls.length, rm.disabled]).toEqual([1, true]); openPlan(); fill("People", "");
    expect([lbl("People").value, btn("Preview changes").disabled, txt("People must be a whole number, 1 or more.")])
      .toEqual(["", true, expect.anything()]);
    fill("People", "2"); clickBtn("Dinner"); expect(txt("Pick at least one meal.")).toBeTruthy();
    clickBtn("Dinner"); clickBtn("Preview changes");
    expect(await screen.findByRole("region", { name: "Plan and shopping preview" })).toBeTruthy();
    await waitFor(() => expect(scroll).toHaveBeenCalled()); tap(await fBtn("Accept plan and list"));
    expect(await fTxt("Plan accepted.")).toBeTruthy(); await act(async () => { finishRm(); });
    expect([draftProblem({ ...DRAFT, endDate: "2026-09-01" }), draftProblem({ ...DRAFT, mealCoverage: [] }, { needMeals: false }),
      mealLabel("meal-2"), mealLabel("late_snack"), formatMoney(42.5, "USD")])
      .toEqual(["Through must be on or after From.", null, "Meal 2", "Late Snack", "$42.50"]);
    expect(shoppingDate("2026-10-18")).toMatch(/^18 Oct/); cleanup();
    render(<ShoppingPreview current={[]} preview={emptyPv({ blockingIssues: ["Beans: a note would change."],
      choices: [{ localDate: "2026-09-28", slotId: "dinner", recipeName: "Chili", servingFraction: 1 } as never],
      price: { estimatedCheckoutAmount: 42.5, currency: "USD", pricedLines: 0, requiredLines: 0, budgetMet: null } as never }) as never}
      onAccepted={vi.fn()} onCancel={vi.fn()} />);
    expect([txt(/Fix these before accepting/), txt(new RegExp(`${shoppingDate("2026-09-28")} · Dinner: Chili`)),
      txt(/Estimated total: \$42\.50/)]).toBeTruthy(); cleanup();
    render(<ShoppingList title="This week" lines={[mkPlanLine({ category: "pantry_top_up" })]} actions={listActions()} />);
    clickBtn("Details for Beans");
    expect([screen.getAllByText("Pantry top-ups").length > 0, qTxt("pantry top up")]).toEqual([true, null]);
  });
  it("covers pickSources, PickRow states, and ShoppingRow section moves", () => {
    const food = (id: string, name: string, over: Partial<Food> = {}): Food =>
      ({ id, name, role: "protein", unit: "g", perUnit: { protein: 0.2, carbs: 0, fat: 0.05 }, status: "eats",
        updatedAt: "2026-10-01T00:00:00Z", ...over } as Food);
    const foods = { eggs: food("eggs", "Eggs"), rice: food("rice", "Rice, cooked", { role: "carb", updatedAt: "2026-10-05T00:00:00Z" }),
      peanut: food("peanut", "Peanut butter", { status: "avoid", role: "fat" }) };
    const vw = (ids: string[]) => ({ ids: new Set(ids), marks: new Map() });
    const res = pickSources({ foods, starred: () => false, view: vw(["eggs", "rice"]), lines: [],
      taste: [{ key: "t1", name: "Peanut butter", days180: 9 }, { key: "t2", name: "Spinach", days180: 4 }] });
    expect([...res.favorites, ...res.often].map((r) => r.name)).not.toContain("Peanut butter");
    expect([res.often.map((r) => r.name), res.favorites.map((r) => r.name), byAisle(res.favorites).map((r) => [r.name, r.aisle])])
      .toEqual([["Spinach"], ["Rice", "Eggs"], [["Eggs", "dairy_eggs"], ["Rice", "grains"]]]);
    const st = pickSources({ foods, starred: (i) => i.id === "eggs", view: vw(["eggs", "rice"]), taste: [], lines: [],
      starredRows: [{ name: "Oat milk, unsweetened" }, { name: "Peanut butter" }, { name: "Eggs" }, { name: " " }] }).favorites;
    expect(st.map((r) => [r.name, r.source])).toEqual([["Eggs", "starred"], ["Oat milk, unsweetened", "starred"], ["Rice", "favorite"]]);
    const vf = pickSources({ foods, starred: () => false, view: vw(["eggs"]), taste: [], lines: [] }).favorites;
    const man = pickSources({ foods, starred: () => false, view: vw(["eggs", "rice"]), taste: [],
      lines: [namedLine("Egg")] }).favorites.find((r) => r.name === "Eggs")!;
    const pl = pickSources({ foods, starred: () => false, view: vw(["eggs", "rice"]), taste: [],
      lines: [namedLine("Eggs", { origin: "plan", category: "core" }), namedLine("Rice", { checked: true })] }).favorites;
    expect([vf.find((r) => r.name === "Eggs")?.ruleMark, vf.find((r) => r.name === "Rice")?.ruleMark?.verdict,
      man.onList, man.removable?.id, pl.every((r) => r.onList && r.removable === null)]).toEqual([null, "unknown", true, "l-Egg", true]);
    const ta = { foods: { tofu: food("tofu", "Tofu", { perUnit: { protein: 0.1, carbs: 0, fat: 0.05 } }) }, starred: () => true,
      taste: [], lines: [], view: vw(["tofu"]) };
    expect([pickSources(ta).favorites[0].aisle, pickSources({ ...ta, overrides: new Map([[normalizedNameKey("Tofu"),
      "protein" as const]]) }).favorites[0].aisle])
      .toEqual(["produce", "protein"]);
    const onMove = vi.fn();
    render(<ul><ShoppingRow line={namedLine("Tofu")} checked={false} onToggle={() => undefined} section={{ current: "produce",
      onMove }} /></ul>);
    clickBtn("Details for Tofu"); expect(cbx("Section for Tofu").textContent).toContain("Produce");
    pickOpt("Section for Tofu", "Meat and seafood"); expect(onMove).toHaveBeenCalledWith("protein"); cleanup();
    const item = (over: Partial<PickItem> = {}): PickItem => ({ key: "eggs", name: "Eggs", source: "favorite", role: "protein",
      aisle: "dairy_eggs",
      ruleMark: null, onList: false, removable: null, ...over });
    const onToggle = vi.fn(); const v = render(<PickRow item={item()} last busy={false} onToggle={onToggle} />);
    clickBtn("Add Eggs to list"); expect(onToggle).toHaveBeenCalledOnce();
    v.rerender(<PickRow item={item({ onList: true, removable: { id: "l1" } as ShoppingLine })} last busy={false} onToggle={onToggle} />);
    expect([btn("Take Eggs off the list").getAttribute("aria-pressed"), Boolean(txt(/On list/))]).toEqual(["true", true]);
    // While it saves the row is on the list and not yet removable. It must keep the keyboard focus.
    v.rerender(<PickRow item={item({ onList: true })} last busy onToggle={onToggle} />); const saving = btn("Take Eggs off the list");
    expect([saving.disabled, saving.getAttribute("aria-disabled"), saving.getAttribute("aria-busy")]).toEqual([false, "true", "true"]);
    v.rerender(<PickRow item={item({ onList: true })} last busy={false} onToggle={onToggle} />); expect(saving.disabled).toBe(true);
    v.rerender(<PickRow item={item({ ruleMark: { verdict: "blocked",
      reason: "Eggs are an allergen for you." } })} last busy={false} onToggle={vi.fn()} />);
    expect([qBtn("Add Eggs to list"), Boolean(txt(/allergen/))]).toEqual([null, true]);
    v.rerender(<PickRow item={item({ ruleMark: { verdict: "unknown",
      reason: "Eggs have not been checked." } })} last busy={false} onToggle={vi.fn()} />);
    expect([Boolean(btn("Add Eggs to list")), Boolean(txt(/not been checked/))]).toEqual([true, true]);
  });
});

describe("shop by store (S8) and Shop mode (D11)", () => {
  const AISLE: Record<string, Aisle> = { Apples: "produce", Spinach: "produce", Milk: "dairy_eggs", Peas: "frozen", Oats: "grains",
    Eggs: "dairy_eggs" };
  const OVR = new Map(Object.entries(AISLE).map(([n, a]) => [normalizedNameKey(n), a]));
  const [ALDER, BIRCH] = [mkStore("osm:node/1", "Alder Market", { aisleOrder: ["frozen"] }), mkStore("osm:node/2", "Birch Grocer")];
  const mList = (lines: ShoppingLine[], stores: readonly SavedStore[], a: ShoppingListActions = listActions()) =>
    render(<ShoppingList title="This week" lines={lines} actions={a} shop={mkShop(stores)} overrides={OVR} />);
  const mShop = (p: Omit<Parameters<typeof ShopHarness>[0], "aisles">) => render(<ShopHarness aisles={AISLE} {...p} />);
  const mApples = (p: Partial<Omit<Parameters<typeof ShopHarness>[0], "aisles">> = {}) =>
    mShop({ lines: [namedLine("Apples")], recordQuote: vi.fn(), ...p });

  it("toggles By aisle/By store, groups/anchors per store, edits line store, and keeps groupByStore/domSafe pure", async () => {
    const sample = [namedLine("Apples", { storePlaceId: BIRCH.placeId }), namedLine("Peas", { storePlaceId: ALDER.placeId }),
      namedLine("Milk", { storePlaceId: ALDER.placeId }), namedLine("Oats")];
    const v0 = mList([namedLine("Apples")], []); expect(qTab("By store")).toBeNull(); v0.unmount();
    const v1 = render(<ShoppingList title="This week" lines={[namedLine("Apples", { storePlaceId: ALDER.placeId })]}
      actions={listActions()} shop={mkShop([ALDER])} />);
    expect(tab("By aisle").getAttribute("aria-selected")).toBe("true"); clickTab("By store"); expect(hdg(3)).toEqual(["Alder Market"]);
    v1.rerender(<ShoppingList title="This week" lines={[namedLine("Apples", { storePlaceId: ALDER.placeId })]}
      actions={listActions()} shop={mkShop([])} />);
    expect([qTab("By store"), hdg(3)]).toEqual([null, ["Other"]]); cleanup();
    mList(sample, [BIRCH, ALDER]); clickTab("By store");
    expect([hdg(3), hdg(4)])
      .toEqual([["Alder Market", "Birch Grocer", "No store"], ["Frozen", "Dairy and eggs", "Produce", "Grains, pasta and cereal"]]);
    expect(within(rgn("Alder Market")).getAllByRole("checkbox").map((b) => b.getAttribute("aria-label")?.split(",")[0]))
      .toEqual(["Peas", "Milk"]);
    clickTab("By aisle"); expect(hdg(3)).toEqual(["Produce", "Dairy and eggs", "Grains, pasta and cereal", "Frozen"]); cleanup();
    mList([namedLine("Peas", { storePlaceId: ALDER.placeId })], [ALDER, BIRCH]); clickTab("By store");
    expect(hdg(3)).toEqual(["Alder Market"]); cleanup();
    mList([namedLine("Oats", { storePlaceId: "osm:node/gone" })], [ALDER]); clickTab("By store"); expect(hdg(3)).toEqual(["No store"]);
    cleanup();
    mList([namedLine("Milk", { storePlaceId: ALDER.placeId }), namedLine("Eggs", { storePlaceId: BIRCH.placeId })], [ALDER, BIRCH]);
    clickTab("By store"); const ids = [...document.querySelectorAll("section[id]")].map((e) => e.id);
    const dairy = ids.filter((id) => id.endsWith("-dairy_eggs"));
    expect([new Set(ids).size, dairy.length, dairy[0] !== dairy[1]]).toEqual([ids.length, 2, true]);
    const scroll = vi.fn(); document.querySelector<HTMLElement>('section[id][aria-label="Birch Grocer"]')!.scrollIntoView = scroll;
    tap(within(screen.getByRole("navigation", { name: "Jump to a section" })).getByText(/Birch Grocer 1/));
    expect(scroll).toHaveBeenCalled(); cleanup();

    const a = listActions(); mList([namedLine("Apples")], [ALDER, BIRCH], a); clickBtn("Details for Apples");
    tap(cbx("Store for Apples"));
    expect(screen.getAllByRole("option").map((o) => o.textContent?.replace(/\s+/g, " ").trim()))
      .toEqual(["No store", "Alder Market", "Birch Grocer"]);
    await act(async () => { tap(screen.getByRole("option", { name: "Birch Grocer" })); });
    expect(a.patchLine).toHaveBeenCalledWith(expect.objectContaining({ name: "Apples" }), { storePlaceId: BIRCH.placeId }); cleanup();
    const b = listActions(); mList([namedLine("Apples", { storePlaceId: BIRCH.placeId })], [BIRCH], b);
    clickBtn("Details for Apples"); tap(cbx("Store for Apples"));
    await act(async () => { tap(screen.getByRole("option", { name: "No store" })); });
    expect(b.patchLine).toHaveBeenCalledWith(expect.anything(), { storePlaceId: null }); cleanup();
    const c = listActions({ patchLine: vi.fn(async () => { throw new Error("That store is not one of your saved stores."); }) });
    mList([namedLine("Apples")], [BIRCH], c); clickBtn("Details for Apples"); tap(cbx("Store for Apples"));
    await act(async () => { tap(screen.getByRole("option", { name: "Birch Grocer" })); });
    expect(txt("That store is not one of your saved stores.")).toBeTruthy(); cleanup();
    mList([namedLine("Apples")], []); clickBtn("Details for Apples"); expect(qCbx("Store for Apples")).toBeNull(); cleanup();

    const inp = [namedLine("Peas", { storePlaceId: ALDER.placeId })]; const snap = JSON.stringify(inp);
    expect([groupByStore([], [ALDER], () => "other"), JSON.stringify((groupByStore(inp, [ALDER], () => "frozen"), inp))])
      .toEqual([[], snap]);
    expect([storeOfLine({ storePlaceId: ALDER.placeId }, [ALDER]), storeOfLine({ storePlaceId: null }, [ALDER]),
      storeOfLine({}, [ALDER]), storeOfLine({ storePlaceId: "x" }, [ALDER])]).toEqual([ALDER, null, null, null]);
    const odd = ["none", "a", "a-produce", "a_produce", "a b", "a.b"].map((id) => mkStore(id, `Store ${id}`));
    const gs = groupByStore([...odd.map((s) => namedLine(`Apples ${s.placeId}`, { storePlaceId: s.placeId })), namedLine("Apples loose")],
      odd, () => "produce");
    render(<StoreGroups groups={gs} idPrefix="t" row={(item) => <li key={item.id}>{item.name}</li>} />);
    const allIds = [...document.querySelectorAll("[id]")].map((e) => e.id);
    expect([new Set(gs.map((g) => g.key)).size, new Set(allIds).size, gs.at(-1)?.store,
      gs.filter((g) => g.store?.placeId === "none").length])
      .toEqual([gs.length, allIds.length, null, 1]); cleanup();
    const samples = ["a", "a-produce", "a_produce", "a b", "a.b", "a/b", "é", "a_20_b", "_", ""];
    expect([new Set(samples.map(domSafe)).size, samples.map(domSafe).every((p) => /^[a-zA-Z0-9_]*$/.test(p))])
      .toEqual([samples.length, true]);
    const scrolled: string[] = [];
    window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { scrolled.push(this.getAttribute("aria-label") ?? ""); };
    render(<StoreGroups groups={groupByStore([namedLine("Apples", { storePlaceId: "none" }), namedLine("Peas")], [mkStore("none",
      "Store None")], () => "produce")}
      idPrefix="t" row={(item) => <li key={item.id}>{item.name}</li>} />);
    clickBtn(/^No store/); clickBtn(/^Store None/); expect(scrolled).toEqual(["No store", "Store None"]);
  });
  it("handles Shop mode last price delete/error, off/failed states, Skip fold, save/retry/currency/window tick", async () => {
    const old = mkQuote({ id: "q-old", storeName: "Corner Market", observedAt: "2026-10-01T10:00:00Z",
      createdAt: "2026-10-01T10:00:00Z" });
    const rmOk = vi.fn(async (_id: string) => undefined);
    mApples({ prices: { status: "ready", quotes: [old] }, removeQuote: rmOk }); tap(shopRow("Apples"));
    expect([txt(/Last \$0\.80 each at Corner Market, Oct 1/), txt(/over 30 days old, not counted in totals/), lbl("Price (USD)").value])
      .toEqual([expect.anything(), expect.anything(), "0.8"]);
    await act(async () => { clickBtn("Delete this price"); });
    expect([rmOk.mock.calls[0][0], qTxt(/Last \$0\.80/), Boolean(screen.getByRole("group", { name: "Price for Apples" }))])
      .toEqual(["q-old", null, true]); cleanup();
    mApples({ prices: { status: "ready", quotes: [mkQuote()] },
      removeQuote: vi.fn(async () => { throw new Error("Not deleted. Try again."); }) });
    tap(shopRow("Apples")); expect(qTxt(/over 30 days old/)).toBeNull();
    await act(async () => { clickBtn("Delete this price"); });
    expect([txt(/Last \$0\.80 each, Dec 9/), screen.getByRole("alert").textContent])
      .toEqual([expect.anything(), "Not deleted. Try again."]); cleanup();
    for (const [status, note] of [["off", null], ["failed", /Prices couldn't load/]] as const) {
      const onToggle = vi.fn();
      mShop({ lines: [namedLine("Apples"), namedLine("Milk")], prices: { status, quotes: [] }, onToggle, recordQuote: vi.fn() });
      if (note) expect(txt(note)).toBeTruthy(); tap(shopRow("Apples"));
      expect([onToggle.mock.calls.length, screen.queryByRole("group", { name: /Price for/ }), Boolean(btn(/Produce · done/))])
        .toEqual([1, null, true]);
      if (status === "off") expect(txt(/1 of 2 in cart/)).toBeTruthy(); cleanup();
    }
    mShop({ lines: [namedLine("Apples"), namedLine("Spinach")], recordQuote: vi.fn() });
    tap(shopRow("Apples")); expect(screen.getByRole("group", { name: "Price for Apples" })).toBeTruthy();
    tap(shopRow("Apples")); expect(screen.queryByRole("group", { name: "Price for Apples" })).toBeNull(); cleanup();
    mShop({ lines: [namedLine("Apples"), namedLine("Milk")], recordQuote: vi.fn() });
    tap(shopRow("Apples")); expect(qBtn(/Produce · done/)).toBeNull(); clickBtn("Skip"); expect(btn(/Produce · done/)).toBeTruthy();
    cleanup();
    const recOk = vi.fn(async (i: QuoteInput) => mkQuote({ key: i.key, basis: i.basis, amount: i.amount, quantity: i.quantity,
      unit: i.unit, currency: i.currency }));
    mApples({ recordQuote: recOk }); tap(shopRow("Apples")); await act(async () => { clickBtn("Save"); });
    expect([recOk.mock.calls.length, Boolean(txt(/Type the price you paid/))]).toEqual([0, true]);
    fill("Price (USD)", "2,49"); await act(async () => { clickBtn("Save"); });
    expect(recOk).toHaveBeenCalledWith(expect.objectContaining({
      key: "name:apples", name: "Apples", amount: 2.49, quantity: 1, unit: "each", basis: "each", currency: "USD", storeId: null,
    }));
    expect(screen.queryByRole("group", { name: "Price for Apples" })).toBeNull(); cleanup();
    const recFail = vi.fn(async (_i: QuoteInput): Promise<PriceBookQuote> => { throw new Error("Not saved"); });
    mApples({ recordQuote: recFail }); tap(shopRow("Apples")); fill("Price (USD)", "3");
    await act(async () => { clickBtn("Save"); });
    expect([txt("Not saved"), lbl("Price (USD)").value, shopRow("Apples").getAttribute("aria-checked")])
      .toEqual([expect.anything(), "3", "true"]);
    await act(async () => { clickBtn("Retry"); }); const [r1, r2] = recFail.mock.calls.map(([i]) => i.requestId);
    fill("Price (USD)", "4"); await act(async () => { clickBtn("Retry"); });
    expect([r2 === r1, recFail.mock.calls[2][0].requestId !== r1]).toEqual([true, true]); cleanup();
    const setCur = vi.fn(async () => undefined); mApples({ period: periodFixture({ currency: null }), setCurrency: setCur });
    tap(shopRow("Apples")); fill("Currency for this list", "eur"); await act(async () => { clickBtn("Save currency"); });
    expect(setCur).toHaveBeenCalledWith("EUR"); cleanup();
    const onT = vi.fn();
    const pWin = vi.fn(async (_w: { id: string }, _p: { checked?: boolean }) => undefined);
    const plan = namedLine("Oats", { origin: "plan", category: "core" });
    mShop({ lines: [plan], onToggle: onT, patchWindow: pWin, recordQuote: vi.fn(),
      windows: [mkWindow("w1", "2026-12-01", "2026-12-07", { periodId: "period-1", lineId: plan.id }),
        mkWindow("w2", "2026-12-08", "2026-12-14", { periodId: "period-1", lineId: plan.id })] });
    await act(async () => { tap(shopRow("Oats")); });
    expect([onT.mock.calls.length, pWin.mock.calls[0][0].id, pWin.mock.calls[0][1]]).toEqual([0, "w2", { checked: true }]);
  });
});

describe("rule marks across UI components", () => {
  const blocked: RuleMark = { verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." };
  const unknown: RuleMark = { verdict: "unknown", reason: "We couldn't check Granola against your food rules." };
  const pb = (over = {}) => mkLine({ name: "Peanut butter", ruleMark: null, ...over });
  const rRow = (ruleMark: RuleMark | null) => render(<ul><ShoppingRow line={pb({ ruleMark,
    note: "smooth" })} checked={false} onToggle={vi.fn()} /></ul>);

  it("renders marks on row, pantry, preview diffs, window card, picker merge, copy text, and today card", async () => {
    const rb = rRow(blocked); const bRow = chk(`Peanut butter, to buy. Off your rules: ${blocked.reason}`);
    expect([within(bRow).getByText("Off your rules"), within(bRow).getByText("smooth"),
      bRow.getAttribute("aria-describedby")]).toBeTruthy();
    expect([...rb.container.querySelectorAll(".sr-only")].filter((e) => !bRow.contains(e)).map((e) => e.textContent))
      .not.toContain(`Off your rules: ${blocked.reason}`);
    clickBtn("Details for Peanut butter"); expect(txt(blocked.reason)).toBeTruthy(); cleanup();
    rRow(unknown); const uRow = chk(`Peanut butter, to buy. Check: ${unknown.reason}`);
    expect([within(uRow).getByText("Check"), uRow.querySelector("[data-rule-mark='unknown']")?.getAttribute("title")])
      .toEqual([expect.anything(), unknown.reason]); cleanup();
    const rp = rRow(null);
    expect([rp.container.querySelector("[data-rule-mark]"), chk("Peanut butter, to buy").getAttribute("aria-describedby")])
      .toEqual([null, null]); cleanup();
    rv({ pantry: [mkPantry({ ruleMark: blocked }), mkPantry({ id: "i2", name: "Rice", ruleMark: null })] }); clickTab("Pantry");
    const mkd = btn("Remove Peanut butter from Have already").closest("li")!;
    const clr = btn("Remove Rice from Have already").closest("li")!;
    expect([within(mkd).getByText("Off your rules"), within(mkd).getByText(blocked.reason),
      clr.querySelector("[data-rule-mark]")]).toBeTruthy(); cleanup();
    const base = { origin: "plan" as const, category: "core" as const, needGrams: 100, buyGrams: 100 };
    const pv = (cur: ShoppingLine[], next: ShoppingLine[]) =>
      render(<ShoppingPreview current={cur} preview={emptyPv({ lines: next }) as never} onAccepted={vi.fn()} onCancel={vi.fn()} />);
    pv([pb({ ...base, id: "c1", name: "Granola", identity: ID1 })], [
      pb({ ...base, id: "c1", name: "Granola", identity: ID1, needGrams: 200, buyGrams: 200, ruleMark: unknown }),
      pb({ ...base, id: "n1", identity: { ...ID1, foodRefId: "f2" }, needGrams: 50, buyGrams: 50, ruleMark: blocked }),
      pb({ ...base, id: "n2", name: "Rice", identity: { ...ID1, foodRefId: "f3" }, needGrams: 50, buyGrams: 50 })]);
    expect([txt(blocked.reason), txt(unknown.reason), screen.getAllByText("Off your rules").length, screen.getAllByText("Check").length])
      .toEqual([expect.anything(), expect.anything(), 1, 1]); cleanup();
    pv([pb({ ...base, id: "c1", name: "Granola", identity: ID1 }), pb({ ...base, id: "c2", name: "Rice", identity: { ...ID1,
      foodRefId: "f3" }, ruleMark: unknown })],
      [pb({ ...base, id: "c1", name: "Granola", identity: ID1, ruleMark: blocked }), pb({ ...base, id: "c2", name: "Rice",
        identity: { ...ID1, foodRefId: "f3" } })]);
    const ch = screen.getByRole("heading", { name: "Changed" }).parentElement!;
    expect([txt("Change 2"), within(ch).getByText(blocked.reason),
      within(ch).getByText(/Rice · 100 g to buy · no longer marked against your food rules/)]).toBeTruthy();
    expect(within(ch).getByText(/Granola · 100 g to buy/).textContent).not.toContain("→"); cleanup();
    const same = pb({ ...base, identity: ID1, ruleMark: blocked }); pv([same], [{ ...same }]); expect(txt("Change 0")).toBeTruthy();
    cleanup();
    render(<ShoppingPurchaseWindowCard line={pb({ ruleMark: blocked })} onPatch={vi.fn()}
      window={mkWindow("w1", "2026-10-01", "2026-10-07", { confirmedStockGrams: null, buyGrams: 100 })} />);
    expect([txt("Off your rules"), txt(blocked.reason)]).toBeTruthy(); cleanup();
    render(<ShoppingIngredientPicker selected={[]} onChange={vi.fn()} lines={[pb({ name: "Granola", identity: ID1, ruleMark: unknown })]}
      pantry={[mkPantry({ identity: { ...ID1, foodRefId: "f9" }, ruleMark: blocked })]} />);
    expect([txt("Check"), txt("Off your rules")]).toBeTruthy(); cleanup();
    render(<ShoppingIngredientPicker selected={[]} onChange={vi.fn()} lines={[pb({ name: "Granola", identity: ID1, ruleMark: null })]}
      pantry={[mkPantry({ name: "Granola, honey", identity: ID1, ruleMark: blocked })]} />);
    expect(txt("Off your rules")).toBeTruthy(); cleanup();
    const open = listAsText("This week", [pb({ ruleMark: blocked }), pb({ id: "l2", name: "Eggs" })]);
    expect(open).toContain(`(Off your rules: ${blocked.reason})`); expect(open).toMatch(/☐ Eggs(?! \()/);
    const done = listAsText("This week", [pb({ checked: true, ruleMark: unknown }), pb({ id: "l2", name: "Eggs", checked: true })]);
    expect(done).toContain(`☑ Peanut butter (Check: ${unknown.reason})`); expect(done).toMatch(/☑ Eggs$/);
    expect([listRuleMark([pb()]), listRuleMark([pb({ ruleMark: unknown }), pb()]),
      listRuleMark([pb({ ruleMark: unknown }), pb({ ruleMark: blocked })]), listRuleMark([pb({ ruleMark: unknown }),
        pb({ ruleMark: unknown })]),
      listRuleMark([pb({ ruleMark: blocked }), pb({ ruleMark: blocked })])])
      .toEqual([null, unknown, { verdict: "blocked", reason: "1 item off your food rules, 1 item to check." },
        { verdict: "unknown", reason: "2 items to check." }, { verdict: "blocked", reason: "2 items off your food rules." }]);
    markAccountReady(bindAccount(TEST_USER));
    const cov = { id: "p1", startDate: "2026-09-30", endDate: "2026-10-06", revision: 1 };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.startsWith("/api/shopping/periods/p1")
      ? jsonRes({ period: cov, lines: [{ id: "a", name: "Peanut butter", checked: false, ruleMark: blocked },
        { id: "b", name: "Eggs", checked: false, ruleMark: { verdict: "nope" } }] }) : jsonRes({ periods: [cov] })));
    render(<ShoppingTodayCard enabled today="2026-10-02" />); expect(await fTxt("2 to buy")).toBeTruthy();
    expect(txt("Off your rules").closest("[data-rule-mark]")?.getAttribute("title")).toBe(blocked.reason);
    expect(screen.getAllByText(blocked.reason).some((el) => !el.classList.contains("sr-only"))).toBe(true);
  });
  it("Confirm stock starts from what the pantry holds, not from the part this list uses", async () => {
    const actions = viewActions(); const line = mkPlanLine({ needGrams: 300, confirmedStockGrams: 300, buyGrams: 0 });
    const view = (pantry: PantryItem[]) => <ShoppingView period={PERIOD} lines={[line]} pantry={pantry} initialDraft={DRAFT} actions={actions} />;
    const v = render(view([mkPantry({ confirmedGrams: 1000 })])); clickBtn("Details for Beans");
    expect(lbl("Have already (grams)").value).toBe("1000"); clickBtn("Confirm stock");
    await waitFor(() => expect(actions.confirmPantry).toHaveBeenCalledWith(line, 1000));
    v.rerender(view([mkPantry({ confirmedGrams: 800, revision: 2 })])); expect(lbl("Have already (grams)").value).toBe("800");
    v.rerender(view([])); expect([lbl("Have already (grams)").value, btn("Confirm stock").disabled]).toEqual(["", true]);
  });
});
