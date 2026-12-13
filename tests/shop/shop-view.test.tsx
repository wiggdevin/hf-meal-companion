// @vitest-environment jsdom
/** Shop holds what was the Shopping tab of Foods: the same list survives a flicker, and an account
 *  without recipe access reads an honest, useful page instead of an error or a blank one. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  access: { enabled: true, loading: false, unavailable: false, retry: () => {} },
  readies: [] as ((a: unknown) => void)[],
  mounts: 0,
}));
vi.mock("@/lib/device/account", () => ({
  onAccountReady: (fn: (a: unknown) => void) => { h.readies.push(fn); return () => {}; },
}));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => h.access }));
vi.mock("@/components/HeaderAvatar", () => ({ default: () => <a href="/settings">Profile</a> }));
vi.mock("@/components/ShoppingRoot", async () => {
  const React = await import("react");
  function Shopping() {
    React.useEffect(() => { h.mounts++; }, []);
    return <div data-testid="shopping" />;
  }
  return { default: Shopping };
});

import ShopView from "@/app/shop/ShopView";

const access = (next: Partial<typeof h.access>) => {
  h.access = { enabled: false, loading: false, unavailable: false, retry: () => {}, ...next };
};
beforeEach(() => { access({ enabled: true }); h.readies = []; h.mounts = 0; });
afterEach(cleanup);

describe("Shop", () => {
  it("opens the shopping surface for an account that has it", () => {
    render(<ShopView />);
    expect(screen.getByRole("heading", { level: 1, name: "Shop" })).toBeTruthy();
    expect(screen.getByTestId("shopping").parentElement!.hidden).toBe(false);
  });

  it("says when shopping is off for the account, and links to what still works", () => {
    access({});
    render(<ShopView />);
    expect(screen.getByText("Shopping isn’t on for your account yet")).toBeTruthy();
    expect(screen.queryByTestId("shopping")).toBeNull();
    for (const [name, href] of [["Favorites", "/foods#eats"], ["Avoids", "/foods#avoids"], ["Recipes", "/foods#recipes"]]) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
    }
  });

  it("waits for the answer instead of claiming shopping is off", () => {
    access({ loading: true });
    render(<ShopView />);
    expect(screen.getByRole("status").textContent).toContain("Checking your shopping lists");
    expect(screen.queryByText(/isn’t on for your account/)).toBeNull();
  });

  it("offers a retry when the check failed", () => {
    const retry = vi.fn();
    access({ unavailable: true, retry });
    render(<ShopView />);
    expect(screen.queryByText(/isn’t on for your account/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("keeps the same open list through an access flicker", () => {
    const { rerender } = render(<ShopView />);
    access({ unavailable: true }); rerender(<ShopView />);
    expect(screen.getByTestId("shopping").parentElement!.hidden).toBe(true);
    access({ loading: true }); rerender(<ShopView />);
    access({ enabled: true }); rerender(<ShopView />);
    expect(h.mounts).toBe(1);
  });

  it("starts a new list on an account switch and drops it on a definite off", () => {
    const { rerender } = render(<ShopView />);
    act(() => h.readies.forEach((fn) => fn({ epoch: 1 })));
    act(() => h.readies.forEach((fn) => fn({ epoch: 2 })));
    expect(h.mounts).toBe(3);
    access({}); rerender(<ShopView />);
    expect(screen.queryByTestId("shopping")).toBeNull();
  });
});
