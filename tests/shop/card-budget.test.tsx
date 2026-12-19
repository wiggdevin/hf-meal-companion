// @vitest-environment jsdom
/** Track 2 card-budget gate (<= 2 [data-primary-card] per tabpanel) + render proof for Budget/Store cards and sheets. */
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

vi.mock("@/components/shopping/StoreMap", async () => ({
  default: ({ stores, onMarkerSelect, overlay }: {
    stores: { id: string; name: string; lat: number; lon: number; distanceM: number }[];
    onMarkerSelect?: (s: { id: string; name: string; lat: number; lon: number; distanceM: number }) => void;
    overlay?: React.ReactNode;
  }) => (
    <div data-testid="mock-store-map">
      {stores.map((s) => <button key={s.id} type="button" onClick={() => onMarkerSelect?.(s)}>Pin {s.name}</button>)}
      {overlay}
    </div>
  ),
}));

const today = localToday();
const draft = defaultShoppingDraft(today, "America/Denver");
const period: ShoppingPeriod = { id: "p1", userId: "u1", ...draft, currency: "USD", budgetAmount: 100, priceMode: "balanced", planRevision: 1, revision: 1 };
const eggsId = { ...identity("eggs"), foodDbId: "egg-whole-large" };
const oatsId = identity("oats");
const lines: ShoppingLine[] = [
  { id: "l1", periodId: "p1", origin: "plan", name: "Eggs", identity: eggsId, category: "core", needGrams: 1000,
    confirmedStockGrams: 500, buyGrams: 500, packageGrams: null, purchaseConversionStatus: "known",
    sources: [{ localDate: today, slotId: "breakfast", recipeId: "r1", recipeRevisionId: "rv1", ingredientSeq: 1, batchId: null, requiredGrams: 500 }],
    pinned: false, checked: false, note: null, revision: 1 },
  { id: "l2", periodId: "p1", origin: "manual", name: "Oats", identity: oatsId, category: "manual", needGrams: null,
    confirmedStockGrams: null, buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown",
    sources: [], pinned: false, checked: false, note: null, revision: 1 },
];
const stalePantry: PantryItem = { id: "pi1", userId: "u1", name: "Rice", identity: identity("rice"), confirmedGrams: 400,
  confirmedAt: `${addDays(today, -12)}T12:00:00Z`, revision: 2, source: "manual" };
const savedStore: SavedStore = { placeId: "st1", name: "Valley Market", lat: 37.76, lon: -122.42, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 };
const mkQuote = (id: string, idObj: Parameters<typeof identityKey>[0], storeId: string, storeName: string, amount: number, dayOffset = 0): PriceBookQuote => {
  const observedAt = addDays(today, dayOffset);
  return { id, key: identityKey(idObj), storeId, storeName, basis: "package", amount, quantity: 500, unit: "g",
    gramsPerUnit: 500, currency: "USD", source: "manual", observedAt, createdAt: `${observedAt}T10:00:00Z` };
};
const quotes: PriceBookQuote[] = [
  mkQuote("q1", eggsId, "st1", "Valley Market", 6),
  mkQuote("q2", eggsId, "st2", "Budget Grocer", 4.5, -1),
  mkQuote("q3", oatsId, "st1", "Valley Market", 5),
];

const makeExtras = (over: Partial<ShoppingExtras> = {}): ShoppingExtras => ({
  prices: { status: "ready", quotes }, overrides: new Map(), readComplete: true,
  moveSection: vi.fn(async () => {}), recordQuote: vi.fn(), removeQuote: vi.fn(),
  setCurrency: vi.fn(async () => {}), setPriceMode: vi.fn(async () => {}), setBudget: vi.fn(async () => {}),
  retryPrices: vi.fn(), stores: [savedStore], editStore: vi.fn(), ...over,
});
const makeActions = () => ({
  preview: vi.fn(), patchLine: vi.fn(async () => {}), setStoreForLines: vi.fn(async () => []),
  confirmPantry: vi.fn(async () => {}), addItems: vi.fn(async () => {}), removeLine: vi.fn(async () => {}),
  removePantry: vi.fn(async () => {}), reconfirmPantry: vi.fn(async () => {}), updatePantry: vi.fn(async () => {}), refresh: vi.fn(async () => {}),
});
const renderView = () => {
  markAccountReady(bindAccount("11111111-1111-4111-8111-111111111111"));
  return render(<ShoppingView period={period} lines={lines} pantry={[stalePantry]} initialDraft={draft}
    actions={makeActions()} extras={makeExtras()} onPantryPhoto={vi.fn()} />);
};
function visiblePrimaryCards(container: HTMLElement): string[] {
  const panel = container.querySelector('[role="tabpanel"]');
  if (!panel) return [];
  return [...panel.querySelectorAll<HTMLElement>("[data-primary-card]")].filter((el) => {
    for (let cur: HTMLElement | null = el; cur && cur !== panel; cur = cur.parentElement) if (cur.hidden) return false;
    return true;
  }).map((el) => el.dataset.primaryCard!);
}

afterEach(() => { cleanup(); unbindAccount(); vi.clearAllMocks(); });

