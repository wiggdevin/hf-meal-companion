// @vitest-environment jsdom
/** Lane 1 stage 2: fluid shopping UX across ShoppingList, ShopMode, PriceRow, and PickList. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ShoppingList from "@/components/ShoppingList";
import PriceRow from "@/components/shopping/PriceRow";
import PickList from "@/components/shopping/PickList";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Aisle } from "@/lib/foods/aisle";
import type { ShoppingLine } from "@/lib/shopping/types";
import {
  bindReady, btn, chk, clickBtn, fBtn, fill, fTxt, held, lbl, listActions,
  namedLine, qTxt, rgn, ShopHarness, shopRow, tap, txt,
} from "./_s3_ui";

const mocks = vi.hoisted(() => ({ loadTaste: vi.fn(), listFavorites: vi.fn() }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: () => Promise.reject(new Error("offline")) }));
vi.mock("@/lib/foods/taste-client", () => ({ loadTaste: mocks.loadTaste }));
vi.mock("@/lib/favorites-client", () => ({ listFavorites: mocks.listFavorites }));
vi.mock("@/components/MyFoods.favorites", () => ({
  useFoodFavorites: () => ({ isStarred: () => false, toggle: async () => {}, error: null }),
}));
beforeEach(() => { bindReady(); mocks.loadTaste.mockResolvedValue({ status: "unavailable" }); mocks.listFavorites.mockResolvedValue([]); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); mocks.loadTaste.mockReset(); mocks.listFavorites.mockReset(); });

describe("fluid shopping UX", () => {
  it("handles ShoppingList weekly-tick share, quick-add position/restore, and batch clear", async () => {
    const share = vi.fn().mockResolvedValue(undefined); vi.stubGlobal("navigator", { ...navigator, share });
    render(<ShoppingList title="Month" lines={[namedLine("Beans", { origin: "plan", category: "core" })]}
      actions={listActions()} showChecks={false} weekChecked={() => true} />);
    clickBtn("Share or copy this list"); tap(await fBtn("Share"));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect([share.mock.calls[0][0].text]).toEqual([expect.stringContaining("☑ Beans")]);
    expect(share.mock.calls[0][0].text).not.toContain("☐ Beans"); cleanup();
    const a = listActions(); const bought = namedLine("Beans", { checked: true });
    const v = render(<ShoppingList title="Week" lines={[namedLine("Beans")]} actions={a} onAddItems={vi.fn()} />);
    expect(screen.getAllByLabelText("Add something else")).toHaveLength(1);
    const reg = rgn(/Pantry|Other|Produce|Canned|Grains/);
    expect(lbl("Add something else").compareDocumentPosition(reg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    v.rerender(<ShoppingList title="Week" lines={[bought]} actions={a} onAddItems={vi.fn()} />);
    fill("Add something else", "beans"); expect(qTxt("Already on your list.")).toBeNull();
    clickBtn("Put Beans back on the list");
    await waitFor(() => expect(a.setChecked).toHaveBeenCalledWith(bought, false));
    expect(lbl("Add something else").value).toBe(""); cleanup();
    const t1 = held<void>();
    const ba = { ...listActions(), removeLines: vi.fn().mockResolvedValue([]), setChecked: vi.fn().mockReturnValueOnce(t1.promise) };
    render(<ShoppingList title="Week" lines={[namedLine("Beans"), namedLine("Rice", { checked: true })]} actions={ba} />);
    tap(chk(/Beans, to buy/)); clickBtn(/In cart/); tap(await fBtn(/Clear 2 bought items/));
    await act(async () => { await Promise.resolve(); }); expect(ba.removeLines).not.toHaveBeenCalled();
    await act(async () => { t1.resolve(); }); await waitFor(() => expect(ba.removeLines).toHaveBeenCalledTimes(1));
    expect([ba.removeLines.mock.calls[0][0].map((r: ShoppingLine) => r.name).sort(),
      vi.mocked(ba.removeLine).mock.calls.length]).toEqual([["Beans", "Rice"], 0]);
  });
  it("handles ShopMode tickError/auto-close/add/fold, PriceRow submit, and PickList race/optimism/rollback", async () => {
    const aisles: Record<string, Aisle> = { Apples: "produce", Spinach: "produce", Milk: "dairy_eggs" };
    const onAddItems = vi.fn().mockResolvedValue(undefined);
    render(<ShopHarness aisles={aisles} lines={[namedLine("Apples"), namedLine("Spinach"), namedLine("Milk"), namedLine("Rice")]}
      tickError="That tick did not save." onAddItems={onAddItems} recordQuote={vi.fn()} />);
    expect(txt("That tick did not save.")).toBeTruthy(); tap(shopRow("Apples")); tap(shopRow("Spinach"));
    expect([screen.queryByRole("group", { name: "Price for Apples" }),
      Boolean(screen.getByRole("group", { name: "Price for Spinach" }))]).toEqual([null, true]);
    fill("Price (USD)", "3.5"); tap(shopRow("Milk"));
    expect([screen.getByRole("group", { name: "Price for Spinach" }), screen.getByRole("group", { name: "Price for Milk" })]).toBeTruthy();
    fill("Add to this trip", "Soap"); clickBtn("Add");
    await waitFor(() => expect(onAddItems).toHaveBeenCalledWith(["Soap"])); cleanup();
    render(<ShopHarness aisles={aisles} lines={[namedLine("Apples"), namedLine("Milk")]} recordQuote={vi.fn()} />);
    tap(shopRow("Apples")); clickBtn("Skip"); clickBtn(/Produce · done/); clickBtn("Fold Produce");
    expect(btn(/Produce · done/)).toBeTruthy(); cleanup();
    const onSave = vi.fn();
    render(<PriceRow name="Apples" draft={{ amount: "2", quantity: "1", basis: "each", unit: "each" }}
      status="editing" currency="USD" onChange={vi.fn()} onSave={onSave} onSkip={vi.fn()} />);
    expect([btn("Save").type, btn("Skip").type]).toEqual(["submit", "button"]);
    fireEvent.submit(lbl("Price (USD)").closest("form")!); expect(onSave).toHaveBeenCalledOnce(); cleanup();
    const taste = (n: string) => ({ status: "ok", items: [{ key: n, name: n, days180: 5 }] });
    const reads: ReturnType<typeof held<unknown>>[] = [];
    mocks.loadTaste.mockImplementation(() => { const r = held<unknown>(); reads.push(r); return r.promise; });
    render(<PickList lines={[]} onAdd={vi.fn()} onRemove={vi.fn()} />);
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); }); expect(reads.length).toBeGreaterThan(1);
    await act(async () => { reads[reads.length - 1].resolve(taste("Newer food")); }); await fTxt("Newer food");
    await act(async () => { reads.slice(0, -1).forEach((r) => r.resolve(taste("Older food"))); });
    expect([qTxt("Older food"), Boolean(txt("Newer food"))]).toEqual([null, true]); cleanup();
    mocks.listFavorites.mockResolvedValue([{ kind: "food", name: "Oat milk" }, { kind: "food", name: "Tofu" }]);
    const first = held<void>(); const onAdd = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    render(<PickList lines={[]} onAdd={onAdd} onRemove={vi.fn()} />);
    tap(await fBtn("Add Oat milk to list")); tap(await fBtn("Add Tofu to list"));
    expect([onAdd.mock.calls.length, Boolean(btn("Take Oat milk off the list"))]).toEqual([2, true]);
    await act(async () => { first.resolve(); }); cleanup();
    mocks.listFavorites.mockResolvedValue([{ kind: "food", name: "Oat milk" }]);
    render(<PickList lines={[]} onAdd={vi.fn().mockRejectedValue(new Error("Did not save."))} onRemove={vi.fn()} />);
    tap(await fBtn("Add Oat milk to list"));
    expect([await fTxt("Did not save."), Boolean(btn("Add Oat milk to list"))]).toBeTruthy();
  });
});
