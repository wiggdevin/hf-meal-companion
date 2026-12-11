// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Aisle } from "@/lib/foods/aisle";

/**
 * Section moves wait for the account's section read (Phase 20 1a, S2). A move made before that read
 * answers would be overwritten by the older answer, so moves are refused until it settles.
 */
let resolveOverrides: (value: Map<string, Aisle> | null) => void = () => undefined;
const writeOverride = vi.fn(async () => undefined);
vi.mock("@/lib/shopping/price-book-client", () => ({
  loadPriceBook: vi.fn(async () => ({ status: "ready", quotes: [] })),
  loadOverrides: vi.fn(() => new Promise((resolve) => { resolveOverrides = resolve; })),
  writeOverride: (...args: unknown[]) => writeOverride(...(args as [])),
  saveQuote: vi.fn(),
}));
vi.mock("@/lib/device/account", async (original) => ({
  ...(await original<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => ({ userId: "u1", epoch: 1 }),
}));

const { useShoppingExtras } = await import("@/components/shopping/useShoppingExtras");

describe("section moves and the overrides read", () => {
  it("refuses a move until the read settles, then keeps the move over the read's answer", async () => {
    const owner = { userId: "u1", epoch: 1 };
    const { result } = renderHook(() => useShoppingExtras(owner));
    await waitFor(() => expect(result.current.prices.status).toBe("ready"));
    await expect(result.current.moveSection("Tofu", "protein")).rejects.toThrow("Sections are still loading");
    expect(writeOverride).not.toHaveBeenCalled();

    await act(async () => { resolveOverrides(new Map([["tofu", "produce" as Aisle]])); });
    await act(async () => { await result.current.moveSection("Tofu", "protein"); });
    expect(writeOverride).toHaveBeenCalledTimes(1);
    expect(result.current.overrides.get("tofu")).toBe("protein");
  });
});
