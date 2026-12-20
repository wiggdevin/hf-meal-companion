// @vitest-environment jsdom
/** Put it in a meal: day/slot rules, inline picker, account/avoid/lock guards, and JA-003 planned dishes. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { addDays, clock12, dayChoices, dayName, defaultSlot, localDate, slotChoices, slotState,
  type SlotChoice } from "@/lib/recipes-hub/put-in-meal";
import { defaultStore, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { alertText, avoidEvt, btn, btnIn, click, emit, group, has, known, makeAcceptedSelection, makeDeferred,
  makeIngredient, makeRecipe, re, statusText, tap } from "./_fixtures";

const m = vi.hoisted(() => ({ preview: vi.fn(), accept: vi.fn(), resolveInputs: vi.fn(),
  loadSelections: vi.fn<() => Promise<AcceptedRecipeSelection[]>>() }));
vi.mock("@/lib/recipe-plan-client", () => ({ previewRecipePlan: m.preview, acceptRecipePlan: m.accept }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: m.loadSelections }));
vi.mock("@/lib/today/resolve-inputs", async (orig) => {
  const actual = await orig<typeof import("@/lib/today/resolve-inputs")>();
  return { ...actual, todayResolveInputs: (...args: Parameters<typeof actual.todayResolveInputs>) => {
    m.resolveInputs(args[2]); return actual.todayResolveInputs(...args); } };
});
import PutInMeal, { PutInMealPicker, readMealSlots } from "@/components/recipes-hub/PutInMeal";
import { resetFlightsForTests } from "@/components/single-flight";
import RecipeResultCard from "@/components/RecipeResultCard";

const RECIPE = makeRecipe("Bean stew", {
  recipeId: "r1", revisionId: "v1", cuisine: "Home", activeMinutes: 15, totalMinutes: 40, servings: 3, yieldGrams: 900,
  yieldStatus: "known", steps: [{ seq: 1, text: "Simmer the beans." }],
  ingredients: [makeIngredient(1, "Beans", { quantity: 300, grams: 300, purchaseGrams: 300,
    nutrition: { kcal: known(900), protein: known(60), carbs: known(120), fat: known(15) } })],
  nutritionPerServing: { kcal: known(300), protein: known(20), carbs: known(40), fat: known(5) },
});
const SLOTS: SlotChoice[] = [
  { slotId: "meal-1", label: "Meal 1", time: "08:00", planned: "Oats", eaten: true },
  { slotId: "meal-2", label: "Meal 2", time: "12:30", planned: "Chicken & rice", eaten: false },
  { slotId: "meal-3", label: "Meal 3", time: "18:00", planned: null, eaten: false },
];
const readSlots = vi.fn((_d: string) => SLOTS), today = localDate(), CONFIRM = "Put in Meal 3, today";
const OATS_RE = /Meal 3.*Replaces Banana yogurt overnight oats/;
const preview = (over: Record<string, unknown> = {}) => ({
  previewId: "p1", recipe: RECIPE, servingFraction: 1.5, exactFitAvailable: true, approximateFitAvailable: true, ...over });
const picker = (extra = {}) => render(<PutInMealPicker recipe={RECIPE} readSlots={readSlots} {...extra} />);
const dayBtns = () => within(group("Day")).getAllByRole("button");
const oats = () => makeAcceptedSelection(today, "meal-3", "Banana yogurt overnight oats");
const saveToday = (day: Record<string, unknown>) => {
  const store = defaultStore(); store.days[today] = { date: today, ...day } as (typeof store.days)[string]; saveStore(store);
};
const withAccepted = async (fn: (accepted: ReturnType<typeof vi.fn>) => Promise<void>) => {
  const accepted = vi.fn(); window.addEventListener("recipe-plan-accepted", accepted);
  try { await fn(accepted); } finally { window.removeEventListener("recipe-plan-accepted", accepted); }
};
const startAccept = async (extra = {}) => {
  const pending = makeDeferred<{ id: string }>(); m.accept.mockReturnValueOnce(pending.promise);
  const view = picker(extra); await tap(CONFIRM); return { pending, view };
};
const settle = <T,>(p: ReturnType<typeof makeDeferred<T>>, v: T) => act(async () => { p.resolve(v); });
const fresh = () => { cleanup(); resetFlightsForTests(); bindAccount("user-a"); m.preview.mockClear(); m.accept.mockClear(); };

beforeEach(() => {
  resetFlightsForTests(); unbindAccount(); bindAccount("user-a"); saveStore(defaultStore());
  m.preview.mockReset().mockResolvedValue(preview()); m.accept.mockReset().mockResolvedValue({ id: "s1" });
  m.loadSelections.mockReset().mockResolvedValue([]); readSlots.mockClear();
});
afterEach(cleanup);
describe("the put-in-a-meal rules", () => {
  it("computes day choices, meal slot ordering/state, and default slot", () => {
    const days = dayChoices("2026-10-03");
    const choices = slotChoices([
      { slot: "meal-2", label: "Meal 2", time: "12:30", meal: { name: "Chicken & rice" } as never, eaten: false },
      { slot: "meal-1", label: "Meal 1", time: "08:00", meal: null, eaten: false },
      { slot: "pre-bed" as never, label: "Pre-bed", time: "21:00", meal: { name: "Casein" } as never, eaten: false },
    ]);
    expect([days.map((d) => d.date), dayChoices("2026-10-03", 7, "2026-10-20")[0].date, addDays("2026-10-31", 1),
      dayName("2026-10-04", "2026-10-03"), dayName("2026-10-06", "2026-10-03"), choices.map((c) => c.slotId),
      choices.map(slotState), clock12("12:30"), clock12("08:00"),
      defaultSlot(SLOTS, "meal-2"), defaultSlot(SLOTS, "meal-1"), defaultSlot(SLOTS), defaultSlot(SLOTS.slice(0, 2))]).toEqual([
      ["2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"],
      "2026-10-20", "2026-11-01", "tomorrow", "Tuesday", ["meal-1", "meal-2"], ["Empty", "Chicken & rice"],
      "12:30 pm", "8:00 am", "meal-2", "meal-3", "meal-3", null,
    ]);
    expect(days[0]).toMatchObject({ label: "Today", day: "3", name: "Today, Saturday, October 3" });
    expect(days[1]).toMatchObject({ label: "Sun", day: "4", name: "Sunday, October 4" });
  });
});
describe("the put-in-a-meal picker", () => {
  it("shows day/slot chips, warns before replacing without writing, and confirms inline", () => withAccepted(async (acc) => {
    const viewed = addDays(today, 2); picker({ initialDate: viewed });
    const days = dayBtns(), slots = within(group("Meal")).getAllByRole("button");
    expect([days.length, days[0].textContent, days[2].getAttribute("aria-pressed"), slots.map((s) => s.textContent),
      (slots[0] as HTMLButtonElement).disabled, slots[2].getAttribute("aria-pressed"), readSlots.mock.calls]).toEqual([
      7, has("Today"), "true", ["Meal 18:00 amEaten", "Meal 212:30 pmReplaces Chicken & rice", "Meal 36:00 pmEmpty"],
      true, "true", [[viewed]]]);
    click(dayBtns()[3]); click(/Meal 2/); expect(screen.getByText("This replaces Chicken & rice in Meal 2.")).toBeTruthy();
    click(/Meal 3/); expect([screen.queryByText(/This replaces/), m.preview.mock.calls.length,
      m.accept.mock.calls.length]).toEqual([null, 0, 0]);
    cleanup(); const onPlanned = vi.fn(); picker({ onPlanned }); click(dayBtns()[1]); click(/Meal 2/);
    await tap("Put in Meal 2, tomorrow");
    expect(m.preview).toHaveBeenCalledWith("r1", addDays(today, 1), "meal-2");
    expect(m.accept).toHaveBeenCalledWith("r1", "p1", expect.any(String), false);
    expect([statusText(), onPlanned.mock.calls.length, acc.mock.calls.length])
      .toEqual([has("In Meal 2, tomorrow · 1.5 servings."), 1, 1]);
  }));
  it("accepts approximate portions only as approximate, and stops when none can be sized", async () => {
    m.preview.mockResolvedValueOnce(preview({ exactFitAvailable: false })); picker(); await tap(CONFIRM);
    expect(m.accept).toHaveBeenCalledWith("r1", "p1", expect.any(String), true);
    expect(statusText()).toContain("approximate"); cleanup(); resetFlightsForTests(); m.accept.mockClear();
    m.preview.mockResolvedValueOnce(preview({ exactFitAvailable: false, approximateFitAvailable: false }));
    picker(); await tap(CONFIRM); expect([m.accept.mock.calls.length, alertText()]).toEqual([0, re(/Adjust portion/)]);
  });
  it("grows in place from a result card's Put it in a meal button, with no dialog", async () => {
    render(<RecipeResultCard recipe={RECIPE} expanded onExpandedChange={() => {}}
      placement={{ initialDate: today, initialSlotId: "meal-3" }} />);
    click("Put it in a meal"); const open = await screen.findByRole("region", { name: "Put Bean stew in a meal" });
    expect([screen.getByRole("article").contains(open), screen.queryByRole("dialog"), m.preview.mock.calls.length])
      .toEqual([true, null, 0]);
    click(btnIn(open, "Close meal picker")); click(await screen.findByRole("button", { name: "Put it in a meal" }));
    fireEvent.keyDown(await screen.findByRole("region", { name: "Put Bean stew in a meal" }), { key: "Escape" });
    expect(await screen.findByRole("button", { name: "Put it in a meal" })).toBeTruthy();
  });
});
describe("the put-in-a-meal confirm (audit 2026-10-04)", () => {
  it("places once on double-tap and blocks stale-account or post-avoid starts", () => withAccepted(async (acc) => {
    picker(); const button = btn(CONFIRM); await act(async () => { click(button); click(button); });
    expect([m.preview.mock.calls.length, m.accept.mock.calls.length, acc.mock.calls.length]).toEqual([1, 1, 1]);
    fresh(); picker(); bindAccount("user-b"); await tap(CONFIRM);
    expect([m.preview.mock.calls.length, m.accept.mock.calls.length]).toEqual([0, 0]);
    fresh(); picker(); avoidEvt("beans");
    expect([btn(CONFIRM).disabled, Boolean(screen.getByText(/Your Avoid list changed/))]).toEqual([true, true]);
    await tap(CONFIRM); expect(m.preview).not.toHaveBeenCalled();
  }));
  it.each<[string, () => void, string]>([["account changes", () => bindAccount("user-b"), "Account changed"],
    ["avoid change lands", () => avoidEvt("Beans"), "Your Avoid list changed"]])(
    "never accepts when %s while preview is in flight", async (_, interrupt, alert) => {
      const pending = makeDeferred<ReturnType<typeof preview>>(); m.preview.mockReturnValueOnce(pending.promise);
      picker(); click(CONFIRM); interrupt(); await settle(pending, preview());
      expect([m.accept.mock.calls.length, alertText()]).toEqual([0, has(alert)]);
    });
  it("drops an accept after account change and never accepts after closing mid-preview", () => withAccepted(async (acc) => {
    const p1 = makeDeferred<{ id: string }>(); m.accept.mockReturnValueOnce(p1.promise);
    const onPlanned = vi.fn(); picker({ onPlanned }); await tap(CONFIRM); expect(m.accept).toHaveBeenCalledTimes(1);
    bindAccount("user-b"); await settle(p1, { id: "s1" });
    expect([screen.queryByRole("status"), acc.mock.calls.length, onPlanned.mock.calls.length]).toEqual([null, 0, 0]);
    fresh();
    const p2 = makeDeferred<ReturnType<typeof preview>>(); m.preview.mockReturnValueOnce(p2.promise);
    const { unmount } = picker(); click(CONFIRM); unmount(); await settle(p2, preview());
    expect(m.accept).not.toHaveBeenCalled();
  }));
});
describe("the put-in-a-meal lock outlives the picker (audit r4)", () => {
  it("disables Close while placing and keeps outer trigger picker open", async () => {
    const onClose = vi.fn(), { pending } = await startAccept({ onClose });
    expect(btn("Close meal picker").disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole("region"), { key: "Escape" }); expect(onClose).not.toHaveBeenCalled();
    await settle(pending, { id: "s1" }); expect(btn("Close meal picker").disabled).toBe(false);
    fresh();
    const p2 = makeDeferred<{ id: string }>(); m.accept.mockReturnValueOnce(p2.promise);
    render(<PutInMeal recipe={RECIPE} initialDate={today} initialSlotId="meal-3" />); click("Put it in a meal");
    await tap(await screen.findByRole("button", { name: CONFIRM })); click("Close meal picker");
    expect(screen.getByRole("region", { name: "Put Bean stew in a meal" })).toBeTruthy(); await settle(p2, { id: "s1" });
  });
  it("sends one accept across mid-accept remount and forgets outcome after Done", async () => {
    const { pending, view } = await startAccept(); expect(m.accept).toHaveBeenCalledTimes(1);
    view.unmount(); picker(); expect(btn("Placing…").disabled).toBe(true); await tap("Placing…");
    expect([m.preview.mock.calls.length, m.accept.mock.calls.length]).toEqual([1, 1]); await settle(pending, { id: "s1" });
    expect([statusText(), screen.queryByRole("button", { name: CONFIRM })]).toEqual([has("In Meal 3, today"), null]);
    fresh(); const onClose = vi.fn(), first = picker({ onClose }); await tap(CONFIRM);
    expect(await screen.findByRole("status")).toBeTruthy(); click("Done"); expect(onClose).toHaveBeenCalledTimes(1);
    first.unmount(); picker(); expect(btn(CONFIRM)).toBeTruthy();
  });
  it.each<[string, boolean]>([["after settle (f2 MAJOR)", true], ["while in flight (g1 MAJOR)", false]])(
    "shows outcome on a picker remounted %s and blocks a repeat", async (_, settleBefore) => {
      const { pending, view } = await startAccept(); view.unmount();
      if (settleBefore) await settle(pending, { id: "s1" });
      picker(); if (!settleBefore) { expect(btn("Placing…")).toBeTruthy(); await settle(pending, { id: "s1" }); }
      expect([statusText(), screen.queryByRole("button", { name: CONFIRM }), m.accept.mock.calls.length])
        .toEqual([has("In Meal 3, today"), null, 1]);
    });
});
describe("planned dishes from resolveDay and accepted selections (JA-003)", () => {
  it("names an accepted server recipe, warns before replacing, and keeps eaten meals disabled", async () => {
    saveToday({ eaten: { "meal-2": `${today}T12:30:00Z` }, consumedSlots: { "meal-2": { baseMealId: "recipe:rev-meal-2",
      title: "Black bean and pepper rice bowls", components: [{ name: "Black bean and pepper rice bowls", qty: 1,
        unit: "whole", role: "free", macros: { kcal: 595, protein: 24, carbs: 85, fat: 14 } }] } } });
    m.loadSelections.mockResolvedValueOnce([oats()]); render(<PutInMealPicker recipe={RECIPE} initialDate={today} />);
    const meal3 = await within(group("Meal")).findByRole("button", { name: OATS_RE });
    const meal2 = btnIn(group("Meal"), /Meal 2/), meal1 = btnIn(group("Meal"), /Meal 1/);
    expect([meal3.textContent, meal2.textContent, meal2.disabled, meal1.textContent, meal1.getAttribute("aria-pressed")])
      .toEqual([expect.not.stringContaining("Empty"), re(/Eaten/), true, has("Empty"), "true"]);
    expect(meal2.textContent).not.toContain("Replaces"); click(meal3);
    expect(screen.getByText("This replaces Banana yogurt overnight oats in Meal 3.")).toBeTruthy();
  });
  it("never shows Empty while loading or after failure, and recovers on retry", async () => {
    const pending = makeDeferred<AcceptedRecipeSelection[]>(); m.loadSelections.mockReturnValueOnce(pending.promise);
    render(<PutInMealPicker recipe={RECIPE} initialDate={today} />);
    expect([group("Meal").textContent, btn("Checking meals…").disabled]).toEqual([re(/Checking…/), true]);
    expect(group("Meal").textContent).not.toContain("Empty");
    await settle(pending, [oats()]); expect([btn(OATS_RE), btn(/Meal 1.*Empty/)]).toHaveLength(2);
    cleanup(); m.loadSelections.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([oats()]);
    render(<PutInMealPicker recipe={RECIPE} initialDate={today} />);
    expect(await screen.findByText(/Couldn’t check what’s planned/)).toBeTruthy();
    expect(group("Meal").textContent).not.toContain("Empty");
    await tap("Try again"); expect(await screen.findByRole("button", { name: OATS_RE })).toBeTruthy();
  });
  it("does not select an eaten initialSlotId, stays usable across sync, and follows ruleReviewReady", async () => {
    saveToday({ eaten: { "meal-2": `${today}T12:30:00Z` } });
    m.loadSelections.mockResolvedValueOnce([makeAcceptedSelection(today, "meal-2", "Black bean and pepper rice bowls"),
      makeAcceptedSelection(today, "meal-1", "Oats"), makeAcceptedSelection(today, "meal-3", "Bean chili")]);
    render(<PutInMealPicker recipe={RECIPE} initialDate={today} initialSlotId="meal-2" />);
    const meal2 = await screen.findByRole("button", { name: /Meal 2.*Eaten/ }) as HTMLButtonElement;
    expect([meal2.disabled, meal2.getAttribute("aria-pressed"), btn("Choose a meal").disabled]).toEqual([true, "false", true]);
    expect(meal2.textContent).not.toContain("Replaces"); cleanup(); saveStore(defaultStore());
    render(<PutInMealPicker recipe={RECIPE} initialDate={today} />);
    const confirm = await screen.findByRole("button", { name: /Put in Meal 1/ }) as HTMLButtonElement;
    const pending = makeDeferred<AcceptedRecipeSelection[]>(); m.loadSelections.mockReturnValueOnce(pending.promise);
    emit(SYNCED_EVENT); expect([confirm.isConnected, confirm.disabled]).toEqual([true, false]);
    expect(group("Meal").textContent).not.toContain("Checking…");
    await settle(pending, [oats()]); expect(await screen.findByRole("button", { name: OATS_RE })).toBeTruthy();
    for (const ruleReviewReady of [false, true]) {
      const store = defaultStore(); saveStore({ ...store, settings: { ...store.settings, ruleReviewReady } });
      readMealSlots(today, { selections: [], eligibleFoodIds: new Set(["f1"]) });
      expect(m.resolveInputs).toHaveBeenLastCalledWith(expect.objectContaining({ ruleReviewReady }));
    }
  });
});
