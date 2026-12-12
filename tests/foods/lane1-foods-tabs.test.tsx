// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  access: { enabled: true, loading: false, unavailable: false, retry: () => {} },
  readies: [] as ((a: unknown) => void)[],
  offReady: vi.fn(),
  backfill: vi.fn(async () => undefined),
  shoppingMounts: 0,
}));

vi.mock("@/lib/device/account", () => ({
  onAccountReady: (fn: (a: unknown) => void) => { h.readies.push(fn); return h.offReady; },
}));
vi.mock("@/lib/foods/prefs-client", () => ({ backfillFoodPrefs: h.backfill }));
vi.mock("@/lib/store", () => ({ loadStore: () => ({ foods: [] }) }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => h.access }));
vi.mock("@/components/EatsView", () => ({ default: () => <div data-testid="eats" /> }));
vi.mock("@/components/AvoidsView", () => ({ default: () => <div data-testid="avoids" /> }));
vi.mock("@/components/ShoppingRoot", async () => {
  const React = await import("react");
  function Shopping() {
    React.useEffect(() => { h.shoppingMounts++; }, []);
    return <div data-testid="shopping" />;
  }
  return { default: Shopping };
});
vi.mock("@/components/ui/PageTitle", () => ({ default: () => null }));

const fire = (a: unknown) => h.readies.forEach((f) => f(a));

import FoodsTabs from "@/components/FoodsTabs";

beforeEach(() => {
  h.access = { enabled: true, loading: false, unavailable: false, retry: () => {} };
  h.readies = []; h.shoppingMounts = 0; h.backfill.mockClear(); h.offReady.mockClear();
  window.history.replaceState(null, "", "/foods");
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => cleanup());

describe("FoodsTabs", () => {
  it("backfills through onAccountReady, again per account, and cleans up", () => {
    const { unmount } = render(<FoodsTabs />);
    expect(h.backfill).not.toHaveBeenCalled(); // unbound: nothing thrown, nothing run
    act(() => fire({ epoch: 1 }));
    act(() => fire({ epoch: 2 }));
    expect(h.backfill).toHaveBeenCalledTimes(2);
    unmount();
    expect(h.offReady).toHaveBeenCalled();
  });

  it("re-scrolls on a hashchange that keeps the same tab", () => {
    document.body.insertAdjacentHTML("beforeend", '<div id="recipes"></div>');
    window.history.replaceState(null, "", "#recipes");
    render(<FoodsTabs />);
    const spy = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    spy.mockClear();
    window.history.replaceState(null, "", "#discover-recipes");
    document.body.insertAdjacentHTML("beforeend", '<div id="discover-recipes"></div>');
    act(() => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("keeps ShoppingRoot mounted but hidden after leaving the tab", () => {
    window.history.replaceState(null, "", "#shopping");
    render(<FoodsTabs />);
    expect(screen.getByTestId("shopping").parentElement!.hidden).toBe(false);
    fireEvent.click(screen.getByRole("tab", { name: "Avoids" }));
    expect(screen.getByTestId("avoids")).toBeTruthy();
    expect(screen.getByTestId("shopping").parentElement!.hidden).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Shopping" }));
    expect(screen.getByTestId("shopping").parentElement!.hidden).toBe(false);
    expect(h.shoppingMounts).toBe(1);
  });

  it("does not flash EatsView for #shopping while access loads", () => {
    h.access = { enabled: false, loading: true, unavailable: false, retry: () => {} };
    window.history.replaceState(null, "", "#shopping");
    render(<FoodsTabs />);
    expect(screen.queryByTestId("eats")).toBeNull();
    expect(screen.queryByTestId("shopping")).toBeNull();
  });

  it("keeps the same ShoppingRoot through access flicker", () => {
    window.history.replaceState(null, "", "#shopping");
    const { rerender } = render(<FoodsTabs />);
    expect(h.shoppingMounts).toBe(1);
    h.access = { enabled: false, loading: false, unavailable: true, retry: () => {} };
    rerender(<FoodsTabs />);
    expect(screen.getByTestId("shopping").parentElement!.hidden).toBe(true);
    h.access = { enabled: false, loading: true, unavailable: false, retry: () => {} };
    rerender(<FoodsTabs />);
    h.access = { enabled: true, loading: false, unavailable: false, retry: () => {} };
    rerender(<FoodsTabs />);
    expect(h.shoppingMounts).toBe(1);
  });

  it("remounts ShoppingRoot on an account switch and drops it on a definitive off", () => {
    window.history.replaceState(null, "", "#shopping");
    const { rerender } = render(<FoodsTabs />);
    act(() => fire({ epoch: 1 }));
    act(() => fire({ epoch: 2 }));
    expect(h.shoppingMounts).toBe(3);
    h.access = { enabled: false, loading: false, unavailable: false, retry: () => {} };
    rerender(<FoodsTabs />);
    expect(screen.queryByTestId("shopping")).toBeNull();
  });
});
