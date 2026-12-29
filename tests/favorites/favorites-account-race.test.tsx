// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { FavoriteRow } from "@/lib/favorites";
import type { Food } from "@/lib/foods";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const OTHER = "22222222-2222-4222-8222-222222222222";
const favorites = vi.hoisted(() => ({ list: vi.fn(), set: vi.fn() }));
vi.mock("@/lib/favorites-client", () => ({
  listFavorites: () => favorites.list(),
  setFavorite: (...args: unknown[]) => favorites.set(...args),
}));
vi.mock("@/lib/foods/prefs-client", () => ({
  foodRefsFor: async (food: { id: string }) => ({ userRefId: `ref-${food.id}` }),
  readPrefRefCache: () => ({ chicken: { userRefId: "ref-chicken" } }),
}));

const { default: FavoritesStrip } = await import("@/components/FavoritesStrip");
const { useFoodFavorites } = await import("@/components/MyFoods.favorites");

const row = (id: string, name: string, kind: FavoriteRow["kind"] = "food", sort = 1): FavoriteRow => ({ kind, id, name, sort });
const chicken = { id: "chicken", name: "Chicken" } as Food;
const rice = { id: "rice", name: "Rice" } as Food;
const deferred = () => {
  let resolve!: (rows: FavoriteRow[]) => void;
  return { promise: new Promise<FavoriteRow[]>((r) => { resolve = r; }), resolve };
};

beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER);
  favorites.list.mockReset().mockResolvedValue([]);
  favorites.set.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

