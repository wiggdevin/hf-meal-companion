// @vitest-environment jsdom
/** ShopView: shopping for enabled accounts, honest empty/loading/retry states, account switches, the More menu and the #week link. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  access: { enabled: true, loading: false, unavailable: false, before: false, retry: () => {} },
  mounts: 0,
}));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => h.access }));
vi.mock("@/components/HeaderAvatar", () => ({ default: () => <a href="/settings">Profile</a> }));
vi.mock("@/components/ShoppingRoot", async () => {
  const React = await import("react");
  return { default: function Shopping({ sheet, onSheet, kroger, back, onBackSeen }: { sheet: string | null; onSheet: (next: string | null) => void;
    kroger: boolean; back: { result: string; count: number } | null; onBackSeen: () => void }) {
    React.useEffect(() => { h.mounts++; }, []);
    return <div data-testid="shopping" data-sheet={sheet ?? ""} data-kroger={String(kroger)} data-back={back ? `${back.result} ${back.count}` : ""}>
      <button type="button" onClick={() => onSheet(null)}>Close sheet</button><button type="button" onClick={onBackSeen}>Seen</button></div>;
  } };
});
import ShopView from "@/app/shop/ShopView";
import { bindAccount, closeAccount, markAccountReady, unbindAccount } from "@/lib/device/account";

const setAccess = (next: Partial<typeof h.access>) => {
  h.access = { enabled: false, loading: false, unavailable: false, before: false, retry: () => {}, ...next };
};
const openSheet = () => screen.getByTestId("shopping").dataset.sheet;
const more = () => screen.getByRole("button", { name: "More" });
const signIn = (who: string) => act(() => markAccountReady(bindAccount(who)));
beforeEach(() => { setAccess({ enabled: true }); h.mounts = 0; });
afterEach(() => { cleanup(); unbindAccount(); window.history.replaceState(null, "", "/"); });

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

    signIn("ann"); signIn("ben");
    expect(h.mounts).toBe(3);
    setAccess({}); rerender(<ShopView />);
    expect(screen.queryByTestId("shopping")).toBeNull();
  });

  it("opens the list without waiting on a phone that got a yes before, also without a signal, and closes it on a no", () => {
    setAccess({ loading: true, before: true }); const { rerender } = render(<ShopView />);
    const seen = () => [screen.queryByTestId("shopping")?.parentElement?.hidden, screen.queryByText(/Checking your shopping lists|Couldn’t open|isn’t on for your account/)?.textContent];
    expect(seen()).toEqual([false, undefined]); setAccess({ unavailable: true, before: true }); rerender(<ShopView />); expect([seen(), h.mounts]).toEqual([[false, undefined], 1]);
    setAccess({}); rerender(<ShopView />); expect(seen()).toEqual([undefined, "Shopping isn’t on for your account yet"]);
  });

  it("offers receipts in the More menu only where they can be read", () => {
    const { rerender } = render(<ShopView />); fireEvent.click(more());
    expect(screen.queryByRole("button", { name: "Your receipts" })).toBeNull();
    rerender(<ShopView receipts="own" />); fireEvent.click(screen.getByRole("button", { name: "Your receipts" })); expect(openSheet()).toBe("receipts");
  });

  it("starts the next person at their own page: no open sheet, no open menu, and no list until their access is known", () => {
    window.history.replaceState(null, "", "/shop#week"); const { rerender } = render(<ShopView />);
    signIn("ann"); expect(openSheet()).toBe("week"); fireEvent.click(more()); signIn("ann"); expect([openSheet(), more().getAttribute("aria-expanded")]).toEqual(["week", "true"]);
    signIn("ben"); expect([openSheet(), window.location.hash, more().getAttribute("aria-expanded")]).toEqual(["", "", "false"]);
    setAccess({ loading: true }); rerender(<ShopView />); expect(screen.queryByTestId("shopping")).toBeTruthy();
    signIn("cy"); expect([screen.queryByTestId("shopping"), screen.getByRole("status").textContent]).toEqual([null, "Checking your shopping lists…"]);
  });

  it("drops the link of an open sheet when the account closes, so the page loads again and the next sign-in does not open it", () => {
    // A sign-out loads the page's own address. A browser only jumps within the page while that address has a # part.
    window.history.replaceState(null, "", "/shop#kitchen"); render(<ShopView />); signIn("ann"); expect(openSheet()).toBe("kitchen");
    act(() => closeAccount()); expect([openSheet(), window.location.pathname + window.location.hash]).toEqual(["", "/shop"]);
    cleanup(); render(<ShopView />); signIn("ben"); expect(openSheet()).toBe("");
  });

  it("keeps the lists, the kitchen and the food links in one More menu, and a pick closes it", () => {
    render(<ShopView />);
    for (const [name, sheet] of [["Your lists", "lists"], ["Your kitchen", "kitchen"]]) {
      fireEvent.click(more()); fireEvent.click(screen.getByRole("button", { name }));
      expect([openSheet(), more().getAttribute("aria-expanded")]).toEqual([sheet, "false"]);
      fireEvent.click(screen.getByRole("button", { name: "Close sheet" })); expect(openSheet()).toBe("");
    }
    fireEvent.click(more());
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href")))
      .toEqual(["/routine#groceries", "/foods#eats", "/foods#avoids", "/foods#recipes", "/settings"]);
    fireEvent.keyDown(document, { key: "Escape" }); expect(more().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the guided shop from /shop#week, and a second link works after it closes", () => {
    window.history.replaceState(null, "", "/shop#week"); render(<ShopView />);
    expect(openSheet()).toBe("week");
    fireEvent.click(screen.getByRole("button", { name: "Close sheet" }));
    expect([openSheet(), window.location.pathname + window.location.hash]).toEqual(["", "/shop"]);
    window.history.replaceState(null, "", "/shop#week"); act(() => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect(openSheet()).toBe("week");
  });

  it("opens the kitchen from /shop#kitchen, where Today sends a person with nothing at home yet", () => {
    window.history.replaceState(null, "", "/shop#kitchen"); render(<ShopView />); expect(openSheet()).toBe("kitchen");
    fireEvent.click(screen.getByRole("button", { name: "Close sheet" })); expect([openSheet(), window.location.hash]).toEqual(["", ""]);
  });

  it("says once how the trip to Kroger ended, and leaves nothing of it in the address", () => {
    const root = () => screen.getByTestId("shopping").dataset;
    window.history.replaceState(null, "", "/shop?kroger=added&count=12"); render(<ShopView kroger />);
    expect([root().back, root().kroger, window.location.pathname + window.location.search]).toEqual(["added 12", "true", "/shop"]);
    fireEvent.click(screen.getByRole("button", { name: "Seen" })); expect(root().back).toBe(""); cleanup();
    window.history.replaceState(null, "", "/shop?kroger=other&x=1"); render(<ShopView />);
    expect([root().back, root().kroger, window.location.search]).toEqual(["", "false", "?kroger=other&x=1"]);
  });

  it("gives the keyboard back to More when a sheet opens from the menu", () => {
    render(<ShopView />); fireEvent.click(more()); const kitchen = screen.getByRole("button", { name: "Your kitchen" });
    kitchen.focus(); fireEvent.click(kitchen); expect([openSheet(), document.activeElement === more()]).toEqual(["kitchen", true]);
  });

  it("gives the keyboard back to More when Escape closes its menu", () => {
    render(<ShopView />); fireEvent.click(more()); const kitchen = screen.getByRole("button", { name: "Your kitchen" });
    kitchen.focus(); fireEvent.keyDown(kitchen, { key: "Escape" });
    expect([more().getAttribute("aria-expanded"), document.activeElement === more()]).toEqual(["false", true]);
  });
});
