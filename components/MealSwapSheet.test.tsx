// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { SwapAlternative } from "@/lib/today/swap-alternatives";
import type { Macros, ResolvedSlot } from "@/lib/types";
import { makeFood, tap } from "@/tests/helpers/coloc/components/_helpers-a";

const mocked = vi.hoisted(() => ({
  swapAlternatives: vi.fn(), loadEligibleLocalFoodIds: vi.fn(), foodSignal: vi.fn(), sendFoodSignals: vi.fn(),
}));
vi.mock("@/lib/today/swap-alternatives", async (orig) => ({ ...(await orig<object>()), swapAlternatives: mocked.swapAlternatives }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: mocked.loadEligibleLocalFoodIds }));
vi.mock("@/lib/foods/prefs-client", () => ({ readPrefRefCache: () => ({}) }));
vi.mock("@/lib/favorite-meals-client", () => ({ favoriteMealSlots: async () => ({ "saved-1": "meal-2" }) }));
vi.mock("@/lib/recipes-client", () => ({ listRecipes: async () => [] }));
vi.mock("@/lib/sync/idb", () => ({ allRows: async () => [] }));
vi.mock("@/lib/foods/signals-client", () => ({
  foodSignal: (i: unknown, n?: Date) => mocked.foodSignal(i, n), sendFoodSignals: (e: unknown) => mocked.sendFoodSignals(e),
}));

import MealSwapSheet from "@/components/MealSwapSheet";

const foods = {
  "turkey-1": makeFood({ id: "turkey-1", name: "Turkey", role: "protein", unit: "oz", perUnit: { protein: 7, carbs: 0, fat: 1 } }),
  "chicken-1": makeFood({ id: "chicken-1", name: "Chicken", role: "protein", unit: "oz", perUnit: { protein: 7, carbs: 0, fat: 1 } }),
};
const TARGET: Macros = { kcal: 260, protein: 40, carbs: 0, fat: 5 };
const comp = (name: string, macros: Macros, foodKey?: string) =>
  ({ name, qty: 6, unit: "oz" as const, role: "protein" as const, macros, ...(foodKey ? { foodKey } : {}) });
const turkeyComp = comp("Turkey", TARGET, "food:turkey-1");
const slot: ResolvedSlot = {
  slot: "meal-2", time: "12:30", label: "Meal 2", eaten: false, components: [turkeyComp], macros: TARGET,
  meal: { id: "meal-x", name: "Turkey plate", slot: "meal-2", prepMinutes: 0, tags: [], components: [turkeyComp], macros: TARGET },
};
const chickenOpt: SwapAlternative = {
  id: "plate:chicken", name: "Chicken plate", source: "Your foods",
  components: [comp("Chicken", { kcal: 250, protein: 42, carbs: 0, fat: 5 })],
  macros: { kcal: 250, protein: 42, carbs: 0, fat: 5 }, proteinKey: "chicken-1", foodIds: ["chicken-1"],
};
const show = (over: { date?: string; target?: Macros; onSelect?: (a: SwapAlternative) => Promise<void> } = {}) =>
  render(<MealSwapSheet slot={slot} date={"date" in over ? over.date : "2026-10-06"}
    target={"target" in over ? over.target : TARGET} foods={foods} currentOverride={false}
    onSelect={over.onSelect ?? (async () => {})} onReset={async () => {}} onEdit={() => {}} onClose={() => {}} />);
const openAndPick = async () => {
  fireEvent.click(await screen.findByRole("button", { expanded: false }));
  const open = await screen.findByRole("group", { name: "Chicken plate" });
  return () => fireEvent.click(within(open).getByRole("button", { name: "Swap to this" }));
};

