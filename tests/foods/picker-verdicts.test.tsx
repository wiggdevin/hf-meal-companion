// @vitest-environment jsdom
/** Add a Food and the two slot editors show the same food verdict the catalog search shows. */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FoodComponent, ResolvedSlot } from "@/lib/types";

const state = vi.hoisted(() => ({ row: {} as Record<string, unknown>, detail: {} as unknown, during: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/lib/log-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/log-client")>()), resolveFoodRef: vi.fn(async () => "ref"),
}));
vi.mock("@/components/FavoritesStrip", () => ({ default: () => null }));
vi.mock("@/components/Sheet", async (orig) => ({ ...(await orig<typeof import("@/components/Sheet")>()), default: ({ children, footer, subtitle }: { children: React.ReactNode; footer?: React.ReactNode; subtitle?: string }) =>
    <div><p>{subtitle}</p>{children}{footer}</div> }));
vi.mock("@/components/CatalogSearch", async (orig) => ({
  ...(await orig<typeof import("@/components/CatalogSearch")>()),
  default: ({ onPick }: { onPick: (row: unknown) => void }) => (
    <button type="button" onClick={() => onPick(state.row)}>Result</button>
  ),
  useFavoritesFirst: () => (rows: unknown[]) => rows,
}));
vi.mock("@/lib/catalog-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/catalog-client")>()),
  catalogSearchEnabled: () => true,
  getFoodDetail: vi.fn(async () => { state.during(); return state.detail; }),
  toRows: () => [state.row],
  createSearchController: () => ({ search: async () => ({}), cancel: () => {} }),
}));

import AddFoodSheet from "@/components/AddFoodSheet";
import EditSlotSheet from "@/components/EditSlotSheet";
import LogFoodSheet from "@/components/LogFoodSheet";
import { useIngredientDraft, useMealDetail } from "@/components/SlotCardDetail";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";

const PER = { energy_kcal: { amount: 61 }, protein: { amount: 3 }, carbohydrate: { amount: 5 }, fat_total: { amount: 3 } };
const ROW = { key: "catalog:50", catalogFoodId: 5, revisionId: 50, description: "Milk", brand: null, sourceTile: "USDA",
  qualityFlags: [], prefStatus: null, score: 1, offline: false, offPlan: [] as string[], unverified: false };
const OFFLINE = { ...ROW, key: "offline:db:x", catalogFoodId: null, revisionId: null, offline: true,
  offlineFoodId: "chicken-breast-roasted", offlineSource: "db", unverified: true };
const detail = (policy: unknown) => ({ kind: "ok", detail: { description: "Milk", per100g: PER, policy,
  portions: [{ description: "1 cup", gramWeight: 244, isDefault: true }] } });
const ESPRESSO: FoodComponent = { name: "Espresso", qty: 1, unit: "oz", role: "free", macros: { kcal: 3, protein: 0, carbs: 1, fat: 0 } };

beforeEach(() => { state.row = ROW; state.during = () => {}; state.detail = detail({ verdict: "blocked", reason: "allergen:dairy" }); });
afterEach(cleanup);

it("marks Add a Food results", async () => {
  state.row = { ...ROW, offPlan: ["dairy"], unverified: true };
  render(<AddFoodSheet existing={{}} onAdd={() => {}} onClose={() => {}} search={{ words: "milk" }} />);
  expect(await screen.findByText("off-plan: dairy")).toBeTruthy();
  expect(screen.getByText("Not verified")).toBeTruthy();
});

it("judges Add a Food results again when the food rules change", async () => {
  state.row = { ...ROW, offPlan: ["dairy"] };
  render(<AddFoodSheet existing={{}} onAdd={() => {}} onClose={() => {}} search={{ words: "milk" }} />);
  await screen.findByText("off-plan: dairy");
  state.row = ROW;
  act(() => noteFoodRulesChanged());
  await waitFor(() => expect(screen.queryByText("off-plan: dairy")).toBeNull());
});

const slotSheet = () => {
  render(<EditSlotSheet open label="Coffee" planned={[ESPRESSO]} override={undefined} target={undefined}
    foods={{}} onSave={vi.fn()} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Add something/i }));
  fireEvent.click(screen.getByRole("button", { name: "Result" }));
};

it("marks the grams step of the slot editor with the opened food's verdict", async () => {
  slotSheet();
  expect(await screen.findByText("off-plan: dairy")).toBeTruthy();
});

it("opens an offline result in the slot editor and says it was not checked", async () => {
  state.row = OFFLINE;
  slotSheet();
  expect(await screen.findByText("Not verified")).toBeTruthy();
  expect(screen.getByRole("button", { name: "That is what I had" })).toBeTruthy();
});

function Card() {
  const { editor } = useIngredientDraft([ESPRESSO], {}, vi.fn());
  const slot = { label: "Coffee", components: [ESPRESSO], macros: ESPRESSO.macros, eaten: false } as unknown as ResolvedSlot;
  const meal = useMealDetail(slot, undefined, undefined, undefined, editor);
  return <>{meal.footer}{meal.detail}</>;
}

it("marks the card line added from search", async () => {
  render(<Card />);
  fireEvent.click(screen.getByRole("button", { name: "Expand Coffee" }));
  fireEvent.click(screen.getByRole("button", { name: "Result" }));
  expect(await screen.findByText("off-plan: dairy")).toBeTruthy();
});

