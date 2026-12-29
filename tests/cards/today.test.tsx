// @vitest-environment jsdom
/** Render contract for Today cards, SlotCard gestures/drafts, SwapSheet pick, and async Today states. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup as html } from "react-dom/server";
import SlotCard from "@/components/SlotCard";
import SwapSheet from "@/components/SwapSheet";
import { RESCHEDULE_ERROR_MS } from "@/components/useMealReschedule";
import Today from "@/app/page";
import { generatedProteinAvailabilityForDay } from "@/lib/resolve";
import type { Macros, ResolvedDay, ResolvedSlot, Store, StoredDay } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { closeAccount } from "@/lib/device/account";
import { actClickBtn, btn, clickBtn, has, noop, qBtn } from "./_kit";
import { EMPTY_SLOT, MEAL, PLANNED_SLOT, SLOW, dispatchSynced, h1Text, isoDaysAgo, makeFood, resolvedDay, setupTodayDom, todayStore } from "./_today";

const mealEdit = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({})));
const eligible = vi.hoisted(() => vi.fn(async (_a: unknown, foods: Record<string, unknown>) => new Set(Object.keys(foods))));
const nav = vi.hoisted(() => ({ push: vi.fn() }));
const eligSeen = vi.hoisted(() => ({ values: [] as (ReadonlySet<string> | undefined)[] }));
const pinned = vi.hoisted(() => ({ store: null as unknown as Store, day: null as unknown as ResolvedDay,
  elsewhere: null as { date: string; count: number } | null, swapTarget: null as Macros | null, storedDay: null as StoredDay | null }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: nav.push, replace: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/store", async (orig) => ({ ...(await orig<typeof import("@/lib/store")>()), loadStore: () => pinned.store, saveStore: () => {}, getDay: () => pinned.storedDay }));
vi.mock("@/lib/resolve", async (orig) => {
  const actual = await orig<typeof import("@/lib/resolve")>();
  return { ...actual,
    resolveDay: (_s: Store, date: string, _w: number, ids?: ReadonlySet<string>) => { eligSeen.values.push(ids); return { ...pinned.day, date }; },
    scaledSlotTarget: (s: Store, d: string, dt: ResolvedDay["dayType"], sl: ResolvedSlot["slot"]) => pinned.swapTarget ?? actual.scaledSlotTarget(s, d, dt, sl) };
});
vi.mock("@/lib/plan-day-client", async (orig) => ({ ...(await orig<object>()), saveMealEdit: mealEdit }));
vi.mock("@/lib/foods/eligible-client", async (orig) => ({ ...(await orig<object>()), loadEligibleLocalFoodIds: eligible }));
vi.mock("@/lib/foods/today-starter", () => ({ refreshStarterGate: async () => "ready" }));
vi.mock("@/lib/log/today-state", async (orig) => ({ ...(await orig<object>()), savingElsewhere: async () => pinned.elsewhere }));
vi.mock("@/lib/log-commit-client", async (orig) => ({
  ...(await orig<object>()),
  logEntryStates: async () => ({ pending: new Set(), stale: new Set(), unsaved: new Set(), lost: new Set() }),
}));
vi.mock("@/lib/estimator-client", async (orig) => ({ ...(await orig<object>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (orig) => ({ ...(await orig<object>()), readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({}) }));
vi.mock("@/lib/health/capability-client", () => ({ useBodyCapability: () => "enabled" }));
vi.mock("@/lib/coach-client", async (orig) => ({ ...(await orig<object>()), postTurn: vi.fn(async () => { throw new Error("No coach in this card test"); }) }));

beforeEach(setupTodayDom);
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function renderToday(s: { store?: Partial<Store>; day?: Partial<ResolvedDay>; storedDay?: StoredDay; elsewhere?: { date: string; count: number } | null } = {}) {
  pinned.store = todayStore(s.store); pinned.day = resolvedDay(s.day); pinned.elsewhere = s.elsewhere ?? null;
  pinned.swapTarget = null; pinned.storedDay = s.storedDay ?? null;
  await act(async () => { render(<Today />); });
}
const slotCard = (slot: ResolvedSlot) => html(
  <SlotCard slot={slot} variant="focus" canSwap onToggleEaten={noop} onOpenSwap={noop} onOpenEdit={noop} onClear={noop} onDelete={noop} />);

describe("SlotCard", () => {
  it("renders empty, planned, rounded, eaten, actions, and collapsed states without extra controls", () => {
    has(slotCard(EMPTY_SLOT), ["Breakfast", "Nothing planned yet.", "Plan with JADOS", "Log what you ate"],
      ["Mark eaten, Breakfast", "Swap Breakfast", "Expand Breakfast"]);
    const planned = slotCard(PLANNED_SLOT);
    has(planned, ["Oats and berries", "300 calories: 10 grams protein, 54 grams carbs, 6 grams fat",
      "Mark eaten, Breakfast", "Swap Breakfast", "Expand Breakfast", "More for Breakfast", "Clear Breakfast", "Delete Breakfast"], ["Nothing planned yet."]);
    const rounded = { ...PLANNED_SLOT, macros: { kcal: 440.2, protein: 31.6, carbs: 52.199999999999996, fat: 11.9 } };
    has(slotCard(rounded), ['aria-label="440 calories: 32 grams protein, 52 grams carbs, 12 grams fat"']);
    expect(rounded.macros.carbs).toBe(52.199999999999996);
    has(slotCard({ ...PLANNED_SLOT, eaten: true, eatenAt: "2026-09-20T08:10:00.000Z" }), ["Eaten, Breakfast. Undo"]);
    has(slotCard({ ...PLANNED_SLOT, note: "Keep this private" }), [], ["Not logged", "Keep this private"]);
  });
  it("marks the card rescheduling once the hold arms, and alerts/auto-clears on refused reschedule", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { container } = render(
      <SlotCard slot={PLANNED_SLOT} variant="focus" canSwap onToggleEaten={noop} onOpenSwap={noop}
        onTimeChange={() => Promise.reject(new Error("offline"))} />,
    );
    const card = container.querySelector(".shell") as HTMLElement;
    expect(card.getAttribute("data-rescheduling")).toBeNull();
    fireEvent.pointerDown(card, { pointerType: "mouse", button: 0, clientX: 10, clientY: 300 });
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.getAttribute("data-rescheduling")).toBe("true");
    fireEvent.pointerMove(document, { pointerType: "mouse", clientX: 10, clientY: 400 });
    await act(async () => { fireEvent.pointerUp(document, { pointerType: "mouse" }); });
    expect(screen.getByRole("alert").textContent).toContain("Time could not be saved");
    act(() => { vi.advanceTimersByTime(RESCHEDULE_ERROR_MS); });
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it.each([false, true])("opens Swap on right swipe only when not eaten (eaten=%s)", (eaten) => {
    const onOpenSwap = vi.fn();
    const { container } = render(<SlotCard slot={{ ...PLANNED_SLOT, eaten }} variant="focus" canSwap onToggleEaten={noop} onOpenSwap={onOpenSwap} />);
    const card = container.querySelector("[data-meal-card]") as HTMLElement;
    fireEvent.pointerDown(card, { pointerType: "mouse", button: 0, clientX: 10, clientY: 300 });
    fireEvent.pointerMove(document, { pointerType: "mouse", clientX: 110, clientY: 302 });
    fireEvent.pointerUp(document, { pointerType: "mouse" });
    expect(onOpenSwap).toHaveBeenCalledTimes(eaten ? 0 : 1);
  });
  it("keeps long-press menu on inner text fields while suppressing it on the card surface", () => {
    const { container } = render(
      <SlotCard slot={PLANNED_SLOT} variant="focus" canSwap onToggleEaten={noop} onOpenSwap={noop}
        onTimeChange={noop} attachment={<input aria-label="Search" />} />,
    );
    const ev = () => new Event("contextmenu", { bubbles: true, cancelable: true });
    const [onField, onCard] = [ev(), ev()];
    screen.getByLabelText("Search").dispatchEvent(onField);
    container.querySelector("[data-meal-card]")!.dispatchEvent(onCard);
    expect([onField.defaultPrevented, onCard.defaultPrevented]).toEqual([false, true]);
  });
  it("keeps an ingredient draft across collapse and drops it on discard or meal change", async () => {
    const onSave = vi.fn();
    const view = (slot: ResolvedSlot) => <SlotCard slot={slot} variant="focus" canSwap onToggleEaten={noop} onOpenSwap={noop} foods={{}} onSaveComponents={onSave} />;
    const { container, rerender } = render(view(PLANNED_SLOT));
    const figures = () => container.querySelector("[data-meal-figures]")!.textContent ?? "";
    await actClickBtn("Expand Breakfast"); await actClickBtn("Increase Oats");
    expect(btn("Save ingredients")).toBeTruthy();
    expect(figures()).not.toContain("300");
    await actClickBtn("Collapse Breakfast"); expect(figures()).toContain("300");
    await actClickBtn("Expand Breakfast"); expect(btn("Save ingredients")).toBeTruthy();
    await actClickBtn("Discard"); expect(qBtn("Save ingredients")).toBeNull();
    expect(figures()).toContain("300"); expect(onSave).not.toHaveBeenCalled();
    await actClickBtn("Increase Oats"); expect(btn("Save ingredients")).toBeTruthy();
    rerender(view({ ...PLANNED_SLOT, components: MEAL.components.map((c) => ({ ...c, name: "Rice" })) }));
    expect(qBtn("Save ingredients")).toBeNull();
    rerender(view(PLANNED_SLOT)); expect(qBtn("Save ingredients")).toBeNull();
  });
  it("names SwapSheet's Today's pick rotation meal once", () => {
    const m = html(<SwapSheet slot="meal-1" options={[MEAL]} currentMealId={MEAL.id} isDefaultPick onSelect={noop} onUseRotation={noop} onClose={noop} />);
    has(m, ["Today&#x27;s pick: Oats and berries"]);
    expect(m.split("Oats and berries").length - 1).toBe(1);
  });
});

describe("Today, the page", () => {
  const tofu = makeFood("tofu", "protein", { protein: 10, carbs: 0, fat: 1 });
  const lentils = makeFood("lentils", "protein", { protein: 10, carbs: 0, fat: 1 });
  const target = { kcal: 1800, protein: 120, carbs: 180, fat: 60 };
  const targetProf = { revision: 1, training: target, rest: target };

  it("keeps the displaced Body card off Today and renders empty slots on nothing planned", async () => {
    await renderToday({ day: { targets: { kcal: 2_000, protein: 150, carbs: 200, fat: 70 } } });
    expect(document.querySelector('main section.shell :is(a[href="/body"], a[href="/train"])')).toBeNull();
    cleanup();
    await renderToday({ day: { slots: [EMPTY_SLOT] } });
    for (const s of ["Nothing planned yet.", "Plan with JADOS", "Log what you ate"]) expect(screen.getAllByText(s).length).toBeGreaterThan(0);
    expect(screen.queryByText(/That is not fat/)).toBeNull();
  });
  it("explains when changed Eats leave a slot with no protein at all", async () => {
    await resetTestAccount();
    const store = { foods: { tofu, lentils }, settings: { ...todayStore().settings, ruleReviewReady: true, mealsPerDay: 3, activeTargetProfile: targetProf } };
    expect(generatedProteinAvailabilityForDay(todayStore(store), isoDaysAgo(0), new Set(["tofu", "lentils"]))).toEqual({ available: 2, required: 2 });
    await renderToday({ store, day: { slots: [EMPTY_SLOT, { ...EMPTY_SLOT, slot: "meal-2" }, { ...EMPTY_SLOT, slot: "meal-3" }] } });
    expect(screen.queryByText(/eligible proteins? for/)).toBeNull();
    pinned.store = { ...pinned.store, foods: {} };
    await dispatchSynced();
    const notice = await screen.findByText(/0 eligible proteins for 3 meals\./);
    expect(notice.textContent).toBe("0 eligible proteins for 3 meals. Star a protein you like in Foods › Favorites.");
    expect(within(notice).getByRole("link", { name: "Foods › Favorites" }).getAttribute("href")).toBe("/foods#eats");
  });
  it("says why a halal or kosher person may have no suggestions", async () => {
    await resetTestAccount();
    const settings = { ...todayStore().settings, ruleReviewReady: true, dietPrefs: { flags: ["halal" as const] } };
    eligible.mockResolvedValueOnce(new Set());
    await renderToday({ store: { foods: {}, settings } });
    await screen.findByText(/No meal suggestions yet/);
    expect(screen.getByText(/can’t confirm halal or kosher/)).toBeTruthy();
  });
  it("rechecks eligible foods on sync, keeps last good IDs on failure, and skips while closing", async () => {
    await resetTestAccount(); eligible.mockClear(); eligSeen.values.length = 0;
    await renderToday();
    await waitFor(() => expect(eligible).toHaveBeenCalledWith(expect.anything(), {}));
    pinned.store = { ...pinned.store, foods: { tofu } };
    await dispatchSynced();
    await waitFor(() => expect(eligible).toHaveBeenCalledWith(expect.anything(), { tofu }));
    expect(screen.queryByText(/Your foods are not yet verified/)).toBeNull();
    await waitFor(() => expect(eligSeen.values.at(-1)?.has("tofu")).toBe(true));
    eligible.mockRejectedValueOnce(new Error("offline"));
    await dispatchSynced();
    await waitFor(() => expect(screen.getByText(/couldn’t verify your food rules/)).toBeTruthy());
    expect(eligSeen.values.at(-1)?.has("tofu")).toBe(true);
    eligible.mockClear();
    await act(async () => { closeAccount(); window.dispatchEvent(new Event("meal-companion:synced")); });
    expect(eligible).not.toHaveBeenCalled();
  });
  it("swaps meal alternatives and clears override when returning to suggested meal", async () => {
    await resetTestAccount(); mealEdit.mockClear();
    const foods = Object.fromEntries([...["chicken", "turkey", "salmon", "tofu", "beans", "eggs"].map((id) => [id, makeFood(id, "protein", { protein: 10, carbs: 0, fat: 1 })]),
      ["rice", makeFood("rice", "carb", { protein: 0, carbs: 10, fat: 0 })], ["oil", makeFood("oil", "fat", { protein: 0, carbs: 0, fat: 5 })]]);
    await renderToday({ store: { foods }, day: { slots: [PLANNED_SLOT] } });
    pinned.swapTarget = { kcal: 685, protein: 45, carbs: 70, fat: 20 };
    clickBtn("Swap Breakfast");
    const dialog = await screen.findByRole("region", { name: "Swap Breakfast" }, SLOW);
    expect(dialog.closest("[data-card-tray]")).toBeTruthy();
    fireEvent.click((await within(dialog).findAllByRole("button", { name: /calories/ }))[0]);
    fireEvent.click(await within(dialog).findByRole("button", { name: "Swap to this" }));
    await waitFor(() => expect(mealEdit).toHaveBeenCalledTimes(1));
    expect(mealEdit.mock.calls[0].slice(0, 2)).toEqual([pinned.day.date, "meal-1"]);
    expect(mealEdit.mock.calls[0][3]).toMatchObject({ components: expect.arrayContaining([expect.objectContaining({ role: "protein" })]), title: expect.any(String) });
    cleanup(); mealEdit.mockClear();
    await renderToday({
      day: { slots: [PLANNED_SLOT] },
      storedDay: { date: isoDaysAgo(0), itemOverrides: {
        "meal-1": { baseMealId: "meal:oats", components: MEAL.components, title: "Last choice" },
      } },
    });
    pinned.swapTarget = { kcal: 685, protein: 45, carbs: 70, fat: 20 };
    clickBtn("Swap Breakfast");
    fireEvent.click(await screen.findByRole("button", { name: "Back to the suggested meal" }, SLOW));
    await waitFor(() => expect(mealEdit).toHaveBeenCalledTimes(1));
    expect(mealEdit.mock.calls[0][3]).toMatchObject({ components: null, title: null });
  });
  it("opens planning sheet without routing and shows cleared fourth meal room left", async () => {
    nav.push.mockClear();
    await renderToday({ day: { slots: [EMPTY_SLOT] } });
    clickBtn("Plan with JADOS");
    expect(await screen.findByRole("region", { name: /Plan Meal 1 · 8:00 am/ }, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Today's plan" })).toBeTruthy();
    expect(nav.push).not.toHaveBeenCalled();
    cleanup();
    const date = isoDaysAgo(0);
    await renderToday({ store: { settings: { ...todayStore().settings, mealsPerDay: 4, activeTargetProfile: targetProf },
      days: { [date]: { date, itemOverrides: { "meal-4": { baseMealId: null, components: [], cleared: true } } } } },
      day: { slots: [{ ...EMPTY_SLOT, slot: "meal-4", label: "Meal 4", time: "20:00" }] } });
    clickBtn("Plan with JADOS");
    expect(await screen.findByText(/room left for this meal: about 450 kcal and 30 g protein/, {}, SLOW)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Target for this meal" })).toBeNull();
    expect(screen.queryByText("Your targets will appear after your profile is ready")).toBeNull();
  });
  it("raises saving elsewhere banner and floor-day banner under visible Today title", async () => {
    await renderToday({ elsewhere: { date: isoDaysAgo(1), count: 2 } });
    expect(screen.getByText(/still saving\. Tap to see them\./)).toBeTruthy();
    cleanup();
    await renderToday({ day: { isFloorDay: true, slots: [PLANNED_SLOT] } });
    expect(screen.getByText(/Quick meals on\./) && btn("Swap Breakfast")).toBeTruthy();
    cleanup();
    await renderToday();
    expect(screen.queryByText(/Quick meals on\./)).toBeNull();
    expect(h1Text()).toBe("Today");
    expect(qBtn("Back to today")).toBeNull();
  });
});
