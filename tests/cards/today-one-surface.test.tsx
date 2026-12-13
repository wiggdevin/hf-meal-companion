// @vitest-environment jsdom
/** Today as one surface: one title, one tap to log the plan, setup when targets are missing (JB-004, JB-005, JA-006). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Today from "@/app/page";
import { RECIPE_RECHECK } from "@/lib/foods/rule-marks";
import type { Macros, Meal, ResolvedDay, ResolvedSlot, RuleMark, Store } from "@/lib/types";
import { closeAccount } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { SUGGESTIONS_NEED_CONNECTION } from "@/lib/meals/snapshot";
import { SETTLE_MS } from "@/components/today/overview/NextMealRow";

const saveEaten = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({})));
const lastSync = vi.hoisted(() => ({ at: null as string | null, targets: null as string | null }));
const pinned = vi.hoisted(() => ({ store: null as unknown as Store, day: null as unknown as ResolvedDay,
  /** The stored day, for what asks the store and not the plan (an Undo). */
  stored: null as { eaten?: Record<string, string> } | null }));
/** The food-rule check behind Today: each read answers with every food until a test says otherwise. */
const rules = vi.hoisted(() => ({ gate: "ready", read: null as null | (() => Promise<Set<string>>) }));

/** Holds the plan sheet's code back, as a slow line does, until a test lets it through. */
const planCode = vi.hoisted(() => { let arrive = () => {}; const here = new Promise<void>((resolve) => { arrive = resolve; }); return { here, arrive: () => arrive() }; });
vi.mock("@/components/PlanSheet", async (original) => { await planCode.here; return original<object>(); });

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/store", async (original) => ({ ...(await original<object>()),
  loadStore: () => pinned.store, saveStore: () => {}, getDay: () => pinned.stored }));
// The day strip resolves many dates through the same function: keep the pinned day, take the date asked for.
vi.mock("@/lib/resolve", async (original) => ({ ...(await original<object>()),
  resolveDay: (_store: Store, date: string) => ({ ...pinned.day, date }) }));
vi.mock("@/lib/plan-day-client", async (original) => ({ ...(await original<object>()), saveEatenSlot: saveEaten }));
vi.mock("@/lib/sync/client", async (original) => ({ ...(await original<object>()), 
  lastSyncAt: async () => lastSync.at, targetsReadAt: async () => lastSync.targets }));
vi.mock("@/lib/foods/eligible-client", async (original) => ({ ...(await original<object>()),
  loadEligibleLocalFoodIds: async (_account: unknown, foods: Record<string, unknown>) =>
    rules.read ? rules.read() : new Set(Object.keys(foods)) }));
vi.mock("@/lib/foods/today-starter", () => ({ refreshStarterGate: async () => rules.gate }));
vi.mock("@/lib/log/today-state", async (original) => ({ ...(await original<object>()), savingElsewhere: async () => null }));
vi.mock("@/lib/log-commit-client", async (original) => ({ ...(await original<object>()), logEntryStates: async () => ({
  pending: new Set<string>(), stale: new Set<string>(), unsaved: new Set<string>(), lost: new Set<string>() }) }));
