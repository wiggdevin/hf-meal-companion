// @vitest-environment jsdom
/** "Share this list": what the text holds, what it leaves out, and what happens when the phone cannot share. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { copyOrShare } from "@/components/shopping/share";
import ShoppingRoot from "@/components/ShoppingRoot";
import { unbindAccount } from "@/lib/device/account";
import { localToday } from "@/lib/shopping/labels";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { STORE_CEDAR, STORE_HARBOR } from "../fixtures/jados-shopping/basket-fixture";
import { bindReady, clickBtn, fTxt, mkLine, mkPeriod, mkPlanLine } from "./_s3_ui";

const api = vi.hoisted(() => ({ listShoppingPeriods: vi.fn(), getShoppingPeriod: vi.fn(), listPantry: vi.fn(async () => []) }));
const shop = vi.hoisted(() => ({ stores: vi.fn() }));
vi.mock("@/lib/shopping-client", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping-client")>()), ...api }));
vi.mock("@/lib/shopping/price-book-client", () => ({ loadOverrides: async () => new Map(), writeOverride: vi.fn() }));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()), loadStores: shop.stores, importStores: async () => null,
}));
vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));

const share = vi.fn(), writeText = vi.fn();
const phone = (over: Record<string, unknown> = {}) => vi.stubGlobal("navigator", { ...navigator, share, clipboard: { writeText }, ...over });
beforeEach(() => { share.mockReset().mockResolvedValue(undefined); writeText.mockReset().mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

describe("copyOrShare", () => {
  const copied = { tone: "success", message: "Your list is copied." };
  it("uses the phone's share sheet, says nothing then, and nothing when the person closes it", async () => {
    phone(); expect(await copyOrShare("Week 1", "text")).toBeNull();
    share.mockRejectedValue(new DOMException("closed", "AbortError")); expect(await copyOrShare("Week 1", "text")).toBeNull();
    expect([share.mock.calls[0], writeText.mock.calls]).toEqual([[{ title: "Week 1", text: "text" }], []]);
  });
  it("copies when there is no share sheet or it fails, and says when that failed too", async () => {
    phone({ share: undefined }); expect(await copyOrShare("Week 1", "text")).toEqual(copied);
    phone(); share.mockRejectedValue(new Error("denied")); expect(await copyOrShare("Week 1", "text")).toEqual(copied);
    expect(writeText.mock.calls).toEqual([["text"], ["text"]]);
    writeText.mockRejectedValue(new Error("denied")); expect(await copyOrShare("Week 1", "text")).toEqual({ tone: "error", message: "Your list could not be copied." });
  });
});

it("shares names, amounts, stores and ticks, and no food-rule mark or note", async () => {
  bindReady(); phone({ share: undefined }); shop.stores.mockResolvedValue([STORE_HARBOR, STORE_CEDAR]);
  const today = localToday(), week = mkPeriod("p1", today, addDays(today, 6), "Week 1");
  const row = (name: string, buyGrams: number, over = {}) => mkPlanLine({ id: name, name, needGrams: buyGrams, buyGrams, storePlaceId: STORE_HARBOR.placeId, ...over });
  api.listShoppingPeriods.mockResolvedValue([week]);
  api.getShoppingPeriod.mockResolvedValue({ period: week, readComplete: true, lines: [
    row("Chickpeas", 1000, { packageGrams: 500, note: "Private note: buy organic" }), row("Olive oil", 500, { checked: true }),
    row("Peanut butter", 300, { storePlaceId: STORE_CEDAR.placeId, ruleMark: { verdict: "blocked", reason: "Contains peanuts." } }),
    mkLine({ id: "soap", name: "Dish soap" }),
  ] });
  render(<ShoppingRoot />); await screen.findByRole("heading", { name: "Your list" }); await act(async () => {});
  clickBtn("Share this list"); await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1)); await fTxt("Your list is copied.");
  expect(writeText.mock.calls[0][0]).toBe(["Week 1", "", STORE_CEDAR.name, "☐ Peanut butter — 300 g", "",
    STORE_HARBOR.name, "☐ Chickpeas — 1000 g (2 × 500 g packs)", "☑ Olive oil — 500 g", "", "No store", "☐ Dish soap"].join("\n"));
});
