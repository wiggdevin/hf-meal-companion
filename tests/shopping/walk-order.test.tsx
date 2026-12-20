// @vitest-environment jsdom
/** Per-store walk order in Shop mode (Phase 20 2a, S7, spec D4). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Aisle } from "@/lib/foods/aisle";
import type { QuoteInput } from "@/lib/shopping/price-book-client";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { StoreRequestFailed, type StoreOp } from "@/lib/shopping/stores-client";
import {
  cbx, chooseStore, clickBtn, dlg, fill, flush, held, mkStore, mkWindow,
  namedLine, qBtn, qCbx, qTxt, ShopHarness, shopRow, tap, txt,
} from "./_s3_ui";

afterEach(cleanup);
const AISLE: Record<string, Aisle> = {
  Apples: "produce", Milk: "dairy_eggs", Oats: "grains", Peas: "frozen", Soda: "drinks", Fries: "frozen",
};
const LINES = ["Apples", "Milk", "Oats", "Peas", "Soda", "Fries"].map((n) => namedLine(n));
const names = () => [...document.querySelectorAll("section[aria-label] h3")].map((h) => h.textContent);
const menu = () => cbx("Store you're shopping at").textContent;
const SUG_AT = "2026-12-09T10:00:00.000Z";
const SUG_ORDER = ["frozen", "dairy_eggs", "produce"] as const;
const alder = (over: Partial<SavedStore> = {}) => mkStore("a", "Alder Market", over);
const birch = () => mkStore("b", "Birch Grocer");
const mount = (p: Partial<Parameters<typeof ShopHarness>[0]> & { stores: readonly SavedStore[] }) =>
  render(<ShopHarness lines={LINES} aisles={AISLE} {...p} />);
const openOrder = async (s: SavedStore, editStore: (c: StoreOp) => Promise<SavedStore>) => {
  const v = mount({ stores: [s], editStore }); chooseStore("Alder Market");
  clickBtn(/Section order/); await flush(); return v;
};
const exit = () => act(async () => { clickBtn("Exit"); });

describe("Shop mode walk order", () => {
  it("shows menu only with saved stores, tracks by id, records quotes, and holds order mid-trip", async () => {
    const a = alder({ aisleOrder: ["grains"] }); const b = birch();
    const v1 = mount({ stores: [a, b] }); chooseStore("Birch Grocer"); expect(menu()).toContain("Birch Grocer");
    v1.rerender(<ShopHarness lines={LINES} aisles={AISLE} stores={[b, a]} />); expect(menu()).toContain("Birch Grocer");
    v1.rerender(<ShopHarness lines={LINES} aisles={AISLE} stores={[]} />); expect(qCbx("Store you're shopping at")).toBeNull();
    cleanup();
    const rec = vi.fn(async (_i: QuoteInput) => ({}) as PriceBookQuote);
    mount({ stores: [mkStore("osm:node/9", "Alder Market")], recordQuote: rec });
    chooseStore("Alder Market"); tap(shopRow("Apples")); fill("Price (USD)", "2");
    await act(async () => { clickBtn(/^Save/); });
    expect(rec).toHaveBeenCalledWith(expect.objectContaining({ storeId: "osm:node/9", storeName: "Alder Market" }));
    cleanup();
    const s = alder({ aisleOrder: ["frozen", "grains"] }); const v2 = mount({ stores: [s] });
    const before = names();
    expect(before).toEqual(["Produce", "Dairy and eggs", "Grains, pasta and cereal", "Drinks", "Frozen"]);
    chooseStore("Alder Market"); const first = names();
    expect(first).toEqual(["Frozen", "Grains, pasta and cereal", "Produce", "Dairy and eggs", "Drinks"]);
    expect([...first].sort()).toEqual([...before].sort());
    tap(shopRow("Peas")); tap(shopRow("Oats"));
    v2.rerender(<ShopHarness lines={LINES} aisles={AISLE} stores={[{ ...s, aisleOrder: ["drinks"], rev: 2 }]} />);
    expect(screen.getAllByText(/ · done$/).map((e) => e.textContent)).toEqual(["Grains, pasta and cereal · done"]);
    expect(names()).toEqual(["Frozen", "Produce", "Dairy and eggs", "Drinks"]);
  });
  it("keeps trip on re-choice, resets on removal, and ignores stale Use answer", async () => {
    const a = alder({ aisleOrder: ["frozen", "grains"] }); const edit = vi.fn(async () => a);
    const v1 = mount({ stores: [a], editStore: edit }); chooseStore("Alder Market");
    tap(shopRow("Peas")); tap(shopRow("Milk"));
    v1.rerender(<ShopHarness lines={LINES} aisles={AISLE} stores={[{ ...a, aisleOrder: ["drinks"], rev: 2 }]} editStore={edit} />);
    chooseStore("Alder Market"); expect(names()[0]).toBe("Frozen");
    tap(shopRow("Apples")); await exit();
    expect(edit).toHaveBeenCalledWith({ op: "suggest", placeId: "a", order: [...SUG_ORDER] }); cleanup();
    const rem = mount({ stores: [a] }); const today = names();
    chooseStore("Alder Market"); expect(names()[0]).toBe("Frozen");
    rem.rerender(<ShopHarness lines={LINES} aisles={AISLE} stores={[]} />); expect(names()).toEqual(today);
    rem.rerender(<ShopHarness lines={LINES} aisles={AISLE} stores={[a]} />);
    expect([menu(), names()]).toEqual([expect.stringContaining("No store"), today]); cleanup();
    const sug = alder({ suggestedOrder: [...SUG_ORDER], suggestedAt: SUG_AT }); const ans = held<SavedStore>();
    mount({ stores: [sug, birch()], editStore: vi.fn(() => ans.promise) });
    chooseStore("Alder Market"); await act(async () => { clickBtn("Use"); });
    chooseStore("Birch Grocer"); const bNames = names();
    await act(async () => { ans.resolve({ ...sug, aisleOrder: [...SUG_ORDER], rev: 2 }); });
    expect(names()).toEqual(bNames); chooseStore("Alder Market");
    expect(names().slice(0, 3)).not.toEqual(["Frozen", "Dairy and eggs", "Produce"]);
  });
  it("suggests 3+ sections on Exit/Escape (incl. window tick) and skips <3/no-store/no-edit/switch", async () => {
    const edit = vi.fn(async (_op: StoreOp) => alder()); const onExit = vi.fn();
    mount({ stores: [alder()], editStore: edit, onExit }); chooseStore("Alder Market");
    for (const n of ["Peas", "Milk", "Fries", "Apples"]) tap(shopRow(n));
    expect(edit).not.toHaveBeenCalled(); await exit();
    expect([edit.mock.calls[0][0], onExit.mock.calls.length])
      .toEqual([{ op: "suggest", placeId: "a", order: [...SUG_ORDER] }, 1]); cleanup();
    const editWin = vi.fn(async () => alder()); const plan = namedLine("Oats", { origin: "plan", category: "core" });
    const win = mkWindow("w1", "2026-12-08", "2026-12-14", { periodId: "period-1", lineId: plan.id });
    mount({ stores: [alder()], editStore: editWin, lines: [plan, namedLine("Milk"), namedLine("Peas")],
      windows: [win], patchWindow: vi.fn(async () => undefined) });
    chooseStore("Alder Market"); await act(async () => { tap(shopRow("Oats")); });
    tap(shopRow("Milk")); tap(shopRow("Peas"));
    await act(async () => { fireEvent.keyDown(dlg("Shop mode"), { key: "Escape" }); });
    expect(editWin).toHaveBeenCalledWith({ op: "suggest", placeId: "a", order: ["grains", "dairy_eggs", "frozen"] });
    cleanup();
    const skip = vi.fn(async () => alder());
    const v1 = mount({ stores: [alder()], editStore: skip }); chooseStore("Alder Market");
    tap(shopRow("Peas")); tap(shopRow("Milk")); clickBtn("Exit"); v1.unmount();
    const v2 = mount({ stores: [alder()], editStore: skip });
    for (const n of ["Peas", "Milk", "Apples"]) tap(shopRow(n)); clickBtn("Exit"); v2.unmount();
    const v3 = mount({ stores: [alder()] }); chooseStore("Alder Market");
    for (const n of ["Peas", "Milk", "Apples"]) tap(shopRow(n)); clickBtn("Exit"); v3.unmount();
    mount({ stores: [alder(), birch()], editStore: skip }); chooseStore("Alder Market");
    tap(shopRow("Peas")); tap(shopRow("Milk")); chooseStore("Birch Grocer");
    tap(shopRow("Apples")); clickBtn("Exit"); expect(skip).not.toHaveBeenCalled();
  });
  it("offers/accepts/dismisses suggestions, skips identical, says when another device changed the store, " +
    "moves sections with up and down buttons, and resets to the default order", async () => {
    const sug = alder({ suggestedOrder: [...SUG_ORDER], suggestedAt: SUG_AT });
    const use = vi.fn(async (op: StoreOp) => op.op === "accept_suggestion" ? { ...sug, aisleOrder: [...SUG_ORDER], rev: 2 } : sug);
    mount({ stores: [sug], editStore: use }); expect(qTxt("Use the order from your last trip?")).toBeNull();
    const today = names(); chooseStore("Alder Market");
    expect([txt("Use the order from your last trip?"), names()]).toEqual([expect.anything(), today]);
    await act(async () => { clickBtn("Use"); });
    expect(use).toHaveBeenCalledWith({ op: "accept_suggestion", placeId: "a", suggestedAt: SUG_AT });
    expect(names().slice(0, 3)).toEqual(["Frozen", "Dairy and eggs", "Produce"]); cleanup();
    const keep = vi.fn(async (_op: StoreOp) => sug); mount({ stores: [sug], editStore: keep }); const def = names();
    chooseStore("Alder Market"); await act(async () => { clickBtn("Keep mine"); });
    expect([keep.mock.calls[0][0], names()])
      .toEqual([{ op: "dismiss_suggestion", placeId: "a", suggestedAt: SUG_AT }, def]); cleanup();
    mount({ stores: [{ ...sug, aisleOrder: [...SUG_ORDER] }], editStore: vi.fn() });
    chooseStore("Alder Market"); expect(qTxt("Use the order from your last trip?")).toBeNull(); cleanup();
    const staleSug = new StoreRequestFailed("That suggestion is no longer current.", 409, "stale_suggestion");
    mount({ stores: [sug], editStore: vi.fn(async () => { throw staleSug; }) });
    chooseStore("Alder Market"); await act(async () => { clickBtn("Use"); });
    expect(screen.getByRole("alert").textContent).toContain("no longer current"); cleanup();
    mount({ stores: [alder()], editStore: vi.fn() }); expect(qBtn(/Section order/)).toBeNull(); cleanup();
    const a = alder({ rev: 4 });
    const editOrd = vi.fn(async (op: StoreOp) => op.op === "set_order" ? { ...a, aisleOrder: op.order as Aisle[], rev: 5 } : a);
    await openOrder(a, editOrd); clickBtn("Move Frozen up"); clickBtn("Move Frozen up");
    await act(async () => { clickBtn("Save order"); });
    const sent = editOrd.mock.calls[0][0] as Extract<StoreOp, { op: "set_order" }>;
    expect([sent.op, sent.placeId, sent.rev, sent.order?.length, sent.order?.indexOf("frozen")])
      .toEqual(["set_order", "a", 4, 12, 7]);
    expect(names().indexOf("Frozen")).toBeLessThan(names().indexOf("Drinks")); cleanup();
    const b = alder({ aisleOrder: ["frozen"], rev: 2 }); const reset = vi.fn(async () => ({ ...b, aisleOrder: null, rev: 3 }));
    await openOrder(b, reset); await act(async () => { clickBtn("Reset to default"); });
    expect(reset).toHaveBeenCalledWith({ op: "set_order", placeId: "a", order: null, rev: 2 }); cleanup();
    const c = alder({ rev: 1 });
    const staleErr = new StoreRequestFailed("This store changed on another device. Check its order and save again.", 409, "stale_store");
    const vStale = await openOrder(c, vi.fn(async () => { throw staleErr; }));
    clickBtn("Move Frozen up"); await act(async () => { clickBtn("Save order"); });
    expect(screen.getByRole("alert").textContent).toContain("changed on another device");
    vStale.rerender(<ShopHarness lines={LINES} aisles={AISLE} stores={[{ ...c, aisleOrder: ["drinks", "frozen"], rev: 2 }]}
      editStore={vi.fn()} />);
    const sec = screen.getByRole("heading", { name: "Section order" }).closest(".disclosure") as HTMLElement;
    expect(within(sec).getAllByRole("listitem")[0].textContent).toContain("Drinks");
  });
});
