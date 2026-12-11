// @vitest-environment jsdom
/**
 * Per-store walk order (Phase 20 2a, S7, spec D4): the store menu shows whenever stores are saved
 * and selects by id; the chosen store's order lays out the sections and holds still through a tick
 * and a refreshed list; a trip that walked three or more sections suggests its order on exit; the
 * suggestion is offered, never applied unasked; the hand edit sends the store's revision.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import ShopMode from "@/components/shopping/ShopMode";
import type { Aisle } from "@/lib/foods/aisle";
import type { PriceBookState, QuoteInput } from "@/lib/shopping/price-book-client";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { StoreRequestFailed, type StoreOp } from "@/lib/shopping/stores-client";
import type { ShoppingLine, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { period as periodFixture } from "./fixture";

afterEach(cleanup);

const line = (name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({
  id: `l-${name}`, periodId: "period-1", origin: "manual", name, identity: null, category: "manual",
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
  revision: 1, ...over,
});
const AISLE: Record<string, Aisle> = { Apples: "produce", Milk: "dairy_eggs", Oats: "grains", Peas: "frozen", Soda: "drinks", Fries: "frozen" };
const LINES = ["Apples", "Milk", "Oats", "Peas", "Soda", "Fries"].map((name) => line(name));
const READY: PriceBookState = { status: "ready", quotes: [] };
const store = (placeId: string, name: string, over: Partial<SavedStore> = {}): SavedStore => ({ placeId, name, lat: null,
  lon: null, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1, ...over });

function Harness({ stores, editStore, lines = LINES, windows = [], patchWindow, recordQuote, onExit = () => undefined }: {
  stores: readonly SavedStore[];
  editStore?: (change: StoreOp) => Promise<SavedStore>;
  lines?: ShoppingLine[];
  windows?: ShoppingPurchaseWindow[];
  patchWindow?: (window: ShoppingPurchaseWindow, patch: { checked?: boolean }) => Promise<void>;
  recordQuote?: (input: QuoteInput) => Promise<PriceBookQuote>;
  onExit?: () => void;
}) {
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  return <ShopMode title="Dec 1 - 7" lines={lines} today="2026-12-10"
    lineChecked={(row) => ticked[row.id] ?? row.checked}
    onToggleLine={(row) => setTicked((current) => ({ ...current, [row.id]: !(current[row.id] ?? row.checked) }))}
    windows={windows} patchWindow={patchWindow} aisleFor={(row) => AISLE[row.name] ?? "other"}
    prices={READY} period={periodFixture()} readComplete stores={stores} editStore={editStore}
    recordQuote={recordQuote} onExit={onExit} />;
}
const names = () => [...document.querySelectorAll("section[aria-label] h3")].map((heading) => heading.textContent);
const row = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`^${name},`) });
function choose(name: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Store you're shopping at" }));
  fireEvent.click(screen.getByRole("option", { name }));
}
const flush = () => act(async () => { await Promise.resolve(); });

describe("the store menu", () => {
  it("shows whenever a store is saved, even with prices off, and not when none is", () => {
    const { rerender } = render(<Harness stores={[store("a", "Alder Market")]} />);
    expect(screen.getByRole("combobox", { name: "Store you're shopping at" })).toBeTruthy();
    rerender(<Harness stores={[]} />);
    expect(screen.queryByRole("combobox", { name: "Store you're shopping at" })).toBeNull();
  });

  it("selects by the store's id, so a reordered list keeps the choice", () => {
    const a = store("a", "Alder Market", { aisleOrder: ["grains"] });
    const b = store("b", "Birch Grocer");
    const { rerender } = render(<Harness stores={[a, b]} />);
    choose("Birch Grocer");
    expect(screen.getByRole("combobox", { name: "Store you're shopping at" }).textContent).toContain("Birch Grocer");
    rerender(<Harness stores={[b, a]} />);
    expect(screen.getByRole("combobox", { name: "Store you're shopping at" }).textContent).toContain("Birch Grocer");
  });

  it("records a price under the saved store's id and name, as before", async () => {
    const recordQuote = vi.fn(async (_input: QuoteInput) => ({}) as PriceBookQuote);
    render(<Harness stores={[store("osm:node/9", "Alder Market")]} recordQuote={recordQuote} />);
    choose("Alder Market");
    fireEvent.click(row("Apples"));
    fireEvent.change(screen.getByLabelText("Price (USD)"), { target: { value: "2" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Save/ })); });
    expect(recordQuote).toHaveBeenCalledWith(expect.objectContaining({ storeId: "osm:node/9", storeName: "Alder Market" }));
  });
});

describe("the walk order in use", () => {
  it("is today's order with no store, and the store's own order once one is chosen", () => {
    render(<Harness stores={[store("a", "Alder Market", { aisleOrder: ["frozen", "grains"] })]} />);
    expect(names()).toEqual(["Produce", "Dairy and eggs", "Grains, pasta and cereal", "Drinks", "Frozen"]);
    const before = names();
    choose("Alder Market");
    const after = names();
    expect(after).toEqual(["Frozen", "Grains, pasta and cereal", "Produce", "Dairy and eggs", "Drinks"]);
    expect([...after].sort()).toEqual([...before].sort());
  });

  it("keeps its order after a tick, a done section folding and a refreshed store list", () => {
    const a = store("a", "Alder Market", { aisleOrder: ["frozen", "grains"] });
    const { rerender } = render(<Harness stores={[a]} />);
    choose("Alder Market");
    const first = names();
    fireEvent.click(row("Peas"));
    fireEvent.click(row("Oats"));
    // The refreshed read changes the stored order mid-trip; the trip's order does not follow it.
    rerender(<Harness stores={[{ ...a, aisleOrder: ["drinks"], rev: 2 }]} />);
    // Oats' section is done and folded in its second place; the others keep theirs.
    expect(first).toEqual(["Frozen", "Grains, pasta and cereal", "Produce", "Dairy and eggs", "Drinks"]);
    expect(screen.getAllByText(/ · done$/).map((el) => el.textContent)).toEqual(["Grains, pasta and cereal · done"]);
    expect(names()).toEqual(["Frozen", "Produce", "Dairy and eggs", "Drinks"]);
  });
});

describe("a store chosen again, removed, or answered late", () => {
  it("choosing the store already chosen keeps the trip: the order in use and the ticks noted", async () => {
    const a = store("a", "Alder Market", { aisleOrder: ["frozen", "grains"] });
    const editStore = vi.fn(async () => a);
    const { rerender } = render(<Harness stores={[a]} editStore={editStore} />);
    choose("Alder Market");
    fireEvent.click(row("Peas"));
    fireEvent.click(row("Milk"));
    // The saved order changed elsewhere; picking the same store again must not re-read it mid-trip.
    rerender(<Harness stores={[{ ...a, aisleOrder: ["drinks"], rev: 2 }]} editStore={editStore} />);
    choose("Alder Market");
    expect(names()[0]).toBe("Frozen");
    fireEvent.click(row("Apples"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Exit" })); });
    expect(editStore).toHaveBeenCalledWith({ op: "suggest", placeId: "a", order: ["frozen", "dairy_eggs", "produce"] });
  });

  it("falls back to no store, and today's order, when the chosen store is removed", () => {
    const a = store("a", "Alder Market", { aisleOrder: ["frozen", "grains"] });
    const today = names.bind(null);
    const { rerender } = render(<Harness stores={[a]} />);
    const before = today();
    choose("Alder Market");
    expect(names()[0]).toBe("Frozen");
    rerender(<Harness stores={[]} />);
    expect(names()).toEqual(before);
    // The same store saved again is not chosen again, and its old order does not come back unasked.
    rerender(<Harness stores={[a]} />);
    expect(screen.getByRole("combobox", { name: "Store you're shopping at" }).textContent).toContain("No store");
    expect(names()).toEqual(before);
  });

  it("ignores a saved order or Use answered after another store was chosen", async () => {
    const a = store("a", "Alder Market", { rev: 1, suggestedOrder: ["frozen", "dairy_eggs", "produce"],
      suggestedAt: "2026-12-09T10:00:00.000Z" });
    const b = store("b", "Birch Grocer");
    let answer: (saved: SavedStore) => void = () => undefined;
    const editStore = vi.fn(() => new Promise<SavedStore>((resolve) => { answer = resolve; }));
    render(<Harness stores={[a, b]} editStore={editStore} />);
    choose("Alder Market");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Use" })); });
    choose("Birch Grocer");
    const birch = names();
    await act(async () => { answer({ ...a, aisleOrder: ["frozen", "dairy_eggs", "produce"], rev: 2 }); });
    // Birch's trip keeps its own (default) order; Alder's answer was made for Alder.
    expect(names()).toEqual(birch);
    choose("Alder Market");
    expect(names().slice(0, 3)).not.toEqual(["Frozen", "Dairy and eggs", "Produce"]);
  });
});

describe("noting the walk and suggesting it", () => {
  it("sends the first-tick order of three or more sections on exit, once per section", async () => {
    const editStore = vi.fn(async () => store("a", "Alder Market"));
    const onExit = vi.fn();
    render(<Harness stores={[store("a", "Alder Market")]} editStore={editStore} onExit={onExit} />);
    choose("Alder Market");
    fireEvent.click(row("Peas"));
    fireEvent.click(row("Milk"));
    fireEvent.click(row("Fries"));
    fireEvent.click(row("Apples"));
    expect(editStore).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Exit" })); });
    expect(editStore).toHaveBeenCalledWith({ op: "suggest", placeId: "a", order: ["frozen", "dairy_eggs", "produce"] });
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("sends nothing for fewer than three sections, with no store chosen, or without a way to save", async () => {
    const editStore = vi.fn(async () => store("a", "Alder Market"));
    const view = render(<Harness stores={[store("a", "Alder Market")]} editStore={editStore} />);
    choose("Alder Market");
    fireEvent.click(row("Peas"));
    fireEvent.click(row("Milk"));
    fireEvent.click(screen.getByRole("button", { name: "Exit" }));
    view.unmount();
    const none = render(<Harness stores={[store("a", "Alder Market")]} editStore={editStore} />);
    for (const name of ["Peas", "Milk", "Apples"]) fireEvent.click(row(name));
    fireEvent.click(screen.getByRole("button", { name: "Exit" }));
    none.unmount();
    render(<Harness stores={[store("a", "Alder Market")]} />);
    choose("Alder Market");
    for (const name of ["Peas", "Milk", "Apples"]) fireEvent.click(row(name));
    fireEvent.click(screen.getByRole("button", { name: "Exit" }));
    expect(editStore).not.toHaveBeenCalled();
  });

  it("counts a purchase-window tick as the section's first tick, and Escape exits like Exit", async () => {
    const editStore = vi.fn(async () => store("a", "Alder Market"));
    const plan = line("Oats", { origin: "plan", category: "core" });
    const win: ShoppingPurchaseWindow = { id: "w1", periodId: "period-1", lineId: plan.id, windowStartDate: "2026-12-08",
      windowEndDate: "2026-12-14", needGrams: 100, confirmedStockGrams: 0, buyGrams: null, checked: false, note: null, revision: 1 };
    render(<Harness stores={[store("a", "Alder Market")]} editStore={editStore} lines={[plan, line("Milk"), line("Peas")]}
      windows={[win]} patchWindow={vi.fn(async () => undefined)} />);
    choose("Alder Market");
    await act(async () => { fireEvent.click(row("Oats")); });
    fireEvent.click(row("Milk"));
    fireEvent.click(row("Peas"));
    await act(async () => { fireEvent.keyDown(screen.getByRole("dialog", { name: "Shop mode" }), { key: "Escape" }); });
    expect(editStore).toHaveBeenCalledWith({ op: "suggest", placeId: "a", order: ["grains", "dairy_eggs", "frozen"] });
  });

  it("starts a new count when another store is chosen", async () => {
    const editStore = vi.fn(async () => store("a", "Alder Market"));
    render(<Harness stores={[store("a", "Alder Market"), store("b", "Birch Grocer")]} editStore={editStore} />);
    choose("Alder Market");
    fireEvent.click(row("Peas"));
    fireEvent.click(row("Milk"));
    choose("Birch Grocer");
    fireEvent.click(row("Apples"));
    fireEvent.click(screen.getByRole("button", { name: "Exit" }));
    expect(editStore).not.toHaveBeenCalled();
  });
});

describe("the suggestion from the last trip", () => {
  const withSuggestion = store("a", "Alder Market", { suggestedOrder: ["frozen", "dairy_eggs", "produce"],
    suggestedAt: "2026-12-09T10:00:00.000Z" });

  it("is offered when the store is chosen, never applied unasked, and Use takes it", async () => {
    const editStore = vi.fn(async (change: StoreOp) => change.op === "accept_suggestion"
      ? store("a", "Alder Market", { aisleOrder: ["frozen", "dairy_eggs", "produce"], rev: 2 }) : withSuggestion);
    render(<Harness stores={[withSuggestion]} editStore={editStore} />);
    expect(screen.queryByText("Use the order from your last trip?")).toBeNull();
    const today = names();
    choose("Alder Market");
    expect(screen.getByText("Use the order from your last trip?")).toBeTruthy();
    expect(names()).toEqual(today);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Use" })); });
    expect(editStore).toHaveBeenCalledWith({ op: "accept_suggestion", placeId: "a", suggestedAt: "2026-12-09T10:00:00.000Z" });
    expect(names().slice(0, 3)).toEqual(["Frozen", "Dairy and eggs", "Produce"]);
  });

  it("Keep mine sends a dismissal and leaves the order alone", async () => {
    const editStore = vi.fn(async () => withSuggestion);
    render(<Harness stores={[withSuggestion]} editStore={editStore} />);
    const today = names();
    choose("Alder Market");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Keep mine" })); });
    expect(editStore).toHaveBeenCalledWith({ op: "dismiss_suggestion", placeId: "a", suggestedAt: "2026-12-09T10:00:00.000Z" });
    expect(names()).toEqual(today);
  });

  it("is not offered when it matches the order in use", () => {
    const same = store("a", "Alder Market", { aisleOrder: ["frozen", "dairy_eggs", "produce"],
      suggestedOrder: ["frozen", "dairy_eggs", "produce"], suggestedAt: "2026-12-09T10:00:00.000Z" });
    render(<Harness stores={[same]} editStore={vi.fn()} />);
    choose("Alder Market");
    expect(screen.queryByText("Use the order from your last trip?")).toBeNull();
  });

  it("says so when the suggestion changed on another device", async () => {
    const editStore = vi.fn(async () => { throw new StoreRequestFailed("That suggestion is no longer current.", 409, "stale_suggestion"); });
    render(<Harness stores={[withSuggestion]} editStore={editStore} />);
    choose("Alder Market");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Use" })); });
    expect(screen.getByRole("alert").textContent).toContain("no longer current");
  });
});

describe("the Section order sheet", () => {
  async function open() {
    fireEvent.click(screen.getByRole("button", { name: /Section order/ }));
    await flush();
  }

  it("moves sections with up and down buttons and saves the whole order with the store's revision", async () => {
    const a = store("a", "Alder Market", { rev: 4 });
    const editStore = vi.fn(async (change: StoreOp) => change.op === "set_order"
      ? { ...a, aisleOrder: change.order as Aisle[], rev: 5 } : a);
    render(<Harness stores={[a]} editStore={editStore} />);
    choose("Alder Market");
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Move Frozen up" }));
    fireEvent.click(screen.getByRole("button", { name: "Move Frozen up" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save order" })); });
    const sent = editStore.mock.calls[0][0] as Extract<StoreOp, { op: "set_order" }>;
    expect(sent).toMatchObject({ op: "set_order", placeId: "a", rev: 4 });
    expect(sent.order).toHaveLength(12);
    expect(sent.order!.indexOf("frozen")).toBe(7);
    // The sections on the screen follow the saved order at once.
    expect(names().indexOf("Frozen")).toBeLessThan(names().indexOf("Drinks"));
  });

  it("resets to the default order with a null order", async () => {
    const a = store("a", "Alder Market", { aisleOrder: ["frozen"], rev: 2 });
    const editStore = vi.fn(async () => ({ ...a, aisleOrder: null, rev: 3 }));
    render(<Harness stores={[a]} editStore={editStore} />);
    choose("Alder Market");
    await open();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reset to default" })); });
    expect(editStore).toHaveBeenCalledWith({ op: "set_order", placeId: "a", order: null, rev: 2 });
  });

  it("says when another device changed the store and shows the newer order", async () => {
    const a = store("a", "Alder Market", { rev: 1 });
    const editStore = vi.fn(async () => {
      throw new StoreRequestFailed("This store changed on another device. Check its order and save again.", 409, "stale_store");
    });
    const { rerender } = render(<Harness stores={[a]} editStore={editStore} />);
    choose("Alder Market");
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Move Frozen up" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save order" })); });
    expect(screen.getByRole("alert").textContent).toContain("changed on another device");
    rerender(<Harness stores={[{ ...a, aisleOrder: ["drinks", "frozen"], rev: 2 }]} editStore={editStore} />);
    const items = within(screen.getByRole("heading", { name: "Section order" }).closest(".disclosure") as HTMLElement)
      .getAllByRole("listitem");
    expect(items[0].textContent).toContain("Drinks");
  });

  it("is not there without a chosen store", () => {
    render(<Harness stores={[store("a", "Alder Market")]} editStore={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Section order/ })).toBeNull();
  });
});
