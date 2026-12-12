// @vitest-environment jsdom
/**
 * Shop by store (Phase 20 2a, S8, spec D5): the "By aisle / By store" toggle, one group per saved
 * store in name order walked in that store's order, "No store" last, a line's Store select, and
 * ids that carry the store so one aisle in two stores is two anchors.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import StoreGroups, { domSafe } from "@/components/shopping/StoreGroups";
import ShoppingList, { type ShoppingListActions, type ShopConfig } from "@/components/ShoppingList";
import { groupByStore, storeOfLine } from "@/lib/shopping/by-store";
import type { Aisle } from "@/lib/foods/aisle";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { period } from "./fixture";

afterEach(cleanup);

const AISLE: Record<string, Aisle> = { Apples: "produce", Milk: "dairy_eggs", Peas: "frozen", Oats: "grains", Eggs: "dairy_eggs" };
const line = (name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: `l-${name}`, periodId: "period-1", origin: "manual", name, identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
  revision: 1, ...over,
});
const store = (placeId: string, name: string, over: Partial<SavedStore> = {}): SavedStore => ({ placeId, name,
  lat: null, lon: null, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1, ...over });
const shop = (stores: readonly SavedStore[]): ShopConfig => ({ windows: [], prices: { status: "ready", quotes: [] },
  period: period(), readComplete: true, stores, today: "2026-12-10", recordQuote: vi.fn(), removeQuote: vi.fn(),
  setCurrency: vi.fn() } as unknown as ShopConfig);
const actions = (over: Partial<ShoppingListActions> = {}): ShoppingListActions => ({ setChecked: vi.fn(async () => {}),
  removeLine: vi.fn(async () => {}), patchLine: vi.fn(async () => {}), confirmPantry: vi.fn(async () => {}), ...over });
const render_ = (lines: ShoppingLine[], stores: readonly SavedStore[], a = actions(), withOverrides = true) =>
  render(<ShoppingList title="This week" lines={lines} actions={a} shop={shop(stores)}
    overrides={withOverrides ? new Map(Object.entries(AISLE).map(([name, aisle]) => [normalizedNameKey(name), aisle])) : undefined} />);
const byStore = () => fireEvent.click(screen.getByRole("tab", { name: "By store" }));
const headings = (level: number) => screen.getAllByRole("heading", { level }).map((h) => h.textContent);

const ALDER = store("osm:node/1", "Alder Market", { aisleOrder: ["frozen"] });
const BIRCH = store("osm:node/2", "Birch Grocer");

describe("the layout toggle", () => {
  it("is offered only while a store is saved, and starts By aisle", () => {
    const view = render_([line("Apples")], []);
    expect(screen.queryByRole("tab", { name: "By store" })).toBeNull();
    view.unmount();
    render_([line("Apples")], [ALDER]);
    expect(screen.getByRole("tab", { name: "By aisle" }).getAttribute("aria-selected")).toBe("true");
    expect(headings(3)).toEqual(["Produce"]);
  });

  it("falls back to By aisle when the last saved store goes", () => {
    const view = render(<ShoppingList title="This week" lines={[line("Apples", { storePlaceId: ALDER.placeId })]}
      actions={actions()} shop={shop([ALDER])} />);
    byStore();
    expect(headings(3)).toEqual(["Alder Market"]);
    view.rerender(<ShoppingList title="This week" lines={[line("Apples", { storePlaceId: ALDER.placeId })]}
      actions={actions()} shop={shop([])} />);
    expect(screen.queryByRole("tab", { name: "By store" })).toBeNull();
    expect(headings(3)).toEqual(["Other"]);
  });
});

describe("By store", () => {
  const lines = [line("Apples", { storePlaceId: BIRCH.placeId }), line("Peas", { storePlaceId: ALDER.placeId }),
    line("Milk", { storePlaceId: ALDER.placeId }), line("Oats")];

  it("groups per store in name order, each in its own walk order, then No store", () => {
    render_(lines, [BIRCH, ALDER]);
    byStore();
    expect(headings(3)).toEqual(["Alder Market", "Birch Grocer", "No store"]);
    // Alder walks frozen first; Birch and No store use the default order.
    expect(headings(4)).toEqual(["Frozen", "Dairy and eggs", "Produce", "Grains, pasta and cereal"]);
    const alder = screen.getByRole("region", { name: "Alder Market" });
    expect(within(alder).getAllByRole("checkbox").map((box) => box.getAttribute("aria-label")?.split(",")[0]))
      .toEqual(["Peas", "Milk"]);
  });

  it("leaves out a store with no open lines and shows no empty No store group", () => {
    render_([line("Peas", { storePlaceId: ALDER.placeId })], [ALDER, BIRCH]);
    byStore();
    expect(headings(3)).toEqual(["Alder Market"]);
  });

  it("reads a line whose store is not saved any more as No store", () => {
    render_([line("Oats", { storePlaceId: "osm:node/gone" })], [ALDER]);
    byStore();
    expect(headings(3)).toEqual(["No store"]);
  });

  it("keys section ids by store, so the same aisle in two stores is two anchors", () => {
    render_([line("Milk", { storePlaceId: ALDER.placeId }), line("Eggs", { storePlaceId: BIRCH.placeId })], [ALDER, BIRCH]);
    byStore();
    const ids = [...document.querySelectorAll("section[id]")].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    const dairy = ids.filter((id) => id.endsWith("-dairy_eggs"));
    expect(dairy).toHaveLength(2);
    expect(dairy[0]).not.toBe(dairy[1]);
    // The jump chips name the stores and scroll to a store's own anchor.
    const chip = within(screen.getByRole("navigation", { name: "Jump to a section" })).getByText(/Birch Grocer 1/);
    const scroll = vi.fn();
    const target = document.querySelector<HTMLElement>('section[id][aria-label="Birch Grocer"]')!;
    target.scrollIntoView = scroll;
    fireEvent.click(chip);
    expect(scroll).toHaveBeenCalled();
  });

  it("moves back to By aisle with every line in its section", () => {
    render_(lines, [BIRCH, ALDER]);
    byStore();
    fireEvent.click(screen.getByRole("tab", { name: "By aisle" }));
    expect(headings(3)).toEqual(["Produce", "Dairy and eggs", "Grains, pasta and cereal", "Frozen"]);
  });
});

describe("a line's Store select", () => {
  async function pick(name: string, option: string) {
    fireEvent.click(screen.getByRole("button", { name: `Details for ${name}` }));
    fireEvent.click(screen.getByRole("combobox", { name: `Store for ${name}` }));
    await act(async () => { fireEvent.click(screen.getByRole("option", { name: option })); });
  }

  it("lists the saved stores and No store, and saves the choice as storePlaceId", async () => {
    const a = actions();
    render_([line("Apples")], [ALDER, BIRCH], a);
    fireEvent.click(screen.getByRole("button", { name: "Details for Apples" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Store for Apples" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent?.replace(/\s+/g, " ").trim()))
      .toEqual(["No store", "Alder Market", "Birch Grocer"]);
    await act(async () => { fireEvent.click(screen.getByRole("option", { name: "Birch Grocer" })); });
    expect(a.patchLine).toHaveBeenCalledWith(expect.objectContaining({ name: "Apples" }), { storePlaceId: BIRCH.placeId });
  });

  it("clears the store with No store", async () => {
    const a = actions();
    render_([line("Apples", { storePlaceId: BIRCH.placeId })], [BIRCH], a);
    await pick("Apples", "No store");
    expect(a.patchLine).toHaveBeenCalledWith(expect.anything(), { storePlaceId: null });
  });

  it("says why a store did not save", async () => {
    const a = actions({ patchLine: vi.fn(async () => { throw new Error("That store is not one of your saved stores."); }) });
    render_([line("Apples")], [BIRCH], a);
    await pick("Apples", "Birch Grocer");
    expect(screen.getByText("That store is not one of your saved stores.")).toBeTruthy();
  });

  it("is not there with no saved store", () => {
    render_([line("Apples")], []);
    fireEvent.click(screen.getByRole("button", { name: "Details for Apples" }));
    expect(screen.queryByRole("combobox", { name: "Store for Apples" })).toBeNull();
  });
});

describe("groupByStore", () => {
  it("is empty for no lines and never mutates its input", () => {
    expect(groupByStore([], [ALDER], () => "other")).toEqual([]);
    const input = [line("Peas", { storePlaceId: ALDER.placeId })];
    const copy = JSON.stringify(input);
    groupByStore(input, [ALDER], () => "frozen");
    expect(JSON.stringify(input)).toBe(copy);
  });

  it("matches a line to a store by id only", () => {
    expect(storeOfLine({ storePlaceId: ALDER.placeId }, [ALDER])).toBe(ALDER);
    expect(storeOfLine({ storePlaceId: null }, [ALDER])).toBeNull();
    expect(storeOfLine({}, [ALDER])).toBeNull();
    expect(storeOfLine({ storePlaceId: "x" }, [ALDER])).toBeNull();
  });
});

describe("anchors by store", () => {
  const ids = () => [...document.querySelectorAll("[id]")].map((el) => el.id);

  it("never gives two groups one anchor, whatever the place ids are", () => {
    // A real store may be called "none", "a" or "a-produce"; ids are free text.
    const odd = [store("none", "Store None"), store("a", "Store A"), store("a-produce", "Store A-Produce"),
      store("a_produce", "Store A_Produce"), store("a b", "Store AB"), store("a.b", "Store A.B")];
    const items = [...odd.map((row) => line(`Apples ${row.placeId}`, { storePlaceId: row.placeId })),
      line("Apples loose")];
    const groups = groupByStore(items, odd, () => "produce");
    expect(new Set(groups.map((group) => group.key)).size).toBe(groups.length);
    render(<StoreGroups groups={groups} idPrefix="t" row={(item) => <li key={item.id}>{item.name}</li>} />);
    const all = ids();
    expect(all.length).toBeGreaterThan(odd.length);
    expect(new Set(all).size).toBe(all.length);
    // The no-store group is its own: the store called "none" does not share its anchor.
    expect(groups.at(-1)?.store).toBeNull();
    expect(groups.filter((group) => group.store?.placeId === "none")).toHaveLength(1);
  });

  it("encodes text one way only", () => {
    const samples = ["a", "a-produce", "a_produce", "a b", "a.b", "a/b", "é", "a_20_b", "_", ""];
    expect(new Set(samples.map(domSafe)).size).toBe(samples.length);
    expect(samples.map(domSafe).every((part) => /^[a-zA-Z0-9_]*$/.test(part))).toBe(true);
  });

  it("jumps from a chip to the group it names, for the no-store group and a store called none", () => {
    const odd = [store("none", "Store None")];
    const groups = groupByStore([line("Apples", { storePlaceId: "none" }), line("Peas")], odd, () => "produce");
    const scrolled: string[] = [];
    window.HTMLElement.prototype.scrollIntoView = function scroll(this: HTMLElement) { scrolled.push(this.getAttribute("aria-label") ?? ""); };
    render(<StoreGroups groups={groups} idPrefix="t" row={(item) => <li key={item.id}>{item.name}</li>} />);
    fireEvent.click(screen.getByRole("button", { name: /^No store/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Store None/ }));
    expect(scrolled).toEqual(["No store", "Store None"]);
  });
});
