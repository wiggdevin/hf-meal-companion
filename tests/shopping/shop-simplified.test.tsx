// @vitest-environment jsdom
/** Simplified /shop experience: primary actionable list, visible estimate & pickups, tucked customization, voluntary StoreAlert arrival/save, and 2-3 safe recipe ideas. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StoreAlert, { type SaveStoreInput } from "@/components/health-week/StoreAlert";
import ShoppingRoot from "@/components/ShoppingRoot";
import SimpleRecipeIdeas from "@/components/shopping/SimpleRecipeIdeas";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { emptySnapshot } from "@/lib/health-week/schema";
import type { RecipeCandidate, RecipeIngredient } from "@/lib/recipe-catalog/types";
import { phoneRulesKey } from "@/lib/recipes/recipe-freshness";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { localToday } from "@/lib/shopping/labels";
import { MAX_RECIPE_IDEAS, simpleCatalogIdeas, simpleMealIdeas } from "@/lib/shopping/recipe-ideas";
import type { PlannedPart } from "@/lib/shopping/week/foods";
import { bindReady, btn, clickBtn, mkLine, mkPeriod, mkStore, qTxt, rgn, USER } from "./_s3_ui";

const api = vi.hoisted(() => ({
  listShoppingPeriods: vi.fn(),
  getShoppingPeriod: vi.fn(),
  listPantry: vi.fn(),
  addManualShoppingLine: vi.fn(),
}));
const storesApi = vi.hoisted(() => ({
  loadStores: vi.fn(),
  saveStore: vi.fn(),
}));
const weekApi = vi.hoisted(() => ({
  readWeek: vi.fn(),
  stampNow: vi.fn(),
}));

vi.mock("@/lib/shopping-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping-client")>()),
  listShoppingPeriods: api.listShoppingPeriods,
  getShoppingPeriod: api.getShoppingPeriod,
  listPantry: api.listPantry,
  addManualShoppingLine: api.addManualShoppingLine,
}));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()),
  loadStores: storesApi.loadStores,
  saveStore: storesApi.saveStore,
  importStores: async () => null,
}));
vi.mock("@/lib/shopping/price-book-client", () => ({
  loadOverrides: async () => new Map(),
  writeOverride: vi.fn(),
}));
vi.mock("@/lib/shopping/week/load", () => ({
  WEEK_DAYS_MAX: 14,
  readWeek: weekApi.readWeek,
  stampNow: weekApi.stampNow,
}));
vi.mock("@/lib/recipe-access-client", () => ({
  useRecipeAccess: () => ({ enabled: true, loading: false, unavailable: false, retry: () => {} }),
}));
vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));

const TODAY = localToday();
const EMPTY_AVOIDS = { key: "none", families: new Set<string>(), ids: new Set<unknown>() };

const ingredient = (seq: number, name: string): RecipeIngredient => ({
  seq,
  name,
  foodRefId: null,
  catalogFoodRevisionId: null,
  quantity: 1,
  unit: "cup",
  grams: 150,
  state: "as_purchased",
  required: true,
  purchaseGrams: 150,
  purchaseConversionStatus: "known",
  nutrition: {},
  allergenEvidence: {},
});

const recipe = (
  id: string,
  name: string,
  names: string[],
  over: Partial<RecipeCandidate> = {},
): RecipeCandidate => ({
  sourceKind: "shared",
  recipeId: id,
  revisionId: `${id}-v1`,
  publicationState: "published",
  withdrawalReason: null,
  name,
  cuisine: null,
  dishTags: [],
  activeMinutes: 10,
  totalMinutes: 15,
  effort: "minimal",
  servings: 1,
  yieldGrams: 300,
  yieldStatus: "known",
  minServingFraction: 0.5,
  maxServingFraction: 2,
  ingredients: names.map((n, i) => ingredient(i + 1, n)),
  steps: [{ seq: 1, text: "Cook and serve." }],
  nutritionPerServing: {},
  source: {
    author: "Test",
    sourceUrl: null,
    rightsKind: "original",
    rightsRecord: "test",
    sourceRevision: "1",
    kitchenTested: true,
  },
  eligibility: { status: "eligible", reasons: [] },
  ruleMark: null,
  ruleMarkRulesKey: phoneRulesKey(),
  ...over,
});

beforeEach(() => {
  bindReady(USER);
  for (const fn of [...Object.values(api), ...Object.values(storesApi), ...Object.values(weekApi)]) fn.mockReset();
  api.listShoppingPeriods.mockResolvedValue([]);
  api.getShoppingPeriod.mockResolvedValue({ period: null, lines: [], readComplete: true });
  api.listPantry.mockResolvedValue([]);
  storesApi.loadStores.mockResolvedValue([]);
  weekApi.stampNow.mockResolvedValue("same");
  weekApi.readWeek.mockResolvedValue({
    today: TODAY,
    metric: true,
    avoid: [],
    pantry: [],
    liked: [],
    eaten: new Set(),
    sure: true,
    stamp: () => "same",
    holds: async () => true,
    propose: async () => null,
    parts: async () => [
      {
        mealKey: `${TODAY}:meal-1`,
        name: "Chicken breast",
        qty: 500,
        unit: "g",
        role: "protein",
        mark: null,
        grams: 500,
        of: { localDate: TODAY, slotId: "meal-1", recipeId: null, recipeRevisionId: null, ingredientSeq: 1 },
      },
      {
        mealKey: `${TODAY}:meal-1`,
        name: "Brown rice",
        qty: 300,
        unit: "g",
        role: "carb",
        mark: null,
        grams: 300,
        of: { localDate: TODAY, slotId: "meal-1", recipeId: null, recipeRevisionId: null, ingredientSeq: 2 },
      },
    ],
  });
});

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("simple safe recipe ideas", () => {
  it("returns at most 3 safe catalog recipes, drops avoided/unsafe ones, and computes missing ingredients", () => {
    const pool = [
      recipe("r1", "Chicken rice bowl", ["Chicken breast", "Brown rice", "Water"]),
      recipe("r2", "Egg scramble", ["Eggs", "Spinach"]),
      recipe("r3", "Tofu stir fry", ["Tofu", "Broccoli"]),
      recipe("r4", "Salmon plate", ["Salmon", "Asparagus"]),
      recipe("r5", "Peanut noodles", ["Peanuts", "Rice noodles"]),
      recipe("r6", "Slow stew", ["Beef", "Carrots"], { totalMinutes: 45 }),
      recipe("r7", "Blocked dish", ["Shrimp", "Rice"], { eligibility: { status: "blocked", reasons: [{ code: "allergy", message: "Shellfish" }] } }),
    ];
    const avoids = { key: "peanuts", families: new Set(["peanut"]), ids: new Set<unknown>() };
    const ideas = simpleCatalogIdeas(pool, "2027-01-01", () => true, avoids, ["Brown rice"]);
    expect(ideas).toHaveLength(MAX_RECIPE_IDEAS);
    expect(ideas.map((i) => i.name)).not.toContain("Peanut noodles");
    expect(ideas.map((i) => i.name)).not.toContain("Slow stew");
    expect(ideas.map((i) => i.name)).not.toContain("Blocked dish");
    const bowl = ideas.find((i) => i.id === "r1");
    if (bowl) {
      expect(bowl.ingredients).toEqual(["Chicken breast", "Brown rice"]);
      expect(bowl.missing).toEqual(["Chicken breast"]);
    }
  });

  it("derives at most 3 safe meal ideas from cleared planned parts and skips avoided foods", () => {
    const of = (date: string) => ({ localDate: date, slotId: "meal-1", recipeId: null, recipeRevisionId: null, ingredientSeq: 1 });
    const parts: PlannedPart[] = [
      { mealKey: "d1", name: "Chicken breast", qty: 200, unit: "g", role: "protein", mark: null, of: of("2027-01-01") },
      { mealKey: "d1", name: "Brown rice", qty: 150, unit: "g", role: "carb", mark: null, of: of("2027-01-01") },
      { mealKey: "d2", name: "Greek yogurt", qty: 200, unit: "g", role: "protein", mark: null, of: of("2027-01-02") },
      { mealKey: "d2", name: "Blueberries", qty: 100, unit: "g", role: "carb", mark: null, of: of("2027-01-02") },
    ];
    const ideas = simpleMealIdeas(parts, EMPTY_AVOIDS, ["Brown rice"]);
    expect(ideas.length).toBeGreaterThanOrEqual(2);
    expect(ideas.length).toBeLessThanOrEqual(MAX_RECIPE_IDEAS);
    expect(ideas[0].missing).toEqual(["Chicken breast"]);
  });

  it("stays closed without fetching until opened, then adds only missing ingredients in one tap", async () => {
    const account = bindAccount(USER);
    const search = vi.fn(async () => ({
      recipes: [
        recipe("r1", "Egg scramble", ["Eggs", "Spinach"]),
        recipe("r2", "Oat bowl", ["Oats", "Blueberries"]),
      ],
      count: 2,
      limitations: [],
    }));
    const onAddItems = vi.fn(async () => {});
    render(
      <SimpleRecipeIdeas
        account={account}
        today="2027-01-01"
        listed={["Eggs"]}
        onAddItems={onAddItems}
        search={search}
      />,
    );
    expect(search).not.toHaveBeenCalled();

    clickBtn(/Simple recipe ideas/);
    expect(await screen.findByText("Egg scramble")).toBeTruthy();
    expect(screen.getByText("Oat bowl")).toBeTruthy();

    fireEvent.click(btn("Add 1 missing to list for Egg scramble"));
    await waitFor(() => expect(onAddItems).toHaveBeenCalledWith(["Spinach"]));
  });
});

describe("StoreAlert voluntary in-shop location and save current store", () => {
  it("never asks for location automatically, requires explicit consent to save current store, and exits cleanly", async () => {
    const account = bindAccount(USER);
    const getCurrentPosition = vi.fn((ok: PositionCallback) => ok({
      coords: { latitude: 40.71284, longitude: -74.00604, accuracy: 25 },
    } as GeolocationPosition));
    const watchPosition = vi.fn(() => 99);
    const clearWatch = vi.fn();
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), {
      geolocation: { getCurrentPosition, watchPosition, clearWatch },
    }));
    const onSaveStore = vi.fn(async (input: SaveStoreInput) => mkStore(input.placeId, input.name, { lat: input.lat, lon: input.lon }));

    render(<StoreAlert account={account} today="2027-01-01" inShop onSaveStore={onSaveStore} />);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(watchPosition).not.toHaveBeenCalled();

    clickBtn("Save current store");
    const submit = btn("Save this store");
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Store name"), { target: { value: "Corner Market" } });
    expect(submit.disabled).toBe(true);

    // Clean cancel exits without touching geolocation.
    clickBtn("Cancel");
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Store name")).toBeNull();

    // Explicit consent enables saving the current store.
    clickBtn("Save current store");
    fireEvent.change(screen.getByLabelText("Store name"), { target: { value: "Corner Market" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Save this store name and my current location/ }));
    expect(btn("Save this store").disabled).toBe(false);
    fireEvent.click(btn("Save this store"));

    await waitFor(() => expect(onSaveStore).toHaveBeenCalledWith({
      placeId: expect.stringMatching(/^local:/),
      name: "Corner Market",
      lat: 40.7128,
      lon: -74.006,
    }));
    expect(await screen.findByText(/Saved Corner Market/)).toBeTruthy();
  });

  it("checks local proximity while page open and fires onArrive on arrival", async () => {
    const account = bindAccount(USER);
    const watchPosition = vi.fn((_cb: PositionCallback) => 42);
    const clearWatch = vi.fn();
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), {
      geolocation: { watchPosition, clearWatch },
    }));
    const saved = mkStore("st1", "Valley Market", { lat: 37.76, lon: -122.42 });
    storesApi.loadStores.mockResolvedValue([saved]);
    const onArrive = vi.fn();

    render(
      <StoreAlert
        account={account}
        today="2027-01-01"
        inShop
        store={saved}
        pendingSupplements={["Vitamin D"]}
        onArrive={onArrive}
      />,
    );
    expect(watchPosition).not.toHaveBeenCalled();
    clickBtn("Use my location");
    await waitFor(() => expect(watchPosition).toHaveBeenCalledOnce());

    act(() => {
      watchPosition.mock.calls[0][0]({
        coords: { latitude: 37.76, longitude: -122.42, accuracy: 25 },
      } as GeolocationPosition);
    });

    expect(clearWatch).toHaveBeenCalledWith(42);
    expect(onArrive).toHaveBeenCalledWith({
      store: saved,
      unchecked: null,
      supplements: ["Vitamin D"],
    });
  });
});

describe("simplified /shop layout and arrival flow", () => {
  it("keeps actionable list primary, estimate and pickups immediately visible, customization tucked, and brings list up on arrival", async () => {
    const week = mkPeriod("p1", TODAY, addDays(TODAY, 6), "Weekly shop");
    const saved = mkStore("st1", "Valley Market", { lat: 37.76, lon: -122.42 });
    api.listShoppingPeriods.mockResolvedValue([week]);
    api.getShoppingPeriod.mockResolvedValue({
      period: week,
      lines: [mkLine({ id: "l1", name: "Oats", storePlaceId: "st1" })],
      readComplete: true,
    });
    storesApi.loadStores.mockResolvedValue([saved]);

    const snapshot = {
      ...emptySnapshot(TODAY),
      items: [{ name: "Magnesium", date: TODAY, kind: "supplement" as const, status: "planned" as const, note: "Night", pickup: true }],
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url) === "/api/health/routine") return Response.json({ snapshot, rev: 1 });
      return Response.json({});
    }));

    const watchPosition = vi.fn((_cb: PositionCallback) => 77);
    const clearWatch = vi.fn();
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), {
      geolocation: { watchPosition, clearWatch },
    }));

    render(<main><ShoppingRoot /></main>);
    const listRegion = await screen.findByRole("region", { name: "Shopping list" });
    expect(within(listRegion).getByRole("checkbox", { name: "Oats, to buy" })).toBeTruthy();

    // Estimate and private pickups are immediately visible in open details.
    const pickupBtn = await screen.findByRole("button", { name: "Picked up Magnesium" });
    expect(pickupBtn.closest("details")?.open).toBe(true);
    expect(await screen.findByText(/Priced subtotal/)).toBeTruthy();

    // Actionable ShoppingList comes before ShopRoutine in DOM order.
    expect(Boolean(listRegion.compareDocumentPosition(pickupBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    // Optional customization is tucked away behind a closed disclosure.
    expect(qTxt(/Ingredients and quantities/)).toBeNull();
    expect(qTxt(/Schedule a shopping reminder/)).toBeNull();
    expect(btn(/Customize & weekly options/).getAttribute("aria-expanded")).toBe("false");

    // Card budget and single primary CTA preserved.
    const cards = [...document.querySelectorAll<HTMLElement>("[data-primary-card]")].map((el) => el.dataset.primaryCard);
    const primaryBtns = [...document.querySelectorAll("main .btn-primary")].map((el) => el.textContent);
    expect(cards).toEqual(["week", "list"]);
    expect(primaryBtns).toHaveLength(1);

    // Arrival brings the actionable list up with a clean Done exit.
    clickBtn("Use my location");
    await waitFor(() => expect(watchPosition).toHaveBeenCalledOnce());
    act(() => {
      watchPosition.mock.calls[0][0]({
        coords: { latitude: 37.76, longitude: -122.42, accuracy: 20 },
      } as GeolocationPosition);
    });
    expect(await within(listRegion).findByText("At Valley Market")).toBeTruthy();
    expect(within(listRegion).getByText(/1 item left on your list/)).toBeTruthy();
    expect(within(listRegion).getByText(/Private pickups: Magnesium/)).toBeTruthy();
    fireEvent.click(within(listRegion).getByRole("button", { name: "Done" }));
    expect(within(listRegion).queryByText("At Valley Market")).toBeNull();
  });
});