describe("newer rules arriving while a food is opened", () => {
  beforeEach(() => {
    state.detail = detail({ verdict: "allowed" });
    state.during = () => noteFoodRulesChanged();
  });

  it("is said in the Log sheet", async () => {
    render(<LogFoodSheet mode="food" mine={{}} slot="meal-1" onAdd={() => {}} onSomethingElse={() => {}} onClose={() => {}} onCapture={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Result" }));
    expect(await screen.findByText(/Not verified/)).toBeTruthy();
  });

  it("is said in the slot editor", async () => {
    slotSheet();
    expect(await screen.findByText("Not verified")).toBeTruthy();
  });

  it("is said on the card line", async () => {
    render(<Card />);
    fireEvent.click(screen.getByRole("button", { name: "Expand Coffee" }));
    fireEvent.click(screen.getByRole("button", { name: "Result" }));
    expect(await screen.findByText("Not verified")).toBeTruthy();
  });
});

describe("the list of a meal being built", () => {
  const addToMeal = async () => {
    render(<LogFoodSheet mode="meal" mine={{}} slot="meal-1" onAdd={() => {}} onSomethingElse={() => {}} onClose={() => {}} onCapture={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Add a food to this meal/ }));
    fireEvent.click(screen.getByRole("button", { name: "Result" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Add to meal/ }));
  };

  it("keeps the warning of a food that was not checked", async () => {
    state.row = OFFLINE;
    await addToMeal();
    expect(screen.getByText("Not verified — check the pack")).toBeTruthy();
  });

  it("keeps the off-plan words of a blocked catalog food", async () => {
    state.row = { ...ROW, offPlan: ["dairy"] };
    await addToMeal();
    expect(screen.getByText(/^Off-plan: dairy\./)).toBeTruthy();
  });
});

const openCard = () => {
  render(<Card />);
  fireEvent.click(screen.getByRole("button", { name: "Expand Coffee" }));
};

it("keeps the stricter verdict when a later pick has the same name", async () => {
  openCard();
  fireEvent.click(screen.getByRole("button", { name: "Result" }));
  await screen.findAllByText("off-plan: dairy");
  state.detail = detail({ verdict: "unverified" });
  fireEvent.click(screen.getByRole("button", { name: "Result" }));
  await screen.findAllByText("Not verified");
  expect(screen.getAllByText("off-plan: dairy").length).toBeGreaterThan(0);
});

describe("the slot editor's list of what was had", () => {
  const OATS = { id: "m1", name: "Home oats", role: "carb", unit: "cup", perUnit: { protein: 5, carbs: 27, fat: 3 },
    status: "eats", updatedAt: "2026-01-01T00:00:00Z" } as const;
  const add = (foods: Record<string, typeof OATS> = {}) => {
    render(<EditSlotSheet open label="Coffee" planned={[ESPRESSO]} override={undefined} target={undefined}
      foods={foods} onSave={vi.fn()} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Add something/i }));
    fireEvent.click(screen.getByRole("button", { name: "Result" }));
  };

  it("marks an own food placed straight from an offline result", () => {
    state.row = { ...OFFLINE, offlineSource: "mine", offlineFoodId: "m1" };
    add({ m1: OATS });
    expect(screen.getByRole("button", { name: "Change Home oats" })).toBeTruthy();
    expect(screen.getByText("Not verified")).toBeTruthy();
  });

  it("describes a line only when a note is shown on it", async () => {
    state.detail = detail({ verdict: "allowed" });
    add();
    fireEvent.click(await screen.findByRole("button", { name: "That is what I had" }));
    expect(screen.getByRole("button", { name: "Change Milk" }).getAttribute("aria-describedby")).toBeNull();
  });

  it("keeps the off-plan words after the grams step", async () => {
    add();
    fireEvent.click(await screen.findByRole("button", { name: "That is what I had" }));
    expect(screen.getByRole("button", { name: "Change Milk" })).toBeTruthy();
    expect(screen.getByText("off-plan: dairy")).toBeTruthy();
  });
});

it("keeps the card line's mark when the card is closed and opened again", async () => {
  openCard();
  fireEvent.click(screen.getByRole("button", { name: "Result" }));
  await screen.findByText("off-plan: dairy");
  fireEvent.click(screen.getByRole("button", { name: "Collapse Coffee" }));
  await waitFor(() => expect(screen.queryByRole("region", { hidden: true, name: "Coffee details" })).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Expand Coffee" }));
  expect(screen.getByText("off-plan: dairy")).toBeTruthy();
});

describe("a food that is both off-plan and not checked", () => {
  const log = async (mode: "food" | "meal") => {
    state.row = { ...ROW, offPlan: ["dairy"], unverified: true };
    state.detail = detail({ verdict: "unverified" });
    render(<LogFoodSheet mode={mode} mine={{}} slot="meal-1" onAdd={() => {}} onSomethingElse={() => {}} onClose={() => {}} onCapture={() => {}} />);
    if (mode === "meal") fireEvent.click(screen.getByRole("button", { name: /Add a food to this meal/ }));
    fireEvent.click(screen.getByRole("button", { name: "Result" }));
    await screen.findByText(/Off-plan: dairy/);
  };

  it("says both on the portion screen", async () => {
    await log("food");
    expect(screen.getByText(/Off-plan: dairy.*Not verified — check the pack/)).toBeTruthy();
  });

  it("says both in the list of a meal being built", async () => {
    await log("meal");
    fireEvent.click(await screen.findByRole("button", { name: /^Add to meal/ }));
    expect(screen.getByText(/^Off-plan: dairy\./)).toBeTruthy();
    expect(screen.getByText("Not verified — check the pack")).toBeTruthy();
  });
});
