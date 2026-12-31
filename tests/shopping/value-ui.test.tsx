// @vitest-environment jsdom
/** What is at home already: the kitchen sheet, and how the shop page opens it and keeps it fresh. Also the protein price of a recipe. */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import RecipeCostLine from "@/components/recipes-hub/RecipeCostLine";
import KitchenSheet, { type KitchenSheetProps } from "@/components/shopping/KitchenSheet";
import ShoppingRoot, { type ShopSheet } from "@/components/ShoppingRoot";
import { unbindAccount } from "@/lib/device/account";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { ShoppingStaleRevision } from "@/lib/shopping-client";
import { localToday } from "@/lib/shopping/labels";
import { identityKey, type RecallReportAlert } from "@/lib/shopping/recall-alerts";
import type { PantryItem } from "@/lib/shopping/types";
import { identity } from "./fixture";
import {
  bindReady, btn, clickBtn, dlg, fBtn, flush, fTxt, held, mkLine, mkPantry, mkPeriod, mkPlanLine, qBtn, setVisible, tap, txt,
} from "./_s3_ui";

const api = vi.hoisted(() => ({ listShoppingPeriods: vi.fn(), getShoppingPeriod: vi.fn(), listPantry: vi.fn(), reconfirmPantryItem: vi.fn() }));
const photo = vi.hoisted(() => ({ upload: vi.fn(async () => "media/kitchen.jpg"), draft: vi.fn(async () => ["Greek yogurt"]), confirm: vi.fn() }));
const recalls = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/shopping-client", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping-client")>()), ...api }));
vi.mock("@/lib/shopping/recall-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/recall-client")>()), loadRecallAlerts: recalls.load,
}));
vi.mock("@/lib/shopping/price-book-client", () => ({ loadOverrides: async () => new Map(), writeOverride: vi.fn() }));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()), loadStores: async () => [], importStores: async () => null,
}));
vi.mock("@/lib/shopping/pantry-photo-client", () => ({
  uploadPantryPhoto: photo.upload, draftPantryPhoto: photo.draft, confirmPantryPhoto: photo.confirm, PantryPhotoError: class extends Error {},
}));
vi.mock("@/components/PhotoCapture", () => ({
  default: ({ label, onReady }: { label: string; onReady: (photo: Blob) => void }) => (
    <button type="button" onClick={() => onReady(new Blob(["x"], { type: "image/jpeg" }))}>{label}</button>
  ),
}));
vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));

const today = localToday();
const old = (days: number, over: Partial<PantryItem> = {}) => mkPantry({
  id: `pi${days}`, name: `Rice ${days}`, identity: identity("rice"), confirmedGrams: 500, confirmedAt: `${addDays(today, -days)}T12:00:00`, ...over,
});
const sheet = (over: Partial<KitchenSheetProps> = {}) => {
  const props: KitchenSheetProps = { pantry: [old(2)], today, onAdd: vi.fn(async () => {}), onRemove: vi.fn(async () => {}), onUpdateGrams: vi.fn(async () => {}),
    onReconfirm: vi.fn(async () => {}), onPhoto: vi.fn(), onClose: vi.fn(), ...over };
  render(<KitchenSheet {...props} />); return props;
};
const dialogs = () => screen.getAllByRole("dialog").length;

beforeEach(() => { bindReady(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); unbindAccount(); });

it("prices a recipe per 30 g protein only when the price and the protein are known", () => {
  const priced = { status: "priced" as const, perServing: 2, wholePackages: 6, pricedIngredients: 2, requiredIngredients: 2, currency: "USD" };
  const { rerender } = render(<RecipeCostLine cost={priced} protein={40} />);
  expect(screen.getByText("$1.50 per 30 g protein")).toBeTruthy();
  for (const [cost, protein] of [[priced, null], [{ ...priced, status: "partial" as const, perServing: null }, 40]] as const) {
    rerender(<RecipeCostLine cost={cost} protein={protein} />);
    expect(screen.queryByText(/per 30 g protein/)).toBeNull();
  }
});

