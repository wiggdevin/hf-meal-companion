// @vitest-environment jsdom
/** Share preview sheet via ShoppingList (JADOS 04a / JD-011). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ShoppingList from "@/components/ShoppingList";
import { STORE_CEDAR, STORE_HARBOR, SYNTHETIC_AS_OF, syntheticPeriod } from "../fixtures/jados-shopping/basket-fixture";
import { clickBtn, listActions, mkShop, namedLine, tap } from "./_s3_ui";

const pl = (name: string, over = {}) => namedLine(name, {
  origin: "plan", category: "core", needGrams: 500, confirmedStockGrams: 0, buyGrams: 500,
  purchaseConversionStatus: "known", ...over,
});
const openShare = async () => { clickBtn("Share or copy this list"); return screen.findByRole("dialog", { name: "Share list" }); };
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("SharePreviewSheet via ShoppingList", () => {
  it("opens a preview first, leaves out rule marks, toggles rule marks, falls back to clipboard, " +
    "handles clipboard failure, and closes on Escape", async () => {
    const share = vi.fn().mockResolvedValue(undefined); const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share, clipboard: { writeText } });
    const lines = [
      pl("Chickpeas", { buyGrams: 1000, packageGrams: 500, storePlaceId: STORE_HARBOR.placeId, note: "Private note: buy organic" }),
      pl("Peanut butter", { buyGrams: 300, storePlaceId: STORE_CEDAR.placeId,
        ruleMark: { verdict: "blocked", reason: "Contains peanuts." } }),
      pl("Olive oil", { buyGrams: 500, checked: true, storePlaceId: STORE_HARBOR.placeId }),
      pl("Dish soap", { origin: "manual", category: "manual", needGrams: null, buyGrams: null, purchaseConversionStatus: "unknown" }),
    ];
    render(<ShoppingList title="Week 1" lines={lines} actions={listActions()}
      shop={mkShop([STORE_HARBOR, STORE_CEDAR], { period: syntheticPeriod(), today: SYNTHETIC_AS_OF })} />);
    const d1 = await openShare();
    expect([share.mock.calls.length, writeText.mock.calls.length]).toEqual([0, 0]);
    expect(within(d1).getByText(
      /Includes item names, quantities with units and pack counts, store groups and checked items\./)).toBeTruthy();
    expect(within(d1).getByText(
      /Leaves out your account details, targets, health data, diet or allergy marks, and item notes\./)).toBeTruthy();
    const pv = within(d1).getByLabelText("Shared list preview");
    for (const p of ["Harbor Market", "☐ Chickpeas — 1000 g (2 × 500 g packs)", "☑ Olive oil — 500 g",
      "☐ Peanut butter — 300 g", "No store\n☐ Dish soap"]) expect(pv.textContent).toContain(p);
    for (const s of ["Off your rules", "Contains peanuts.", "Private note"]) expect(pv.textContent).not.toContain(s);
    const tg = within(d1).getByRole("checkbox", { name: /Include food-rule marks/ }) as HTMLInputElement;
    expect(tg.checked).toBe(false); tap(tg);
    expect(pv.textContent).toContain("☐ Peanut butter — 300 g (Off your rules: Contains peanuts.)");
    tap(within(d1).getByRole("button", { name: "Copy" })); await waitFor(() => expect(writeText).toHaveBeenCalledWith(pv.textContent));
    tap(tg); expect(pv.textContent).not.toContain("Off your rules");
    const sharedText = pv.textContent; tap(within(d1).getByRole("button", { name: "Share" }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: "Week 1", text: sharedText }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Share list" })).toBeNull()); cleanup();
    const w2 = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share: undefined, clipboard: { writeText: w2 } });
    render(<ShoppingList title="Week 2" lines={[pl("Carrots", { buyGrams: 250 })]} actions={listActions()} />);
    const d2 = await openShare(); expect(within(d2).queryByRole("checkbox", { name: /Include food-rule marks/ })).toBeNull();
    tap(within(d2).getByRole("button", { name: "Share" }));
    await waitFor(() => expect(w2).toHaveBeenCalledWith("Week 2\n\n☐ Carrots — 250 g")); cleanup();
    const s3 = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share: s3, clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    render(<ShoppingList title="Week 3" lines={[pl("Apples", { buyGrams: 300 })]} actions={listActions()} />);
    const d3 = await openShare(); tap(within(d3).getByRole("button", { name: "Copy" }));
    expect(await within(d3).findByText("Could not copy the list.")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Share list" })).toBeNull());
    expect(s3).not.toHaveBeenCalled();
  });
});
