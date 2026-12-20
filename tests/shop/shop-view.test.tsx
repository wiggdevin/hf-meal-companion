// @vitest-environment jsdom
/** ShopView: renders shopping for enabled accounts, honest empty/loading/retry states, flicker resilience, and account switching. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  access: { enabled: true, loading: false, unavailable: false, retry: () => {} },
  readies: [] as ((a: unknown) => void)[],
  mounts: 0,
}));
vi.mock("@/lib/device/account", () => ({ onAccountReady: (fn: (a: unknown) => void) => { h.readies.push(fn); return () => {}; } }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => h.access }));
vi.mock("@/components/HeaderAvatar", () => ({ default: () => <a href="/settings">Profile</a> }));
vi.mock("@/components/ShoppingRoot", async () => {
  const React = await import("react");
  return { default: function Shopping() { React.useEffect(() => { h.mounts++; }, []); return <div data-testid="shopping" />; } };
});
import ShopView from "@/app/shop/ShopView";

const setAccess = (next: Partial<typeof h.access>) => {
  h.access = { enabled: false, loading: false, unavailable: false, retry: () => {}, ...next };
};
beforeEach(() => { setAccess({ enabled: true }); h.readies = []; h.mounts = 0; });
afterEach(cleanup);

describe("Shop", () => {
  it("opens shopping when enabled, shows links when off, waits while loading, and retries on failure", () => {
    render(<ShopView />);
    expect(screen.getByRole("heading", { level: 1, name: "Shop" })).toBeTruthy();
    expect(screen.getByTestId("shopping").parentElement!.hidden).toBe(false);
    cleanup();

    setAccess({}); render(<ShopView />);
    expect(screen.getByText("Shopping isn’t on for your account yet")).toBeTruthy();
    expect(screen.queryByTestId("shopping")).toBeNull();
    for (const [name, href] of [["Favorites", "/foods#eats"], ["Avoids", "/foods#avoids"], ["Recipes", "/foods#recipes"]]) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
    }
    cleanup();

    setAccess({ loading: true }); render(<ShopView />);
    expect(screen.getByRole("status").textContent).toContain("Checking your shopping lists");
    expect(screen.queryByText(/isn’t on for your account/)).toBeNull();
    cleanup();

    const retry = vi.fn();
    setAccess({ unavailable: true, retry }); render(<ShopView />);
    expect(screen.queryByText(/isn’t on for your account/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("keeps the same list through an access flicker, remounts on account switch, and drops on definite off", () => {
    const { rerender } = render(<ShopView />);
    setAccess({ unavailable: true }); rerender(<ShopView />);
    expect(screen.getByTestId("shopping").parentElement!.hidden).toBe(true);
    setAccess({ loading: true }); rerender(<ShopView />);
    setAccess({ enabled: true }); rerender(<ShopView />);
    expect(h.mounts).toBe(1);

    act(() => h.readies.forEach((fn) => fn({ epoch: 1 })));
    act(() => h.readies.forEach((fn) => fn({ epoch: 2 })));
    expect(h.mounts).toBe(3);
    setAccess({}); rerender(<ShopView />);
    expect(screen.queryByTestId("shopping")).toBeNull();
  });
});