describe("the kitchen sheet", () => {
  it("asks about stock that is 11 days old or more, and confirms one as it is", async () => {
    const rows = [old(10), old(11), old(14), old(15)], props = sheet({ pantry: rows, focusId: "pi14" });
    expect(screen.getAllByRole("button", { name: /^Yes, I still have/ }).map((b) => b.getAttribute("aria-label")))
      .toEqual(["Yes, I still have Rice 11", "Yes, I still have Rice 14", "Yes, I still have Rice 15"]);
    expect(document.activeElement).toBe(btn("Yes, I still have Rice 14"));
    await act(async () => { clickBtn("Yes, I still have Rice 15"); });
    expect(vi.mocked(props.onReconfirm).mock.calls).toEqual([[rows[3]]]);
  });
  it("says so when a confirm or a remove fails, and removes once on a double tap", async () => {
    const wait = held<void>();
    const props = sheet({ pantry: [old(12)], onReconfirm: vi.fn().mockRejectedValue(new Error("Not confirmed.")), onRemove: vi.fn(() => wait.promise) });
    clickBtn("Yes, I still have Rice 12"); await fTxt("Not confirmed.");
    const x = btn("Remove Rice 12 from Have already"); tap(x); tap(x);
    expect([vi.mocked(props.onRemove).mock.calls.length, x.disabled]).toEqual([1, true]);
    await act(async () => { wait.reject(new Error("Rice was not removed.")); });
    expect([txt("Rice was not removed.").textContent, x.disabled]).toEqual(["Rice was not removed.", false]);
  });
  it("takes a photo in the same sheet, saves only what is confirmed, and comes back to the kitchen", async () => {
    const saved = old(0, { id: "pi-yogurt", name: "Greek yogurt", identity: identity("greek-yogurt"), confirmedGrams: null, source: "photo" });
    photo.confirm.mockResolvedValue({ items: [saved], failed: [] });
    const props = sheet(); expect(dlg("Your kitchen")).toBeTruthy(); expect(screen.getByRole("switch", { name: /Use my list/ })).toBeTruthy();
    clickBtn("Snap your pantry");
    expect([dialogs(), !!dlg("Snap your kitchen")]).toEqual([1, true]);
    tap(await fBtn("Photograph your pantry")); await fTxt("Is this right?");
    expect([photo.confirm.mock.calls.length, vi.mocked(props.onPhoto).mock.calls.length]).toEqual([0, 0]);
    clickBtn("Confirm"); await waitFor(() => expect(props.onPhoto).toHaveBeenCalledWith([saved]));
    clickBtn("Done"); expect([dialogs(), !!dlg("Your kitchen")]).toEqual([1, true]);
  });
});

describe("the kitchen on the shop page", () => {
  const WEEK = mkPeriod("p1", today, addDays(today, 6), "Week"), stock = old(15, { id: "pi-rice", name: "Rice" });
  const fresh = { ...stock, confirmedAt: `${today}T12:00:00`, revision: 2 };
  function Shop({ first = null }: { first?: ShopSheet | null }) {
    const [open, setOpen] = useState<ShopSheet | null>(first);
    return <ShoppingRoot sheet={open} onSheet={setOpen} />;
  }
  beforeEach(() => {
    api.listShoppingPeriods.mockResolvedValue([WEEK]); recalls.load.mockResolvedValue([]);
    api.getShoppingPeriod.mockResolvedValue({ period: WEEK, lines: [mkLine({ checked: true })], readComplete: true });
    api.listPantry.mockReset().mockResolvedValue([stock]); api.reconfirmPantryItem.mockReset().mockResolvedValue(fresh);
  });

  it("opens from a row that waits for a pantry check, with that item in focus", async () => {
    const prompt = "Still have Rice? Pantry stock (500 g) is over 14 days old and was not subtracted.";
    api.getShoppingPeriod.mockResolvedValue({ period: WEEK, readComplete: true, lines: [mkPlanLine({ name: "Rice", identity: stock.identity,
      pantryCheck: { staleGrams: 500, confirmedAt: stock.confirmedAt!, prompt } })] });
    render(<Shop />); await fTxt(prompt); clickBtn("Confirm or update pantry stock for Rice");
    const yes = await fBtn("Yes, I still have Rice"); await waitFor(() => expect(document.activeElement).toBe(yes));
    api.listPantry.mockResolvedValue([fresh]); await act(async () => { tap(yes); });
    expect(api.reconfirmPantryItem.mock.calls[0][0]).toMatchObject({ id: "pi-rice", revision: 1 });
    await waitFor(() => expect(qBtn("Yes, I still have Rice")).toBeNull());
  });
  it("keeps a fresh confirm when an older pantry read ends late", async () => {
    render(<Shop first="kitchen" />); await fBtn("Yes, I still have Rice");
    const late = held<PantryItem[]>(); api.listPantry.mockReturnValueOnce(late.promise).mockResolvedValue([fresh]);
    setVisible(); await act(async () => { clickBtn("Yes, I still have Rice"); }); await flush();
    expect(qBtn("Yes, I still have Rice")).toBeNull();
    await act(async () => { late.resolve([stock]); }); await flush();
    expect([qBtn("Yes, I still have Rice"), !!btn("Rice · 500 g. Change amount left")]).toEqual([null, true]);
  });
  it("loads the latest stock when another device changed it", async () => {
    render(<Shop first="kitchen" />); const yes = await fBtn("Yes, I still have Rice");
    api.reconfirmPantryItem.mockRejectedValue(new ShoppingStaleRevision()); api.listPantry.mockResolvedValue([{ ...fresh, confirmedGrams: 80 }]);
    await act(async () => { tap(yes); });
    await screen.findAllByText(/Shopping changed elsewhere/); expect(btn("Rice · 80 g. Change amount left")).toBeTruthy();
  });
  it("shows a recall report on an item at home", async () => {
    const report: RecallReportAlert = { kind: "pantry", id: stock.id, identityKey: identityKey(stock.identity), recallNumber: "F-0001-2026",
      reason: "Undeclared milk", classification: "Class I", status: "Ongoing", codeInfo: "Lot 12", reportDate: "2026-12-01",
      link: "https://api.fda.gov/food/enforcement.json?search=recall_number:F-0001-2026" };
    recalls.load.mockResolvedValue([report]);
    render(<Shop first="kitchen" />); await fBtn("Yes, I still have Rice"); await waitFor(() => expect(recalls.load).toHaveBeenCalled());
    expect(await fBtn("Recall report for Rice")).toBeTruthy();
  });
});