vi.mock("@/lib/estimator-client", async (original) => ({ ...(await original<object>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (original) => ({ ...(await original<object>()),
  readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({}) }));
vi.mock("@/lib/health/capability-client", () => ({ useBodyCapability: () => "enabled" }));

const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };

const MEAL: Meal = {
  id: "meal:oats", name: "Oats and berries", slot: "meal-1",
  components: [{ name: "Oats", qty: 80, unit: "g", role: "carb",
    macros: { kcal: 300, protein: 10, carbs: 54, fat: 6 } }],
  macros: { kcal: 300, protein: 10, carbs: 54, fat: 6 }, prepMinutes: 5, tags: [],
};

const EMPTY_SLOT: ResolvedSlot = {
  slot: "meal-1", time: "08:00", label: "Breakfast", meal: null, components: [],
  macros: ZERO, eaten: false,
};

const PLANNED_SLOT: ResolvedSlot = {
  ...EMPTY_SLOT, meal: MEAL, components: MEAL.components, macros: MEAL.macros,
};

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

beforeEach(async () => {
  HTMLElement.prototype.scrollTo = () => {};
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  lastSync.at = null;
  lastSync.targets = null;
  saveEaten.mockClear();
  pinned.stored = null;
  rules.gate = "ready";
  rules.read = null;
  window.history.replaceState(null, "", "/");
  await resetTestAccount();
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); closeAccount(); });

async function renderToday(slots: ResolvedSlot[]): Promise<void> {
  pinned.store = { version: 1, firstOpenedAt: isoDaysAgo(2), days: {}, foods: {},
    settings: { trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true,
      slotTimes: {}, shiftMinutes: 0, changedAt: null } };
  pinned.day = { date: isoDaysAgo(0), dayType: "rest", isFloorDay: false, targets: null,
    slots, extras: [], consumed: ZERO, waterCups: 0 };
  await act(async () => { render(<Today />); });
}

describe("Today, one surface", () => {
  /** The numbers and controls that were on Today twice (JB-005). */
  it("JB-005: one title, one calorie summary and no second water control or meal log at rest", async () => {
    await renderToday([PLANNED_SLOT]);
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Today"]);
    const controls = document.querySelector<HTMLDetailsElement>("#day-controls")!;
    expect(controls.open).toBe(false);
    // The calendar, the Overview and the water cups live in the closed section and nowhere else.
    for (const selector of ["[data-cockpit]", "[data-cup-control]"]) {
      const found = [...document.querySelectorAll(selector)];
      expect(found.length, selector).toBeGreaterThan(0);
      expect(found.every((element) => controls.contains(element)), selector).toBe(true);
    }
    expect(document.querySelectorAll(".balance")).toHaveLength(1);
    expect(document.querySelector(".mealList")).toBeNull();
    // jsdom does not hide what a closed <details> holds, so "at rest" is asked as "only in there".
    expect(screen.getAllByRole("button", { name: /water/i }).every((button) => controls.contains(button))).toBe(true);
  });

  it("JB-004: logs the planned meal with one tap on Today", async () => {
    await renderToday([PLANNED_SLOT]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Log Oats and berries" })); });
    await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
    expect(saveEaten.mock.calls[0].slice(0, 2)).toEqual([isoDaysAgo(0), "meal-1"]);
    expect(saveEaten.mock.calls[0][2]).toEqual(expect.any(String)); // eaten at this time, not cleared
  });

  describe("a planned meal the food rules mark is reviewed before it is logged", () => {
    const BLOCKED: RuleMark = { verdict: "blocked", reason: "Oats has gluten, which your rules exclude." };
    const UNKNOWN: RuleMark = { verdict: "unknown", reason: "Oats has not been verified against your current food rules." };
    const PENDING: RuleMark = { verdict: "unknown", reason: RECIPE_RECHECK };
    const marked = (mark: RuleMark): ResolvedSlot =>
      ({ ...PLANNED_SLOT, ruleMark: mark, componentRuleMarks: [mark] });
    const card = () => document.querySelector<HTMLElement>('[data-slot-card="meal-1"]')!;
    const tap = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
    const opened = () => card().querySelector('[aria-expanded="true"]') !== null;
    beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });

    it.each([["blocked", BLOCKED], ["unknown", UNKNOWN], ["still being checked", PENDING]])(
      "%s: the primary action opens the meal's card and writes nothing; the card then logs it", async (_state, mark) => {
        await renderToday([marked(mark)]);
        expect(document.querySelector(".todayPrimary")!.textContent).toContain(mark.reason);
        await tap("Review Oats and berries");
        expect(saveEaten).not.toHaveBeenCalled();
        expect(opened()).toBe(true);
        expect(card().contains(document.activeElement)).toBe(true);
        expect(card().textContent).toContain(mark.reason);
        await act(async () => { fireEvent.click(within(card()).getByRole("button", { name: /eaten/i })); });
        await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
      });

    it("the Overview's check says the same and opens the same card", async () => {
      await renderToday([marked(BLOCKED)]);
      expect(screen.queryByRole("button", { name: "Mark Oats and berries eaten" })).toBeNull();
      await tap(/^Review Oats and berries before/);
      expect(saveEaten).not.toHaveBeenCalled();
      expect(opened()).toBe(true);
    });

    it("a mark that arrives while Today is open turns Log into Review", async () => {
      await renderToday([PLANNED_SLOT]);
      expect(screen.getByRole("button", { name: "Log Oats and berries" })).toBeTruthy();
      pinned.day = { ...pinned.day, slots: [marked(PENDING)] };
      await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
      await tap("Review Oats and berries");
      expect(saveEaten).not.toHaveBeenCalled();
    });

    it.each([["the primary action", "Log Oats and berries"], ["the Overview's check", "Mark Oats and berries eaten"]])(
      "a mark that is newer than the screen still stops %s", async (_control, name) => {
        await renderToday([PLANNED_SLOT]);
        // The rules changed under the page: nothing has told it to render again.
        pinned.day = { ...pinned.day, slots: [marked(BLOCKED)] };
        await tap(name);
        expect(saveEaten).not.toHaveBeenCalled();
        expect(opened()).toBe(true);
        expect(document.querySelector(".todayPrimary")!.textContent).toContain(BLOCKED.reason);
      });
  });

  /** Review 2026-12-13: the meal on screen and the plan behind it can part between a sync and the redraw. */
  describe("a meal is logged only while it is still the meal on screen", () => {
    const SUGGESTED: Meal = { ...MEAL, id: "suggested:oats" };
    const planned = (over: Partial<ResolvedSlot> = {}): ResolvedSlot => ({ ...PLANNED_SLOT, meal: SUGGESTED, ...over });
    const egg = { name: "Eggs", qty: 2, unit: "whole" as const, role: "protein" as const,
      macros: { kcal: 140, protein: 12, carbs: 1, fat: 10 } };
    const EGGS = planned({ meal: { ...SUGGESTED, id: "suggested:eggs", name: "Eggs on toast", components: [egg] },
      components: [egg], macros: egg.macros });
    const BLOCKED: RuleMark = { verdict: "blocked", reason: "Oats is on your Avoid list." };
    const marked = planned({ ruleMark: BLOCKED, componentRuleMarks: [BLOCKED] });
    /** The plan moves under the page, as a sync does before it draws again. */
    const move = (slot: ResolvedSlot) => { pinned.day = { ...pinned.day, slots: [slot] }; };
    const card = () => document.querySelector<HTMLElement>('[data-slot-card="meal-1"]')!;
    const opened = () => card().querySelector('[aria-expanded="true"]') !== null;
    const tap = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
    const tapCard = () => act(async () => { fireEvent.click(within(card()).getByRole("button", { name: /eaten/i })); });
    const CHANGED = "This meal changed. Look at it again before you log it.";
    const CONTROLS = [["the primary action", "Log Oats and berries"], ["the Overview's check", "Mark Oats and berries eaten"]] as const;
    const MOVES: readonly (readonly [string, ResolvedSlot])[] = [
      ["another clean meal", EGGS],
      ["the same meal with another amount", planned({ components: [{ ...SUGGESTED.components[0], qty: 60 }] })],
      ["the same meal with another food", planned({ components: [{ ...SUGGESTED.components[0], name: "Rye flakes" }] })],
      ["an empty slot", EMPTY_SLOT],
    ];
    beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });

    it.each(CONTROLS)("%s logs exactly the foods on screen when nothing moved", async (_control, name) => {
      await renderToday([planned()]);
      await tap(name);
      await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
      expect(saveEaten.mock.calls[0][4]).toEqual(
        { baseMealId: "suggested:oats", title: "Oats and berries", components: SUGGESTED.components });
    });

    describe.each(CONTROLS)("%s", (_control, name) => {
      it.each(MOVES)("writes nothing once the plan holds %s, and shows it", async (_state, slot) => {
        await renderToday([planned()]);
        move(slot);
        await tap(name);
        expect(saveEaten).not.toHaveBeenCalled();
        expect(screen.getByText(CHANGED)).toBeTruthy();
        if (slot === EGGS) expect(screen.getByRole("button", { name: "Log Eggs on toast" })).toBeTruthy();
      });

      it("never marks a meal not eaten when another phone has just logged it", async () => {
        await renderToday([planned()]);
        move(planned({ eaten: true }));
        pinned.stored = { eaten: { "meal-1": "2026-12-13T08:00:00.000Z" } };
        await tap(name);
        expect(saveEaten).not.toHaveBeenCalled();
        expect(within(card()).getByRole("button", { name: "Eaten, Breakfast. Undo" })).toBeTruthy();
      });
    });

    it.each([["the primary action", "Review Oats and berries"], ["the Overview's check", /^Review Oats and berries before/]])(
      "%s that says Review opens the card, also when the mark has just cleared", async (_control, name) => {
        await renderToday([marked]);
        move(planned());
        await tap(name);
        expect(saveEaten).not.toHaveBeenCalled();
        expect(opened()).toBe(true);
      });

    it.each(MOVES)("the card's own button writes nothing once the plan holds %s", async (_state, slot) => {
      await renderToday([planned()]);
      move(slot);
      await tapCard();
      expect(saveEaten).not.toHaveBeenCalled();
      expect(screen.getByText(CHANGED)).toBeTruthy();
    });

    it("the card then logs the meal it shows", async () => {
      await renderToday([planned()]);
      move(EGGS);
      await tapCard();
      await tapCard();
      await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
      expect(saveEaten.mock.calls[0][4]).toEqual(
        { baseMealId: "suggested:eggs", title: "Eggs on toast", components: [egg] });
    });

    it("the card shows a mark that is newer than the screen first, and logs once it has been seen", async () => {
      await renderToday([planned()]);
      move(marked);
      await tapCard();
      expect(saveEaten).not.toHaveBeenCalled();
      expect(card().textContent).toContain(BLOCKED.reason);
      await tapCard();
      await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
    });

    it.each([...MOVES, ["the same meal, now marked", marked] as const])(
      "marking NOT eaten always goes through, also when the plan holds %s", async (_state, slot) => {
        await renderToday([planned({ eaten: true })]);
        pinned.stored = { eaten: { "meal-1": "2026-12-13T08:00:00.000Z" } };
        move(slot);
        await tapCard();
        await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
        expect(saveEaten.mock.calls[0][2]).toBeNull();
      });

    it("Undo takes back the log it belongs to, also after the plan has moved", async () => {
      await renderToday([planned()]);
      await tapCard();
      await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
      pinned.stored = { eaten: { "meal-1": "2026-12-13T08:00:00.000Z" } };
      move(EGGS);
      await tap("Undo");
      await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(2));
      expect(saveEaten.mock.calls[1][2]).toBeNull();
    });
  });

  describe("one tap logs only while the food rules are checked", () => {
    const card = () => document.querySelector<HTMLElement>('[data-slot-card="meal-1"]')!;
    const opened = () => card().querySelector('[aria-expanded="true"]') !== null;
    const tap = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
    const synced = () => act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    async function cardStillLogs() {
      await act(async () => { fireEvent.click(within(card()).getByRole("button", { name: /eaten/i })); });
      await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
    }
    beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });

    it.each([
      ["the primary action", "the check failed", "Review Oats and berries", "The check failed."],
      ["the Overview's check", "the check failed", /^Review Oats and berries before/, "The check failed."],
      ["the primary action", "the phone is offline", "Review Oats and berries", SUGGESTIONS_NEED_CONNECTION],
      ["the Overview's check", "the phone is offline", /^Review Oats and berries before/, SUGGESTIONS_NEED_CONNECTION],
    ])("%s opens the card when %s after a good one; the card still logs", async (_control, _state, name, message) => {
      await renderToday([PLANNED_SLOT]);
      expect(screen.getByRole("button", { name: "Log Oats and berries" })).toBeTruthy();
      rules.read = async () => { throw new Error(message); };
      await synced();
      expect(document.querySelector(".todayPrimary")!.textContent).toContain("Your food rules could not be checked just now.");
      // A control that has just changed its words takes no tap yet (useSettledMeal).
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, SETTLE_MS)); });
      await tap(name);
      expect(saveEaten).not.toHaveBeenCalled();
      expect(opened()).toBe(true);
      await cardStillLogs();
    });

    it.each([["the primary action", "Log Oats and berries"], ["the Overview's check", "Mark Oats and berries eaten"]])(
      "%s opens the card while a repeat check runs, and logs again after it", async (_control, name) => {
        await renderToday([PLANNED_SLOT]);
        let answer = (_: Set<string>) => {};
        rules.read = () => new Promise((resolve) => { answer = resolve; });
        await synced();
        await tap(name);
        expect(saveEaten).not.toHaveBeenCalled();
        expect(opened()).toBe(true);
        expect(screen.getByText("Still checking your food rules.")).toBeTruthy();
        await act(async () => { answer(new Set()); });
        await tap(name);
        await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
      });

    it("the card logs while a repeat check runs", async () => {
      await renderToday([PLANNED_SLOT]);
      rules.read = () => new Promise(() => {});
      await synced();
      await cardStillLogs();
    });

    it("says what to do when the food rules themselves wait for a review", async () => {
      rules.gate = "review";
      await renderToday([PLANNED_SLOT]);
      expect(document.querySelector(".todayPrimary")!.textContent).toContain("Your food rules need a review first.");
      await tap("Review Oats and berries");
      expect(saveEaten).not.toHaveBeenCalled();
      await cardStillLogs();
    });
  });

  it("JA-006: offers setup once the account's targets were read and there are none, never before", async () => {
    await renderToday([EMPTY_SLOT]);
    expect(screen.queryByRole("link", { name: "Set up your targets" })).toBeNull();
    // A pass ended, but with pages left or a failed projection: the targets may still be on the way.
    lastSync.at = "2026-12-12T10:00:00.000Z";
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect(screen.queryByRole("link", { name: "Set up your targets" })).toBeNull();
    lastSync.targets = "2026-12-12T10:00:05.000Z";
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect((await screen.findByRole("link", { name: "Set up your targets" })).getAttribute("href")).toBe("/settings#goals");

    const numbers = { kcal: 1800, protein: 120, carbs: 180, fat: 60 };
    pinned.store = { ...pinned.store, settings: { ...pinned.store.settings,
      activeTargetProfile: { revision: 1, training: numbers, rest: numbers } } } as Store;
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect(screen.queryByRole("link", { name: "Set up your targets" })).toBeNull();
  });

  it("on another date keeps the day controls closed and leads back to today", async () => {
    window.history.replaceState(null, "", `/?d=${isoDaysAgo(1)}`);
    await renderToday([PLANNED_SLOT]);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).not.toBe("Today");
    expect(document.querySelector<HTMLDetailsElement>("#day-controls")!.open).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Back to today" })); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Today");
  });
});