beforeEach(() => {
  mocked.swapAlternatives.mockReset().mockReturnValue([chickenOpt]);
  mocked.loadEligibleLocalFoodIds.mockReset().mockResolvedValue(new Set(["turkey-1", "chicken-1"]));
  mocked.foodSignal.mockReset().mockImplementation((i) => ({ ...i, clientEventId: "evt", at: "2026-10-06T12:30:00Z" }));
  mocked.sendFoodSignals.mockReset().mockResolvedValue(true);
  bindAccount("account-a");
});
afterEach(() => { cleanup(); unbindAccount(); });

describe("MealSwapSheet", () => {
  it("sends swapped_away + picked with shared slateId and forwards savedSlots", async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined);
    show({ onSelect }); (await openAndPick())();
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(chickenOpt));
    await waitFor(() => expect(mocked.sendFoodSignals).toHaveBeenCalledTimes(1));
    const [away, picked] = mocked.sendFoodSignals.mock.calls[0][0];
    const shared = { surface: "swap_sheet", offeredKeys: ["food:chicken-1", "food:turkey-1"], occasion: "lunch" };
    expect(away).toMatchObject({ ...shared, kind: "swapped_away", chosenKey: "food:turkey-1" });
    expect(picked).toMatchObject({ ...shared, kind: "picked", chosenKey: "food:chicken-1" });
    expect(away.slateId).toBe(picked.slateId);
    expect(mocked.swapAlternatives.mock.calls.at(-1)?.[0]).toMatchObject({ savedSlots: { "saved-1": "meal-2" } });
  });

  it("blocks unjudged diet flags with retry and explains missing targets", async () => {
    mocked.loadEligibleLocalFoodIds.mockResolvedValue(Object.assign(new Set<string>(), {
      rulesKey: "unjudged-diet-flags", marks: new Map([["chicken-1", { verdict: "unknown", reason: "x" }]]) }));
    show(); await screen.findByText("Couldn’t check your food rules.");
    expect(screen.queryByRole("button", { expanded: false })).toBeNull();
    mocked.loadEligibleLocalFoodIds.mockResolvedValue(new Set(["turkey-1", "chicken-1"]));
    tap("Try again"); await screen.findByRole("button", { expanded: false });
    cleanup(); show({ target: undefined });
    expect(await screen.findByText(/sized to this meal's target, and it has none right now/)).toBeTruthy();
    expect(screen.queryByRole("status", { name: /Checking/ })).toBeNull();
  });

  it("stamps both events with tap time across midnight", async () => {
    let resolveSelect!: () => void;
    const onSelect = vi.fn().mockImplementation(() => new Promise<void>((r) => { resolveSelect = r; }));
    show({ onSelect }); const confirm = await openAndPick();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-06T23:59:30Z")); confirm();
      await waitFor(() => expect(onSelect).toHaveBeenCalled());
      vi.setSystemTime(new Date("2026-10-07T00:00:30Z")); resolveSelect();
      await waitFor(() => expect(mocked.sendFoodSignals).toHaveBeenCalledTimes(1));
    } finally { vi.useRealTimers(); }
    expect(mocked.foodSignal).toHaveBeenCalledTimes(2);
    for (const c of mocked.foodSignal.mock.calls) expect((c[1] as Date).toISOString()).toBe("2026-10-06T23:59:30.000Z");
  });

  it("sends nothing on failed swap and still sends when viewed date is omitted", async () => {
    const fail = vi.fn().mockRejectedValue(new Error("Your food rules changed. Reopen swaps to see safe choices."));
    show({ onSelect: fail }); (await openAndPick())();
    await waitFor(() => expect(fail).toHaveBeenCalled());
    expect(mocked.sendFoodSignals).not.toHaveBeenCalled();
    cleanup(); const ok = vi.fn().mockResolvedValue(undefined);
    show({ date: undefined, onSelect: ok }); (await openAndPick())();
    await waitFor(() => expect(ok).toHaveBeenCalled());
    await waitFor(() => expect(mocked.sendFoodSignals).toHaveBeenCalledTimes(1));
  });
});
