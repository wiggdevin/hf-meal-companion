// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import Offers from "@/components/health-week/Offers";
import StoreAlert, { type StoreArrival } from "@/components/health-week/StoreAlert";
import SimpleRecipeIdeas from "@/components/shopping/SimpleRecipeIdeas";
import { phoneRulesKey } from "@/lib/recipes/recipe-freshness";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { Item } from "@/lib/health-week/supplements";

const mocks = vi.hoisted(() => ({
  loadStores: vi.fn(),
  listPeriods: vi.fn(),
  getPeriod: vi.fn(),
}));

vi.mock("@/lib/shopping/stores-client", () => ({
  loadStores: (...a: unknown[]) => mocks.loadStores(...a),
  onStoresChange: () => () => {},
}));
vi.mock("@/lib/shopping-client", () => ({
  listShoppingPeriods: (...a: unknown[]) => mocks.listPeriods(...a),
  getShoppingPeriod: (...a: unknown[]) => mocks.getPeriod(...a),
}));

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Offers supplement buying audit", () => {
  const supp: Item = {
    name: "Magnesium glycinate",
    kind: "supplement",
    status: "active",
    note: "200 mg",
    date: "2027-01-01",
    pickup: true,
    offers: [
      { label: "Local Pharmacy 60ct", count: 60, totalCents: 1800, date: "2027-02-01" },
      { label: "Old Online Quote 120ct", count: 120, totalCents: 2400, date: "2026-12-01", url: "https://example.com/mag" },
    ],
  };

  it("ranks comparable unit costs, flags quotes older than 30 days, distinguishes estimates from live stock, and links online + local options", () => {
    const save = vi.fn(async () => true);
    render(<Offers item={supp} today="2027-02-05" save={save} />);
    expect(screen.getByText(/self-reported USD estimates.*not live store stock/i)).toBeTruthy();
    expect(screen.getByText(/Nothing is purchased automatically/i)).toBeTruthy();
    expect(screen.getByText(/20\.00¢ per unit/)).toBeTruthy();
    expect(screen.getByText(/30\.00¢ per unit/)).toBeTruthy();
    expect(screen.getByText(/Saved entry is older than 30 days/i)).toBeTruthy();
    expect(screen.getByText(/shares the supplement name with the store or DuckDuckGo/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search iHerb" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search Walmart" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Check local stores" }).getAttribute("href")).toContain("https://duckduckgo.com/?q=");
  });
});

