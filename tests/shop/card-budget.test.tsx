// @vitest-environment jsdom
/**
 * Track 2 card-budget gate (Blueprint §3.2) + render proof for all Track 2 cards & sheets:
 * - Asserts <= 2 [data-primary-card] per tabpanel across List, Plan, Pantry, Stores.
 * - Verifies BudgetOverviewCard (under/near/over/no-target/no-prices), BudgetSheet (presets,
 *   custom target, mode deltas, top drivers), PickSheet, IdeasSheet, PlanSheet, PantryPhotoSheet,
 *   StoreCard, and NearbyLunchSheet.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import ShoppingView, { type ShoppingExtras } from "@/components/ShoppingView";
import BudgetOverviewCard from "@/components/shopping/BudgetOverviewCard";
import BudgetSheet from "@/components/shopping/BudgetSheet";
import StoreCard from "@/components/shopping/StoreCard";
import { defaultShoppingDraft } from "@/components/ShoppingControls";
import { identityKey } from "@/lib/shopping/aggregate";
import { localToday } from "@/lib/shopping/labels";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { PriceBookQuote } from "@/lib/shopping/pricing";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { PantryItem, ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { identity } from "../shopping/fixture";

vi.mock("@/components/shopping/StoreMap", async () => {
  const React = await import("react");
  return {
    default: ({
      stores,
      onMarkerSelect,
      overlay,
    }: {
      stores: { id: string; name: string; lat: number; lon: number; distanceM: number }[];
      onMarkerSelect?: (s: { id: string; name: string; lat: number; lon: number; distanceM: number }) => void;
      overlay?: React.ReactNode;
    }) => (
      <div data-testid="mock-store-map">
        {stores.map((s) => (
          <button key={s.id} type="button" onClick={() => onMarkerSelect?.(s)}>
            Pin {s.name}
          </button>
        ))}
        {overlay}
      </div>
    ),
  };
});

const today = localToday();
const draft = defaultShoppingDraft(today, "America/Denver");
const period: ShoppingPeriod = {
  id: "p1",
  userId: "u1",
  ...draft,
  currency: "USD",
  budgetAmount: 100,
  priceMode: "balanced",
  planRevision: 1,
  revision: 1,
};

const eggsId = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const oatsId = identity("oats");
const lines: ShoppingLine[] = [
  {
    id: "l1",
    periodId: "p1",
    origin: "plan",
    name: "Eggs",
    identity: eggsId,
    category: "core",
    needGrams: 1000,
    confirmedStockGrams: 500,
    buyGrams: 500,
    packageGrams: null,
    purchaseConversionStatus: "known",
    sources: [{
      localDate: today,
      slotId: "breakfast",
      recipeId: "r1",
      recipeRevisionId: "rv1",
      ingredientSeq: 1,
      batchId: null,
      requiredGrams: 500,
    }],
    pinned: false,
    checked: false,
    note: null,
    revision: 1,
  },
  {
    id: "l2",
    periodId: "p1",
    origin: "manual",
    name: "Oats",
    identity: oatsId,
    category: "manual",
    needGrams: null,
    confirmedStockGrams: null,
    buyGrams: null,
    packageGrams: null,
    purchaseConversionStatus: "unknown",
    sources: [],
    pinned: false,
    checked: false,
    note: null,
    revision: 1,
  },
];

const stalePantry: PantryItem = {
  id: "pi1",
  userId: "u1",
  name: "Rice",
  identity: identity("rice"),
  confirmedGrams: 400,
  confirmedAt: `${addDays(today, -12)}T12:00:00Z`,
  revision: 2,
  source: "manual",
};

const savedStore: SavedStore = {
  placeId: "st1",
  name: "Valley Market",
  lat: 37.76,
  lon: -122.42,
  aisleOrder: null,
  suggestedOrder: null,
  suggestedAt: null,
  rev: 1,
};

const quotes: PriceBookQuote[] = [
  {
    id: "q1",
    key: identityKey(eggsId),
    storeId: "st1",
    storeName: "Valley Market",
    basis: "package",
    amount: 6,
    quantity: 500,
    unit: "g",
    gramsPerUnit: 500,
    currency: "USD",
    source: "manual",
    observedAt: today,
    createdAt: `${today}T10:00:00Z`,
  },
  {
    id: "q2",
    key: identityKey(eggsId),
    storeId: "st2",
    storeName: "Budget Grocer",
    basis: "package",
    amount: 4.5,
    quantity: 500,
    unit: "g",
    gramsPerUnit: 500,
    currency: "USD",
    source: "manual",
    observedAt: addDays(today, -1),
    createdAt: `${addDays(today, -1)}T10:00:00Z`,
  },
  {
    id: "q3",
    key: identityKey(oatsId),
    storeId: "st1",
    storeName: "Valley Market",
    basis: "package",
    amount: 5,
    quantity: 500,
    unit: "g",
    gramsPerUnit: 500,
    currency: "USD",
    source: "manual",
    observedAt: today,
    createdAt: `${today}T10:00:00Z`,
  },
];

function makeExtras(over: Partial<ShoppingExtras> = {}): ShoppingExtras {
  return {
    prices: { status: "ready", quotes },
    overrides: new Map(),
    readComplete: true,
    moveSection: vi.fn(async () => {}),
    recordQuote: vi.fn(),
    removeQuote: vi.fn(),
    setCurrency: vi.fn(async () => {}),
    setPriceMode: vi.fn(async () => {}),
    setBudget: vi.fn(async () => {}),
    retryPrices: vi.fn(),
    stores: [savedStore],
    editStore: vi.fn(),
    ...over,
  };
}

function makeActions() {
  return {
    preview: vi.fn(),
    patchLine: vi.fn(async () => {}),
    setStoreForLines: vi.fn(async () => []),
    confirmPantry: vi.fn(async () => {}),
    addItems: vi.fn(async () => {}),
    removeLine: vi.fn(async () => {}),
    removePantry: vi.fn(async () => {}),
    reconfirmPantry: vi.fn(async () => {}),
    updatePantry: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
  };
}

function visiblePrimaryCards(container: HTMLElement): HTMLElement[] {
  const panel = container.querySelector('[role="tabpanel"]');
  if (!panel) return [];
  return [...panel.querySelectorAll<HTMLElement>("[data-primary-card]")].filter((el) => {
    let cur: HTMLElement | null = el;
    while (cur && cur !== panel) {
      if (cur.hidden) return false;
      cur = cur.parentElement;
    }
    return true;
  });
}

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.clearAllMocks();
});

describe("Shop 2-card budget across all 4 tabs", () => {
  it("renders at most 2 primary cards on List, Plan, Pantry, and Stores tabs", async () => {
    markAccountReady(bindAccount("11111111-1111-4111-8111-111111111111"));
    const { container } = render(
      <ShoppingView
        period={period}
        lines={lines}
        pantry={[stalePantry]}
        initialDraft={draft}
        actions={makeActions()}
        extras={makeExtras()}
        onPantryPhoto={vi.fn()}
      />,
    );

    // List tab: List + Budget (2)
    expect(visiblePrimaryCards(container).map((el) => el.dataset.primaryCard)).toEqual(["list", "budget"]);
    expect(screen.getByText(/Est\. \$11\.00 · 2 of 2 priced/)).toBeTruthy();

    // Plan tab: This week's meals + Build my list (2)
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    expect(visiblePrimaryCards(container).map((el) => el.dataset.primaryCard)).toEqual(["plan-meals", "plan-build"]);

    // Pantry tab: Have already + Still have it? (2)
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    expect(visiblePrimaryCards(container).map((el) => el.dataset.primaryCard)).toEqual(["pantry-list", "pantry-reconfirm"]);

    // Stores tab: Map + Compare (2)
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    await screen.findByRole("heading", { name: "Compare for this list" });
    expect(visiblePrimaryCards(container).map((el) => el.dataset.primaryCard)).toEqual(["stores-map", "stores-compare"]);
  });

  it("opens PickSheet, IdeasSheet, PlanSheet, PantryPhotoSheet, and NearbyLunchSheet on demand", async () => {
    markAccountReady(bindAccount("11111111-1111-4111-8111-111111111111"));
    render(
      <ShoppingView
        period={period}
        lines={lines}
        pantry={[stalePantry]}
        initialDraft={draft}
        actions={makeActions()}
        extras={makeExtras()}
        onPantryPhoto={vi.fn()}
      />,
    );

    // PickSheet from List
    fireEvent.click(screen.getByRole("button", { name: "Pick from your foods" }));
    expect(await screen.findByRole("dialog", { name: "Pick from your foods" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);

    // IdeasSheet and PlanSheet from Plan
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    fireEvent.click(screen.getByRole("button", { name: /Ideas from what you have/ }));
    expect(await screen.findByRole("dialog", { name: "Ideas from what you have" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);

    fireEvent.click(screen.getByRole("button", { name: "Customize plan" }));
    expect(screen.getByRole("dialog", { name: "Customize meal plan" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);

    // PantryPhotoSheet from Pantry
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    fireEvent.click(screen.getByRole("button", { name: "Snap your pantry" }));
    expect(await screen.findByRole("dialog", { name: "Snap your pantry" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);

    // NearbyLunchSheet and StoreCard from Stores
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    await screen.findByRole("heading", { name: "Compare for this list" });
    fireEvent.click(screen.getByRole("button", { name: /Lunch nearby/ }));
    expect(await screen.findByRole("dialog", { name: "Lunch nearby" })).toBeTruthy();
  });
});

describe("BudgetOverviewCard and BudgetSheet states", () => {
  it("renders under budget, near budget, over budget, no target presets, and no prices empty state", async () => {
    const onOpenSheet = vi.fn();
    const onQuickSetBudget = vi.fn(async () => {});
    const { rerender } = render(
      <BudgetOverviewCard
        period={{ ...period, budgetAmount: 100 }}
        lines={lines}
        prices={{ status: "ready", quotes }}
        readComplete
        today={today}
        onOpenSheet={onOpenSheet}
      />,
    );
    expect(screen.getByText("$11.00")).toBeTruthy();
    expect(screen.getByText("$89.00 left")).toBeTruthy();

    // Near budget (>= 90%)
    rerender(
      <BudgetOverviewCard
        period={{ ...period, budgetAmount: 12 }}
        lines={lines}
        prices={{ status: "ready", quotes }}
        readComplete
        today={today}
        onOpenSheet={onOpenSheet}
      />,
    );
    expect(screen.getByText(/Near budget/)).toBeTruthy();

    // Over budget (attention state + words)
    rerender(
      <BudgetOverviewCard
        period={{ ...period, budgetAmount: 8 }}
        lines={lines}
        prices={{ status: "ready", quotes }}
        readComplete
        today={today}
        onOpenSheet={onOpenSheet}
      />,
    );
    expect(screen.getByText("Over by $3.00")).toBeTruthy();

    // No target set -> preset chips inline
    rerender(
      <BudgetOverviewCard
        period={{ ...period, budgetAmount: null }}
        lines={lines}
        prices={{ status: "ready", quotes }}
        readComplete
        today={today}
        onOpenSheet={onOpenSheet}
        onQuickSetBudget={onQuickSetBudget}
      />,
    );
    expect(screen.getByText("Set a weekly budget")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "$120" })); });
    expect(onQuickSetBudget).toHaveBeenCalledWith(120);

    // No prices -> never shows $0
    rerender(
      <BudgetOverviewCard
        period={{ ...period, budgetAmount: 100 }}
        lines={lines}
        prices={{ status: "ready", quotes: [] }}
        readComplete
        today={today}
        onOpenSheet={onOpenSheet}
      />,
    );
    expect(screen.getByText("Add prices to see your total")).toBeTruthy();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  it("BudgetSheet saves target presets, custom target, mode deltas, and top cost drivers", async () => {
    const onSetBudget = vi.fn(async () => {});
    const onSetPriceMode = vi.fn(async () => {});
    const onSetCurrency = vi.fn(async () => {});
    const onSelectLine = vi.fn();
    const onClose = vi.fn();
    render(
      <BudgetSheet
        period={period}
        lines={lines}
        prices={{ status: "ready", quotes }}
        readComplete
        today={today}
        onSetBudget={onSetBudget}
        onSetCurrency={onSetCurrency}
        onSetPriceMode={onSetPriceMode}
        onSelectLine={onSelectLine}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Weekly budget" });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "$90" })); });
    expect(onSetBudget).toHaveBeenCalledWith(90);

    fireEvent.change(within(dialog).getByLabelText("Custom target"), { target: { value: "135" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save" })); });
    expect(onSetBudget).toHaveBeenCalledWith(135);

    // Mode deltas show Save money cheaper (-$1.50) and Premium same
    expect(within(dialog).getAllByText(/−\$1\.50/).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText(/same/).length).toBeGreaterThan(0);

    // Top drivers list Eggs and Oats
    const drivers = within(dialog).getByRole("list", { name: "Top cost drivers" });
    expect(within(drivers).getByText("Eggs")).toBeTruthy();
    fireEvent.click(within(drivers).getAllByRole("button", { name: "View" })[0]);
    expect(onSelectLine).toHaveBeenCalledWith("l1");
  });
});

describe("StoreCard floating overlay", () => {
  it("shows store name, distance, estimated total, favorite toggle, Set as my store, and Directions", () => {
    const onToggleFavorite = vi.fn();
    const onSetAsMyStore = vi.fn();
    const onClose = vi.fn();
    render(
      <StoreCard
        store={{ id: "st1", name: "Valley Market", lat: 37.76, lon: -122.42, distanceM: 650 }}
        isSaved={false}
        isMyStore={false}
        estimatedLabel="Est. $82.10 for this list"
        onToggleFavorite={onToggleFavorite}
        onSetAsMyStore={onSetAsMyStore}
        onClose={onClose}
      />,
    );
    expect(screen.getByText("Valley Market")).toBeTruthy();
    expect(screen.getByText(/650 m · Est\. \$82\.10 for this list/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save Valley Market to favorites" }));
    expect(onToggleFavorite).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Set as my store" }));
    expect(onSetAsMyStore).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: /Directions/ }).getAttribute("href")).toContain("openstreetmap.org");
  });
});