/** The plan and swap sheets are fetched apart from the page (item 11). These two run in order: the
 *  code arrives once and stays. */
describe("a meal card's flow whose code is fetched apart", () => {
  const tapPlan = () => fireEvent.click(screen.getByRole("button", { name: "Plan with JADOS" }));

  it("never folds the card onto an empty tray: it says it is opening, holds focus, then is the flow", async () => {
    await renderToday([EMPTY_SLOT]);
    tapPlan();
    const opening = screen.getByRole("region", { name: "Plan meal" });
    expect(within(opening).getByRole("status").textContent).toBe("Opening…");
    expect(within(opening).getByRole("button", { name: "Close" })).toBeTruthy();
    expect(document.activeElement).toBe(opening);
    planCode.arrive();
    const flow = await screen.findByRole("region", { name: /Plan Meal 1/ }, { timeout: 20_000 });
    expect(screen.queryByRole("region", { name: "Plan meal" })).toBeNull();
    expect(document.activeElement).toBe(flow);
  }, 30_000);

  it("opens in the same commit as the tap once the code is here, with focus in it", async () => {
    await renderToday([EMPTY_SLOT]);
    tapPlan();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: /Plan Meal 1/ }));
    expect(screen.queryByText("Opening…")).toBeNull();
  });
});