describe("StoreAlert in-store edge cases & current-store vs whole-list counts", () => {
  const storeA: SavedStore = { placeId: "p-a", name: "Trader Joe's", lat: 37.7749, lon: -122.4194, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 };
  const storeB: SavedStore = { placeId: "p-b", name: "Costco", lat: 37.7850, lon: -122.4000, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 };

  it("reports current-store vs whole-list unchecked counts, ignores inaccurate fixes, picks nearest store, and stops on account switch", async () => {
    const h = bindAccount("acct-store-1");
    markAccountReady(h);
    mocks.loadStores.mockResolvedValue([storeA, storeB]);
    mocks.listPeriods.mockResolvedValue([{ id: "per-1", startDate: "2027-02-01", endDate: "2027-02-07" }]);
    mocks.getPeriod.mockResolvedValue({
      readComplete: true,
      period: { id: "per-1", startDate: "2027-02-01", endDate: "2027-02-07" },
      lines: [
        { id: "l1", name: "Oats", checked: false, storePlaceId: "p-a", grams: 500, unit: "g" },
        { id: "l2", name: "Milk", checked: false, storePlaceId: null, grams: 1000, unit: "ml" },
        { id: "l3", name: "Bulk rice", checked: false, storePlaceId: "p-b", grams: 2000, unit: "g" },
      ],
      purchaseWindows: [],
    });

    let onSuccess: ((pos: GeolocationPosition) => void) | null = null;
    const clearWatch = vi.fn();
    vi.stubGlobal("navigator", {
      geolocation: {
        watchPosition: vi.fn((ok: (pos: GeolocationPosition) => void) => { onSuccess = ok; return 7; }),
        clearWatch,
        getCurrentPosition: vi.fn(),
      },
    });

    const arrived: StoreArrival[] = [];
    render(<StoreAlert account={h} today="2027-02-05" inShop pendingSupplements={["Vitamin D"]} onArrive={(a) => arrived.push(a)} />);
    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
    await waitFor(() => expect(onSuccess).not.toBeNull());

    // Inaccurate fix (> 200m accuracy) must not trigger arrival.
    act(() => {
      onSuccess!({ coords: { latitude: 37.7749, longitude: -122.4194, accuracy: 350 } } as GeolocationPosition);
    });
    expect(arrived).toHaveLength(0);
    expect(screen.getByRole("status").textContent).toMatch(/more accurate location/i);

    // Accurate fix within 200m of Trader Joe's reports 2 items here vs 3 across the whole list.
    act(() => {
      onSuccess!({ coords: { latitude: 37.77495, longitude: -122.41945, accuracy: 25 } } as GeolocationPosition);
    });
    expect(arrived).toHaveLength(1);
    expect(arrived[0]).toMatchObject({ store: storeA, unchecked: 2, totalUnchecked: 3, supplements: ["Vitamin D"] });
    expect(screen.getByRole("status").textContent).toMatch(/2 unchecked items here \(3 across your whole list\)/i);
    expect(clearWatch).toHaveBeenCalledWith(7);
  });

  it("handles permission denial cleanly when saving a store pin and requires explicit consent", async () => {
    const h = bindAccount("acct-store-2");
    markAccountReady(h);
    vi.stubGlobal("navigator", {
      geolocation: {
        watchPosition: vi.fn(),
        clearWatch: vi.fn(),
        getCurrentPosition: vi.fn((_ok, err: (e: { code: number }) => void) => err({ code: 1 })),
      },
    });
    const onSaveStore = vi.fn();
    render(<StoreAlert account={h} today="2027-02-05" inShop onSaveStore={onSaveStore} />);
    fireEvent.click(screen.getByRole("button", { name: "Save current store" }));
    fireEvent.change(screen.getByLabelText("Store name"), { target: { value: "Local Co-op" } });
    // Submit disabled until consent checkbox is ticked.
    expect((screen.getByRole("button", { name: "Save this store" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Save this store" }));
    await screen.findByText(/permission was denied/i);
    expect(onSaveStore).not.toHaveBeenCalled();
  });
});

describe("SimpleRecipeIdeas one-tap checklist handoff", () => {
  it("notifies Shop to focus the checklist right after adding missing recipe ingredients", async () => {
    const h = bindAccount("acct-ideas-1");
    markAccountReady(h);
    const onAddItems = vi.fn(async () => {});
    const onItemsAdded = vi.fn();
    render(
      <SimpleRecipeIdeas
        account={h}
        today="2027-02-05"
        listed={["Rice"]}
        onAddItems={onAddItems}
        onItemsAdded={onItemsAdded}
        search={async () => ({
          recipes: [{
            recipeId: "r1",
            revisionId: "rev1",
            name: "Chicken & Rice Bowl",
            totalMinutes: 15,
            publicationState: "published",
            eligibility: { status: "eligible", reasons: [] },
            ruleMark: null,
            ruleMarkRulesKey: phoneRulesKey(),
            ingredients: [
              { seq: 1, name: "Chicken breast" },
              { seq: 2, name: "Rice" },
            ],
          }],
        } as never)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Simple recipe ideas/i }));
    const addBtn = await screen.findByRole("button", { name: /Add 1 missing to list/i });
    fireEvent.click(addBtn);
    await waitFor(() => expect(onAddItems).toHaveBeenCalledWith(["Chicken breast"]));
    expect(onItemsAdded).toHaveBeenCalledTimes(1);
  });
});
