// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { foodRulesEpoch } from "@/lib/foods/rules-epoch";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { writeStoredPrefRefs } from "@/lib/foods/pref-ref-store";
import { allOps } from "@/lib/sync/idb";
import { __resetStoreCache, loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "@/tests/today/_fixtures";
import { changeMeal, readSwaps, revertMeal } from "@/lib/today/quick-swap";
import QuickSwap from "@/components/today/QuickSwap";
import { saveMealEdit } from "@/lib/plan-day-client";
import { resolveDay } from "@/lib/resolve";

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("../coach/fixtures/rules-stamp")).unmovedRules);
const mocks = vi.hoisted(() => ({ eligible: vi.fn(), access: vi.fn(), accepted: vi.fn(), recipes: vi.fn() }));
vi.mock("@/lib/foods/eligible-client", async (o) => ({
  ...await o<typeof import("@/lib/foods/eligible-client")>(), loadEligibleLocalFoodIds: mocks.eligible,
}));
vi.mock("@/lib/recipe-access-client", () => ({ recipeAccessForCurrentAccount: mocks.access }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: mocks.accepted }));
vi.mock("@/lib/recipes-client", () => ({ listRecipes: mocks.recipes }));
let h: AccountHandle;
const date = "2098-01-02";
const allowed = () => {
  const { foods, settings } = loadStore();
  return new StampedEligibleSet(Object.keys(foods), new Map(), foodRulesKey(settings), foodRulesEpoch());
};
beforeEach(async () => {
  localStorage.clear(); __resetStoreCache(); vi.resetAllMocks(); h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory(); markAccountReady(h);
  const store = makeReadyStore([F.eggs, F.chicken, F.tuna, F.banana, F.blueberries, F.rice, F.toast, F.oats,
    F.oliveOil, F.almonds, F.yogurt, F.broccoli, F.tofu, F.avocado]);
  saveStore(store);
  mocks.eligible.mockImplementation(async () => allowed());
  mocks.access.mockResolvedValue(false); mocks.recipes.mockResolvedValue([]); mocks.accepted.mockResolvedValue([]);
});
afterEach(() => { cleanup(); unbindAccount(); });
it("persists one checked meal in the account outbox, leaves it uneaten, and restores the original choice", async () => {
  const preview = await readSwaps(h, date);
  expect(mocks.accepted).not.toHaveBeenCalled();
  expect(preview.slots.length).toBeGreaterThan(0);
  const { slot, choices } = preview.slots[0];
  const rendered = () => resolveDay(loadStore(), date, 0, allowed()).slots.find(s => s.slot === slot);
  const original = rendered()?.components;
  const receipt = await changeMeal(h, date, preview.stamp, slot, choices[0]);
  expect(receipt.mutationId).toBeTruthy();
  expect(rendered()?.components).toEqual(choices[0].components);
  expect(rendered()?.eaten).toBe(false);
  expect((await allOps(h)).at(-1)).toMatchObject({ entity: "plan_days", payload: { local_date: date,
    item_overrides: { [slot]: { title: choices[0].name, components: choices[0].components } } } });
  await revertMeal(h, receipt);
  expect(rendered()?.components).toEqual(original);
  expect((await allOps(h)).at(-1)).toMatchObject({ entity: "plan_days", payload: { local_date: date } });
});
it("offers the user's saved recipe only if each ingredient maps to admitted account foods", async () => {
  writeStoredPrefRefs(h.userId, { chicken: { userRefId: "r1" }, rice: { userRefId: "r2" } });
  const items = [{ food_ref_id: "r1", grams: 120 }, { food_ref_id: "r2", grams: 290 }];
  mocks.recipes.mockResolvedValue([{ id: "mine", name: "Two ingredient bowl", items, servings: 1 },
    { id: "mystery", name: "Unread", items: [...items, { food_ref_id: "x", grams: 10 }], servings: 1 }]);
  const preview = await readSwaps(h, date);
  const choice = preview.slots.flatMap(s => s.choices).find(c => c.id === "recipe:mine");
  expect(choice?.source).toBe("Your recipe");
  expect(preview.slots.flatMap(s => s.choices).some(c => c.id === "recipe:mystery")).toBe(false);
  const slot = preview.slots.find(s => s.choices.includes(choice!))!.slot;
  const token = await changeMeal(h, date, preview.stamp, slot, choice!);
  expect(loadStore().days[date].itemOverrides?.[slot]?.title).toBe("Two ingredient bowl");
  await revertMeal(h, token);
});
it("rechecks for held foods, earlier edits, eaten meals and account changes at save time", async () => {
  const preview = await readSwaps(h, date), { slot, choices } = preview.slots[0];
  const submit = () => changeMeal(h, date, preview.stamp, slot, choices[0]);
  mocks.eligible.mockImplementationOnce(async () => { const ids = allowed(); ids.delete(choices[0].foodIds[0]); return ids; });
  await expect(submit()).rejects.toThrow();
  mocks.eligible.mockImplementationOnce(async () => { const ids = allowed(); ids.offlineCopy = true; return ids; });
  await expect(submit()).rejects.toThrow();
  saveStore({ ...loadStore(), days: { [date]: { date, eaten: { [slot]: "2027-01-01T08:00:00Z" } } } });
  await expect(submit()).rejects.toThrow();
  expect(await allOps(h)).toHaveLength(0);
  bindAccount("new-account");
  await expect(submit()).rejects.toThrow();
});
it("undo leaves later edits alone", async () => {
  const preview = await readSwaps(h, date), { slot, choices } = preview.slots[0];
  const receipt = await changeMeal(h, date, preview.stamp, slot, choices[0]);
  await saveMealEdit(date, slot, null, { planned: [], title: "Later edit", components: choices[0].components });
  await expect(revertMeal(h, receipt)).rejects.toThrow(/changed/);
  expect(loadStore().days[date].itemOverrides?.[slot]?.title).toBe("Later edit");
});
it("allows an explicit swap and undo in the chooser", async () => {
  const onSaved = vi.fn();
  render(<QuickSwap account={h} date={date} version="v" onSaved={onSaved} />);
  const buttons = await screen.findAllByRole("button", { name: /^Swap to / });
  fireEvent.click(buttons[0]);
  const undo = await screen.findByRole("button", { name: /Undo meal swap/ });
  expect(onSaved).toHaveBeenCalledOnce();
  await act(async () => { fireEvent.click(undo); });
  expect(await screen.findByText(/previous meal is back/)).toBeTruthy();
  expect(onSaved).toHaveBeenCalledTimes(2);
});