describe("FavoritesStrip account race & limit", () => {
  it("clears old account chips, drops stale/old reads, and loads the new ready account", async () => {
    const late = deferred();
    favorites.list.mockResolvedValueOnce([row("a", "A's oats")]);
    render(<FavoritesStrip limit={6} />);
    expect(await screen.findByText("A's oats")).toBeTruthy();
    favorites.list.mockReturnValueOnce(late.promise);
    act(() => { window.dispatchEvent(new Event("favorites-changed")); bindAccount(OTHER); });
    expect(screen.queryByText("A's oats")).toBeNull();
    await act(async () => { late.resolve([row("a", "A's oats"), row("b", "A's rice")]); });
    expect(screen.queryByText(/A's/)).toBeNull();

    cleanup();
    const slow = deferred();
    favorites.list.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([row("n", "New star")]);
    render(<FavoritesStrip limit={6} />);
    act(() => { window.dispatchEvent(new Event("favorites-changed")); });
    expect(await screen.findByText("New star")).toBeTruthy();
    await act(async () => { slow.resolve([]); });
    expect(screen.getByText("New star")).toBeTruthy();

    favorites.list.mockResolvedValue([row("b", "B's soup")]);
    act(() => { markAccountReady(bindAccount(OTHER)); });
    expect(await screen.findByText("B's soup")).toBeTruthy();
  });

  it("wraps six chips, expands in place, and rereads on favorites-changed", async () => {
    const rows = Array.from({ length: 9 }, (_, i) => row(`f${i}`, `Food ${i}`, "recipe", i));
    favorites.list.mockResolvedValue(rows);
    const { container } = render(<FavoritesStrip initial={rows} limit={6} />);
    expect(container.querySelector(".overflow-x-auto")).toBeNull();
    expect(screen.getAllByRole("link", { name: /^Food \d$/ })).toHaveLength(6);
    const toggle = screen.getByRole("button", { name: /^Show all 9/ });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("link", { name: /^Food \d$/ })).toHaveLength(9);
    await waitFor(() => expect(favorites.list).toHaveBeenCalled());

    cleanup();
    favorites.list.mockReset().mockResolvedValue([]);
    render(<FavoritesStrip limit={6} />);
    await waitFor(() => expect(favorites.list).toHaveBeenCalledTimes(1));
    favorites.list.mockResolvedValue([rows[0]]);
    window.dispatchEvent(new Event("favorites-changed"));
    expect(await screen.findByRole("link", { name: "Food 0" })).toBeTruthy();
  });
});

describe("useFoodFavorites", () => {
  it("drops stale reloads and old-account reads, and sets state once", async () => {
    const stale = deferred();
    const { result } = renderHook(() => useFoodFavorites());
    await waitFor(() => expect(favorites.list).toHaveBeenCalledTimes(1));
    favorites.list.mockReturnValueOnce(stale.promise);
    act(() => { window.dispatchEvent(new Event("favorites-changed")); });
    favorites.list.mockResolvedValue([row("ref-chicken", "Chicken")]);
    await act(async () => { await result.current.toggle(chicken); });
    expect(favorites.set).toHaveBeenCalledTimes(1);
    expect(favorites.set.mock.calls[0].slice(0, 3)).toEqual(["food", "ref-chicken", true]);
    expect(result.current.isStarred(chicken)).toBe(true);
    await act(async () => { stale.resolve([]); });
    expect(result.current.isStarred(chicken)).toBe(true);

    const late = deferred();
    favorites.list.mockReturnValueOnce(late.promise);
    const switched = renderHook(() => useFoodFavorites()).result;
    act(() => { bindAccount(OTHER); });
    await act(async () => { late.resolve([row("ref-chicken", "Chicken")]); });
    expect(switched.current.isStarred(chicken)).toBe(false);
  });

  it("keeps star on timeout when read confirms, rolls back with error on real failure, and toggles on/off", async () => {
    const { result } = renderHook(() => useFoodFavorites());
    await waitFor(() => expect(favorites.list).toHaveBeenCalledTimes(1));
    favorites.set.mockRejectedValueOnce(new Error("timeout"));
    favorites.list.mockResolvedValue([row("ref-chicken", "Chicken")]);
    await act(async () => { await result.current.toggle(chicken); });
    expect([result.current.isStarred(chicken), result.current.error]).toEqual([true, null]);

    cleanup();
    favorites.list.mockReset().mockResolvedValue([]);
    const failing = renderHook(() => useFoodFavorites()).result;
    await waitFor(() => expect(favorites.list).toHaveBeenCalledTimes(1));
    favorites.set.mockRejectedValueOnce(new Error("idb blocked"));
    await act(async () => { await failing.current.toggle(chicken); });
    expect([failing.current.isStarred(chicken), failing.current.error]).toEqual([false, "Could not star Chicken. Try again."]);

    cleanup();
    markAccountReady(bindAccount(TEST_USER));
    favorites.set.mockReset().mockImplementation(async (_k, id, on) => {
      favorites.list.mockResolvedValue(on ? [row(id, "Rice")] : []);
      return on;
    });
    const toggling = renderHook(() => useFoodFavorites()).result;
    await waitFor(() => expect(favorites.list).toHaveBeenCalled());
    await act(async () => { await toggling.current.toggle(rice); });
    expect(favorites.set).toHaveBeenLastCalledWith("food", "ref-rice", true,
      { name: "Rice", catalogFoodId: null }, expect.anything(), expect.any(String));
    expect(toggling.current.isStarred(rice)).toBe(true);
    await act(async () => { await toggling.current.toggle(rice); });
    expect(favorites.set).toHaveBeenLastCalledWith("food", "ref-rice", false, expect.anything(), expect.anything(), expect.any(String));
    expect(toggling.current.isStarred(rice)).toBe(false);
  });
});

describe("useFoodFavorites tap time", () => {
  it("passes on when the star was tapped, however long finding the food takes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { result } = renderHook(() => useFoodFavorites());
      vi.setSystemTime(new Date("2041-05-01T10:01:00.000Z"));
      await act(async () => {
        const done = result.current.toggle(rice);
        vi.setSystemTime(new Date("2041-05-01T10:04:00.000Z"));
        await done;
      });
      expect(favorites.set.mock.calls[0]?.[5]).toBe("2041-05-01T10:01:00.000Z");
    } finally { vi.useRealTimers(); }
  });
});
