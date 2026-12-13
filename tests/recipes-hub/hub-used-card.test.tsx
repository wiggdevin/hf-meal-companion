// @vitest-environment jsdom
/**
 * JG-012, what a card says when it is used a second time. The hub and the real dispatcher, receipt
 * and plan write; only the server's answers are stand-ins.
 */
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STAMP } from "../coach/fixtures/rules-stamp";
import { composedMeal, FIRST, savedMessage } from "../coach/fixtures/composed-cards";
import { composedActions } from "@/components/CoachComposedCard";
import { usePlaceSlot } from "@/components/plan/usePlaceSlot";
import HubAnswer from "@/components/recipes-hub/HubAnswer";
import { resetFlightsForTests } from "@/components/single-flight";
import { currentAccountOrNull } from "@/lib/device/account";
import { loadStore, saveStore } from "@/lib/store";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("../coach/fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/signals-client", () => ({ foodSignal: vi.fn(), sendFoodSignals: vi.fn(async () => true) }));
vi.mock("@/lib/foods/eligible-client", async () => (await import("../coach/fixtures/rules-stamp")).allVerified);
vi.mock("@/lib/foods/rule-marks", async (original) =>
  (await import("../coach/fixtures/rules-stamp")).everyLineClear(original as never));
vi.mock("@/lib/recipes/accepted-client", async () => (await import("../coach/fixtures/rules-stamp")).noPlannedRecipe);

const USED = "This card was used before, and it was saved then. Nothing was changed now.";
const PLACE = "Put it in Meal 2";
const DAY = { date: "2026-10-12", remaining: { kcal: 600, protein: 40, carbs: 60, fat: 20 },
  slot: "meal-2", time: "12:00", label: "Meal 2" } as const;
const rice = composedMeal("Rice bowl");
const eggs = composedMeal("Egg wrap");
const inMeal2 = (date = "2026-10-12") =>
  loadStore().days[date]?.itemOverrides?.["meal-2"]?.components.map((line) => line.name) ?? [];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 12, 12, 0) });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "not_found" }, { status: 404 })));
  resetFlightsForTests();
  await resetTestAccount(TEST_USER);
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear();
  saveStore({ ...loadStore(), days: {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** `rules` null: the answer has no rules stamp, so the write is refused before it starts. */
const hub = (rules: typeof STAMP | null = STAMP) => <HubAnswer day={DAY as never} ask={{
  response: { messages: [savedMessage(FIRST, [rice, eggs])], composed: [rice, eggs], rules }, catalog: null,
  asked: { label: "a bowl", text: "a bowl" }, loading: false, reading: false, error: null, confirm: null,
  logged: null, busy: false, photoRead: null, photo: { logging: null, shown: null }, account: currentAccountOrNull,
} as never} />;
/** Taps a card's "Put it in Meal 2" and reads the notice once the hub has its answer. */
async function place(card: number): Promise<HTMLElement> {
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: PLACE })[card]); });
  return waitFor(() => {
    const notice = document.querySelector<HTMLElement>(".notice");
    if (!notice || notice.textContent?.includes("Saving…")) throw new Error("still saving");
    return notice;
  });
}

it("JG-012: says a card was used before, not Done, when the meal has held another one since", async () => {
  render(hub());
  expect((await place(0)).textContent).toBe("Done.");
  expect((await place(1)).textContent).toBe("Done.");
  expect(inMeal2()).toEqual(["Egg wrap"]);

  const again = await place(0);
  expect(again.textContent).toBe(USED);
  expect(again.dataset.tone).toBe("info"); // neither a new success nor an error
  expect(inMeal2()).toEqual(["Egg wrap"]);
});

it("JG-012: the Plan sheet stays open and says so, when the card it places was used before", async () => {
  const placed = { onPlaced: vi.fn(), onClose: vi.fn(), onError: vi.fn() };
  const put = async (meal: typeof rice, card: number) => {
    const { result } = renderHook(() => usePlaceSlot({ tz: "UTC", account: currentAccountOrNull, ...placed }));
    const action = composedActions(meal, "meal-2", { date: DAY.date, at: "12:00" }, (button) => `${FIRST}:${card}:${button}`).slot;
    await act(() => result.current.place(action, meal.wish, STAMP));
  };
  await put(rice, 0);
  await put(eggs, 1);
  expect(placed.onPlaced).toHaveBeenCalledTimes(2);

  await put(rice, 0);
  expect(placed.onPlaced).toHaveBeenCalledTimes(2);
  expect(placed.onClose).toHaveBeenCalledTimes(2);
  expect(placed.onError).toHaveBeenLastCalledWith(USED);
  expect(inMeal2()).toEqual(["Egg wrap"]);
});

it("JG-012: places the card on the new day when its one try, before midnight, failed", async () => {
  vi.setSystemTime(new Date(2026, 9, 12, 23, 59));
  const view = render(hub(null));
  expect((await place(0)).dataset.tone).toBe("error");
  expect(inMeal2()).toEqual([]);

  vi.setSystemTime(new Date(2026, 9, 13, 0, 1));
  view.rerender(hub());
  expect((await place(0)).textContent).toBe("Done.");
  expect([inMeal2(), inMeal2("2026-10-13")]).toEqual([[], ["Rice bowl"]]);
  expect((await place(0)).textContent).toBe(USED);
});

it("JG-012: refuses the card on the new day when it was placed the day before", async () => {
  render(hub());
  expect((await place(0)).textContent).toBe("Done.");
  vi.setSystemTime(new Date(2026, 9, 13, 0, 1));
  expect((await place(0)).textContent).toMatch(/Ask for it again/);
  expect([inMeal2(), inMeal2("2026-10-13")]).toEqual([["Rice bowl"], []]);
});
