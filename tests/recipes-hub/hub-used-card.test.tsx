// @vitest-environment jsdom
/** JG-012: what a card says when used a second time, via the real dispatcher, receipt and plan write. */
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
import { HUB_DAY, makeHubAsk } from "./_fixtures";

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("../coach/fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/signals-client", () => ({ foodSignal: vi.fn(), sendFoodSignals: vi.fn(async () => true) }));
vi.mock("@/lib/foods/eligible-client", async () => (await import("../coach/fixtures/rules-stamp")).allVerified);
vi.mock("@/lib/foods/rule-marks", async (orig) => (await import("../coach/fixtures/rules-stamp")).everyLineClear(orig as never));
vi.mock("@/lib/recipes/accepted-client", async () => (await import("../coach/fixtures/rules-stamp")).noPlannedRecipe);
const USED = "This card was used before, and it was saved then. Nothing was changed now.";
const rice = composedMeal("Rice bowl"), eggs = composedMeal("Egg wrap");
const inMeal2 = (d = "2026-10-12") => loadStore().days[d]?.itemOverrides?.["meal-2"]?.components.map((l) => l.name) ?? [];
const hub = (rules: typeof STAMP | null = STAMP) => <HubAnswer day={HUB_DAY} ask={makeHubAsk({
  response: { messages: [savedMessage(FIRST, [rice, eggs])], composed: [rice, eggs], rules } }) as never} />;
const place = async (card: number) => {
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Put it in Meal 2" })[card]); });
  return waitFor(() => {
    const n = document.querySelector<HTMLElement>(".notice");
    if (!n || n.textContent?.includes("Saving…")) throw new Error("still saving"); return n;
  });
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 12, 12, 0) });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "not_found" }, { status: 404 })));
  resetFlightsForTests(); await resetTestAccount(TEST_USER);
  (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  localStorage.clear(); saveStore({ ...loadStore(), days: {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it("JG-012: says a card was used before, not Done, when the meal held another one since", async () => {
  render(hub());
  expect([(await place(0)).textContent, (await place(1)).textContent, inMeal2()]).toEqual(["Done.", "Done.", ["Egg wrap"]]);
  const again = await place(0);
  expect([again.textContent, again.dataset.tone, inMeal2()]).toEqual([USED, "info", ["Egg wrap"]]);
});
it("JG-012: Plan sheet stays open and says so when the card it places was used before", async () => {
  const placed = { onPlaced: vi.fn(), onClose: vi.fn(), onError: vi.fn() };
  const put = async (meal: typeof rice, card: number) => {
    const { result } = renderHook(() => usePlaceSlot({ tz: "UTC", account: currentAccountOrNull, ...placed }));
    const action = composedActions(meal, "meal-2", { date: HUB_DAY.date, at: "12:00" }, (b) => `${FIRST}:${card}:${b}`).slot;
    await act(() => result.current.place(action, meal.wish, STAMP));
  };
  await put(rice, 0); await put(eggs, 1); expect(placed.onPlaced).toHaveBeenCalledTimes(2);
  await put(rice, 0); expect([placed.onPlaced.mock.calls.length, placed.onClose.mock.calls.length]).toEqual([2, 2]);
  expect([placed.onError.mock.calls.at(-1), inMeal2()]).toEqual([[USED], ["Egg wrap"]]);
});
it("JG-012: places on the new day when its one try before midnight failed", async () => {
  vi.setSystemTime(new Date(2026, 9, 12, 23, 59)); const view = render(hub(null));
  expect([(await place(0)).dataset.tone, inMeal2()]).toEqual(["error", []]);
  vi.setSystemTime(new Date(2026, 9, 13, 0, 1)); view.rerender(hub());
  expect([(await place(0)).textContent, inMeal2(), inMeal2("2026-10-13")]).toEqual(["Done.", [], ["Rice bowl"]]);
  expect((await place(0)).textContent).toBe(USED);
});
it("JG-012: refuses on the new day when placed the day before", async () => {
  render(hub()); expect((await place(0)).textContent).toBe("Done.");
  vi.setSystemTime(new Date(2026, 9, 13, 0, 1)); expect((await place(0)).textContent).toMatch(/Ask for it again/);
  expect([inMeal2(), inMeal2("2026-10-13")]).toEqual([["Rice bowl"], []]);
});
