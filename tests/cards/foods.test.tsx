// @vitest-environment jsdom
/** Render spec for Foods tab cards: FavoritesStrip, MyFoods, AvoidRules, and RecipesSection. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup as html } from "react-dom/server";
import type { Food } from "@/lib/foods";
import type { Profile } from "@/lib/constraints-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { clickBtn, has, remount } from "./_kit";

const listFavorites = vi.fn();
const listRecipes = vi.fn();
const toggleFavorite = vi.fn();
const { saveFoodEditsMock } = vi.hoisted(() => ({ saveFoodEditsMock: vi.fn() }));
const seeded: { foods: Record<string, Food> } = { foods: {} };

vi.mock("@/lib/foods/prefs-client", async (orig) => {
  const actual = await orig<typeof import("@/lib/foods/prefs-client")>();
  return { ...actual, saveFoodEdits: (...args: Parameters<typeof actual.saveFoodEdits>) => saveFoodEditsMock(...args) };
});
vi.mock("@/lib/favorites-client", () => ({ listFavorites: () => listFavorites(), toggleFavorite: (...a: unknown[]) => toggleFavorite(...a) }));
vi.mock("@/lib/store", async (orig) => {
  const actual = await orig<typeof import("@/lib/store")>();
  return { ...actual, loadStore: () => ({ ...actual.defaultStore(), foods: seeded.foods }) };
});
vi.mock("@/lib/recipes-client", async (orig) => ({
  recipeServingNutrition: (await orig<typeof import("@/lib/recipes-client")>()).recipeServingNutrition,
  listRecipes: () => listRecipes(), saveRecipe: vi.fn(), deleteRecipe: vi.fn(),
}));

const FavoritesStrip = (await import("@/components/FavoritesStrip")).default;
const AvoidRules = (await import("@/components/AvoidRules")).default;
const RecipesSection = (await import("@/components/RecipesSection")).default;
const { default: EatsFoods, AvoidFoods, foodMembershipError, foodMembershipNotice } = await import("@/components/MyFoods");
const { FOOD_MEMBERSHIP_SAVE_MESSAGE, FOOD_MEMBERSHIP_TRUNCATED_MESSAGE } = await import("@/lib/foods/prefs-client");

const MANY = Array.from({ length: 13 }, (_, i) => ({ kind: "food" as const, id: `f${i}`, name: `Food ${i}`, sort: i + 1 }));
const food = (over: Partial<Food>) => ({ id: over.id ?? "f1", name: over.name ?? "Oats", role: "carb", unit: "g",
  perUnit: { protein: 0.1, carbs: 0.6, fat: 0.07 }, status: "eats", updatedAt: "2026-09-20T00:00:00.000Z", ...over } as Food);
const seed = (foods: Food[]) => { seeded.foods = Object.fromEntries(foods.map((f) => [f.id, f])); };

beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER);
  listFavorites.mockReset().mockResolvedValue([]); listRecipes.mockReset().mockResolvedValue([]);
  toggleFavorite.mockReset().mockResolvedValue(undefined);
  saveFoodEditsMock.mockReset().mockResolvedValue({ syncing: false, membership: null });
  localStorage.clear(); seeded.foods = {};
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Foods tab cards", () => {
  it("FavoritesStrip handles empty, read failed, pinned, and expanded", async () => {
    const { container } = render(<FavoritesStrip />);
    await waitFor(() => expect(listFavorites).toHaveBeenCalled());
    expect(container.textContent).toBe("");
    listFavorites.mockRejectedValue(new Error("blocked"));
    remount(<FavoritesStrip />); await screen.findByText("Couldn't load favorites.");
    has(html(<FavoritesStrip initial={MANY} />), ["Food 0", "All (13)"], ["Food 12"]);
    listFavorites.mockResolvedValue(MANY);
    remount(<FavoritesStrip initial={MANY} />);
    fireEvent.click(await screen.findByText("All (13)"));
    await screen.findByText("Food 12"); expect(screen.queryByText("All (13)")).toBeNull();
  });
  it("MyFoods handles empty, eats, avoid, note edit, save error, and truncated notice", async () => {
    seed([]); render(<EatsFoods />); await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeTruthy());
    seed([food({ name: "Oats", role: "carb", status: "eats" })]); remount(<EatsFoods />); await screen.findByText("Oats");
    seed([]); remount(<AvoidFoods />); await screen.findByText("Nothing here. Add one below, or move a food here from Favorites.");
    seed([food({ id: "f2", name: "Raw onion", status: "avoid", note: "Old note" })]);
    const onAvoidSaved = vi.fn(); remount(<AvoidFoods onAvoidSaved={onAvoidSaved} />);
    await screen.findByText("Raw onion"); clickBtn("Edit Raw onion");
    fireEvent.change(screen.getByRole("textbox", { name: "Note to self" }), { target: { value: "New note" } });
    clickBtn("Save changes"); await waitFor(() => expect(saveFoodEditsMock).toHaveBeenCalledTimes(1));
    await screen.findByText("Changes saved."); expect(onAvoidSaved).not.toHaveBeenCalled();
    expect(foodMembershipError(new Error("nope"))).toBe(FOOD_MEMBERSHIP_SAVE_MESSAGE);
    expect([foodMembershipNotice({ truncated: true }), foodMembershipNotice({ truncated: false }), foodMembershipNotice(null)])
      .toEqual([FOOD_MEMBERSHIP_TRUNCATED_MESSAGE, null, null]);
  });
  it("AvoidRules handles no rules, populated, unread, load failed, and offline", async () => {
    const profile = (over: Partial<Profile> = {}) => ({ avoid_allergens: [], banned_categories: [], conditions: [], ...over } as Profile);
    has(html(<AvoidRules initial={profile()} />), ["No food rules yet", "Add a rule"]);
    has(html(<AvoidRules initial={profile({ avoid_allergens: ["gluten"] })} />), ["Allergens"], ["No food rules yet"]);
    has(html(<AvoidRules />), [/Checking your rules…|Your rules load when you are back online\./], ["No food rules yet"]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("no", { status: 500 }) as never);
    render(<AvoidRules />); await screen.findByText("Could not load your rules.");
    expect(screen.queryByText("No food rules yet")).toBeNull(); expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    vi.restoreAllMocks(); vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    remount(<AvoidRules />); await screen.findByText("Your rules load when you are back online.");
  });
  it("RecipesSection handles empty, populated, and no calories", async () => {
    render(<RecipesSection />); await screen.findByText(/Nothing saved yet\./);
    listRecipes.mockResolvedValue([{ id: "r1", name: "Tray bake", servings: 4, rev: 2, nutrients_per_serving: { energy_kcal: 520, coverage: 1 }, items: [] }]);
    remount(<RecipesSection />); await screen.findByText("Tray bake");
    has((await screen.findByText(/^4 servings/)).textContent ?? "", [/520.*kcal a serving/], [/at least|version/]);
    listRecipes.mockResolvedValue([{ id: "r2", name: "Soup", servings: 2, rev: 1, nutrients_per_serving: {}, items: [] }]);
    remount(<RecipesSection />); has((await screen.findByText(/^2 servings/)).textContent ?? "", [], [/kcal a serving|0 kcal/]);
  });
});