describe("Shop 2-card budget across all 4 tabs", () => {
  it("renders at most 2 primary cards on List, Plan, Pantry, and Stores", async () => {
    const { container } = renderView();
    expect(visiblePrimaryCards(container)).toEqual(["list", "budget"]);
    expect(screen.getByText(/Est\. \$11\.00 · 2 of 2 priced/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    expect(visiblePrimaryCards(container)).toEqual(["plan-meals", "plan-build"]);
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    expect(visiblePrimaryCards(container)).toEqual(["pantry-list", "pantry-reconfirm"]);
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    await screen.findByRole("heading", { name: "Compare for this list" });
    expect(visiblePrimaryCards(container)).toEqual(["stores-map", "stores-compare"]);
  });

  it("opens PickSheet, IdeasSheet, PlanSheet, PantryPhotoSheet, and NearbyLunchSheet on demand", async () => {
    renderView();
    const openAndClose = async (btn: string | RegExp, dialog: string) => {
      fireEvent.click(screen.getByRole("button", { name: btn }));
      expect(await screen.findByRole("dialog", { name: dialog })).toBeTruthy();
      fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    };
    await openAndClose("Pick from your foods", "Pick from your foods");
    fireEvent.click(screen.getByRole("tab", { name: "Plan" }));
    await openAndClose(/Ideas from what you have/, "Ideas from what you have");
    await openAndClose("Customize plan", "Customize meal plan");
    fireEvent.click(screen.getByRole("tab", { name: "Pantry" }));
    await openAndClose("Snap your pantry", "Snap your pantry");
    fireEvent.click(screen.getByRole("tab", { name: "Stores" }));
    await screen.findByRole("heading", { name: "Compare for this list" });
    fireEvent.click(screen.getByRole("button", { name: /Lunch nearby/ }));
    expect(await screen.findByRole("dialog", { name: "Lunch nearby" })).toBeTruthy();
  });
});

describe("BudgetOverviewCard, BudgetSheet, and StoreCard", () => {
  it("renders under budget, near budget, over budget, no target presets, and no prices empty state", async () => {
    const onOpenSheet = vi.fn(), onQuickSetBudget = vi.fn(async () => {});
    const card = (budgetAmount: number | null, qs = quotes, quick?: () => Promise<void>) => (
      <BudgetOverviewCard period={{ ...period, budgetAmount }} lines={lines} prices={{ status: "ready", quotes: qs }}
        readComplete today={today} onOpenSheet={onOpenSheet} onQuickSetBudget={quick} />
    );
    const { rerender } = render(card(100));
    expect(screen.getByText("$11.00")).toBeTruthy();
    expect(screen.getByText("$89.00 left")).toBeTruthy();
    rerender(card(12)); expect(screen.getByText(/Near budget/)).toBeTruthy();
    rerender(card(8)); expect(screen.getByText("Over by $3.00")).toBeTruthy();
    rerender(card(null, quotes, onQuickSetBudget));
    expect(screen.getByText("Set a weekly budget")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "$120" })); });
    expect(onQuickSetBudget).toHaveBeenCalledWith(120);
    rerender(card(100, []));
    expect(screen.getByText("Add prices to see your total")).toBeTruthy();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  it("saves BudgetSheet presets, custom target, mode deltas, and top cost drivers", async () => {
    const onSetBudget = vi.fn(async () => {}), onSelectLine = vi.fn();
    render(<BudgetSheet period={period} lines={lines} prices={{ status: "ready", quotes }} readComplete today={today}
      onSetBudget={onSetBudget} onSetCurrency={vi.fn(async () => {})} onSetPriceMode={vi.fn(async () => {})}
      onSelectLine={onSelectLine} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Weekly budget" });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "$90" })); });
    expect(onSetBudget).toHaveBeenCalledWith(90);
    fireEvent.change(within(dialog).getByLabelText("Custom target"), { target: { value: "135" } });
    await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "Save" })); });
    expect(onSetBudget).toHaveBeenCalledWith(135);
    expect(within(dialog).getAllByText(/−\$1\.50/).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText(/same/).length).toBeGreaterThan(0);
    const drivers = within(dialog).getByRole("list", { name: "Top cost drivers" });
    expect(within(drivers).getByText("Eggs")).toBeTruthy();
    fireEvent.click(within(drivers).getAllByRole("button", { name: "View" })[0]);
    expect(onSelectLine).toHaveBeenCalledWith("l1");
  });

  it("renders StoreCard estimated total, favorite toggle, Set as my store, and Directions link", () => {
    const onToggleFavorite = vi.fn(), onSetAsMyStore = vi.fn();
    render(<StoreCard store={{ id: "st1", name: "Valley Market", lat: 37.76, lon: -122.42, distanceM: 650 }}
      isSaved={false} isMyStore={false} estimatedLabel="Est. $82.10 for this list"
      onToggleFavorite={onToggleFavorite} onSetAsMyStore={onSetAsMyStore} onClose={vi.fn()} />);
    expect(screen.getByText("Valley Market")).toBeTruthy();
    expect(screen.getByText(/650 m · Est\. \$82\.10 for this list/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save Valley Market to favorites" }));
    expect(onToggleFavorite).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Set as my store" }));
    expect(onSetAsMyStore).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: /Directions/ }).getAttribute("href")).toContain("openstreetmap.org");
  });
});
