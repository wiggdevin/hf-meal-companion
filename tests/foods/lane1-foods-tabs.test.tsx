// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  access: { enabled: true, loading: false, unavailable: false, retry: () => {} },
  readies: [] as ((a: unknown) => void)[],
  offReady: vi.fn(),
  backfill: vi.fn(async () => undefined),
  replace: vi.fn(),
}));

vi.mock("@/lib/device/account", () => ({
  onAccountReady: (fn: (a: unknown) => void) => { h.readies.push(fn); return h.offReady; },
}));
vi.mock("@/lib/foods/prefs-client", () => ({ backfillFoodPrefs: h.backfill }));
vi.mock("@/lib/store", () => ({ loadStore: () => ({ foods: [] }) }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => h.access }));
vi.mock("@/components/EatsView", () => ({ default: () => <div data-testid="eats" /> }));
vi.mock("@/components/AvoidsView", () => ({ default: () => <div data-testid="avoids" /> }));
const router = { replace: h.replace };
vi.mock("next/navigation", () => ({
  useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/ui/PageTitle", () => ({ default: () => null }));

const fire = (a: unknown) => h.readies.forEach((f) => f(a));

import FoodsTabs from "@/components/FoodsTabs";

beforeEach(() => {
  h.access = { enabled: true, loading: false, unavailable: false, retry: () => {} };
  h.readies = []; h.replace.mockClear(); h.backfill.mockClear(); h.offReady.mockClear();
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

  it("forwards the old shopping tab to Shop, on load and from a typed hash, with its query", () => {
    window.history.replaceState(null, "", "/foods?from=plan#shopping");
    render(<FoodsTabs />);
    expect(h.replace.mock.calls).toEqual([["/shop?from=plan"]]);
    cleanup();
    h.replace.mockClear();
    window.history.replaceState(null, "", "/foods");
    render(<FoodsTabs />);
    expect(h.replace).not.toHaveBeenCalled();
    window.history.replaceState(null, "", "/foods#shopping");
    act(() => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect(h.replace.mock.calls).toEqual([["/shop"]]);
    expect(screen.queryByRole("tab", { name: "Shopping" })).toBeNull();
  });
});
