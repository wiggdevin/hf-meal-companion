// @vitest-environment jsdom
/** Today as one surface: one title, one-tap logging (mocked & real plan), rule guards, setup, and lazy PlanSheet. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import Today from "@/app/page";
import { RECIPE_RECHECK } from "@/lib/foods/rule-marks";
import type { Meal, ResolvedDay, ResolvedSlot, RuleMark, Store } from "@/lib/types";
import { closeAccount } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";
import { SUGGESTIONS_NEED_CONNECTION } from "@/lib/meals/snapshot";
import { SETTLE_MS } from "@/components/today/overview/NextMealRow";
import { actClick, actClickBtn, btn, qBtn } from "./_kit";
import { EMPTY_SLOT, MEAL, PLANNED_SLOT, cardOf, dispatchSynced, generatedDays, h1Text, isCardOpen, isoDaysAgo, resolvedDay, setupTodayDom, todayStore } from "./_today";
const saveEaten = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({})));
const lastSync = vi.hoisted(() => ({ at: null as string | null, targets: null as string | null }));
const pinned = vi.hoisted(() => ({ store: null as unknown as Store, day: null as unknown as ResolvedDay,
  stored: null as { eaten?: Record<string, string> } | null, realResolve: false, cloneStore: false }));
const rules = vi.hoisted(() => ({ gate: "ready", read: null as null | (() => Promise<Set<string>>) }));
const planCode = vi.hoisted(() => { let arrive = () => {}; return { here: new Promise<void>((r) => { arrive = r; }), arrive: () => arrive() }; });

vi.mock("@/components/PlanSheet", async (orig) => { await planCode.here; return orig<object>(); });
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/store", async (orig) => ({
  ...(await orig<object>()),
  loadStore: () => (pinned.cloneStore ? structuredClone(pinned.store) : pinned.store),
  saveStore: () => {},
  getDay: () => pinned.stored,
}));
vi.mock("@/lib/resolve", async (orig) => {
  const a = await orig<typeof import("@/lib/resolve")>();
  return {
    ...a,
    resolveDay: (s: Store, d: string, w: number, e?: ReadonlySet<string>) =>
      pinned.realResolve ? a.resolveDay(s, d, w, e) : { ...pinned.day, date: d },
  };
});
vi.mock("@/lib/plan-day-client", async (orig) => ({ ...(await orig<object>()), saveEatenSlot: saveEaten }));
vi.mock("@/lib/sync/client", async (orig) => ({ ...(await orig<object>()), lastSyncAt: async () => lastSync.at, targetsReadAt: async () => lastSync.targets }));
vi.mock("@/lib/foods/eligible-client", async (orig) => ({
  ...(await orig<object>()),
  loadEligibleLocalFoodIds: async (_a: unknown, foods: Store["foods"]) =>
    pinned.realResolve
      ? new Set(Object.values(foods).filter((f) => f.status === "eats").map((f) => f.id))
      : (rules.read ? rules.read() : new Set(Object.keys(foods))),
}));
vi.mock("@/lib/foods/today-starter", () => ({ refreshStarterGate: async () => rules.gate }));
vi.mock("@/lib/log/today-state", async (orig) => ({ ...(await orig<object>()), savingElsewhere: async () => null }));
vi.mock("@/lib/log-commit-client", async (orig) => ({
  ...(await orig<object>()),
  logEntryStates: async () => ({ pending: new Set(), stale: new Set(), unsaved: new Set(), lost: new Set() }),
}));
vi.mock("@/lib/estimator-client", async (orig) => ({ ...(await orig<object>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (orig) => ({ ...(await orig<object>()), readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({}) }));
vi.mock("@/lib/health/capability-client", () => ({ useBodyCapability: () => "enabled" }));

beforeEach(async () => {
  setupTodayDom(); Element.prototype.scrollIntoView = vi.fn();
  lastSync.at = lastSync.targets = null; saveEaten.mockClear();
  pinned.stored = null; pinned.realResolve = pinned.cloneStore = false; rules.gate = "ready"; rules.read = null;
  window.history.replaceState(null, "", "/");
  await resetTestAccount();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); closeAccount(); });

const renderToday = async (slots: ResolvedSlot[]) => {
  pinned.store = todayStore(); pinned.day = resolvedDay({ slots });
  await act(async () => { render(<Today />); });
};
const tapCard = () => actClick(within(cardOf()).getByRole("button", { name: /eaten/i }));
const cardLogs = async () => { await tapCard(); await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1)); };
const primaryText = () => document.querySelector(".todayPrimary")!.textContent;

describe("Today, one surface", () => {
  it("JB-005 & JB-004: one title/summary, closed day controls, and one-tap meal log", async () => {
    await renderToday([PLANNED_SLOT]);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Today"]);
    const controls = document.querySelector<HTMLDetailsElement>("#day-controls")!;
    expect(controls.open).toBe(false);
    for (const sel of ["[data-cockpit]", "[data-cup-control]"]) {
      const found = [...document.querySelectorAll(sel)];
      expect(found.length, sel).toBeGreaterThan(0);
      expect(found.every((el) => controls.contains(el)), sel).toBe(true);
    }
    expect(document.querySelectorAll(".balance")).toHaveLength(1);
    expect(document.querySelector(".mealList")).toBeNull();
    expect(screen.getAllByRole("button", { name: /water/i }).every((b) => controls.contains(b))).toBe(true);
    await actClickBtn("Log Oats and berries");
    await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
    expect(saveEaten.mock.calls[0].slice(0, 2)).toEqual([isoDaysAgo(0), "meal-1"]);
    expect(saveEaten.mock.calls[0][2]).toEqual(expect.any(String));
  });

  describe("marked planned meals are reviewed before logging", () => {
    const BLOCKED: RuleMark = { verdict: "blocked", reason: "Oats has gluten, which your rules exclude." };
    const UNKNOWN: RuleMark = { verdict: "unknown", reason: "Oats has not been verified against your current food rules." };
    const PENDING: RuleMark = { verdict: "unknown", reason: RECIPE_RECHECK };
    const marked = (ruleMark: RuleMark): ResolvedSlot => ({ ...PLANNED_SLOT, ruleMark, componentRuleMarks: [ruleMark] });

    it.each([["blocked", BLOCKED], ["unknown", UNKNOWN], ["pending", PENDING]])("%s opens card before logging", async (_s, mark) => {
      await renderToday([marked(mark)]);
      expect(primaryText()).toContain(mark.reason);
      await actClickBtn("Review Oats and berries");
      expect(saveEaten).not.toHaveBeenCalled();
      expect(isCardOpen() && cardOf().contains(document.activeElement)).toBe(true);
      expect(cardOf().textContent).toContain(mark.reason);
      await cardLogs();
    });
    it("Overview check, arriving mark, and newer mark all stop one-tap logging", async () => {
      await renderToday([marked(BLOCKED)]);
      expect(qBtn("Mark Oats and berries eaten")).toBeNull();
      await actClickBtn(/^Review Oats and berries before/);
      expect(saveEaten).not.toHaveBeenCalled(); expect(isCardOpen()).toBe(true);
      cleanup();
      await renderToday([PLANNED_SLOT]);
      expect(btn("Log Oats and berries")).toBeTruthy();
      pinned.day = { ...pinned.day, slots: [marked(PENDING)] };
      await dispatchSynced();
      await actClickBtn("Review Oats and berries");
      expect(saveEaten).not.toHaveBeenCalled();
      for (const name of ["Log Oats and berries", "Mark Oats and berries eaten"]) {
        cleanup(); await renderToday([PLANNED_SLOT]);
        pinned.day = { ...pinned.day, slots: [marked(BLOCKED)] };
        await actClickBtn(name);
        expect(saveEaten).not.toHaveBeenCalled(); expect(isCardOpen()).toBe(true);
        expect(primaryText()).toContain(BLOCKED.reason);
      }
    });
  });

  describe("a meal is logged only while still on screen", () => {
    const SUG: Meal = { ...MEAL, id: "suggested:oats" };
    const planned = (over: Partial<ResolvedSlot> = {}): ResolvedSlot => ({ ...PLANNED_SLOT, meal: SUG, ...over });
    const egg = { name: "Eggs", qty: 2, unit: "whole" as const, role: "protein" as const, macros: { kcal: 140, protein: 12, carbs: 1, fat: 10 } };
    const EGGS = planned({ meal: { ...SUG, id: "suggested:eggs", name: "Eggs on toast", components: [egg] }, components: [egg], macros: egg.macros });
    const BLOCKED: RuleMark = { verdict: "blocked", reason: "Oats is on your Avoid list." };
    const marked = planned({ ruleMark: BLOCKED, componentRuleMarks: [BLOCKED] });
    const move = (slot: ResolvedSlot) => { pinned.day = { ...pinned.day, slots: [slot] }; };
    const CHANGED = "This meal changed. Look at it again before you log it.";
    const CONTROLS = [["primary", "Log Oats and berries"], ["Overview", "Mark Oats and berries eaten"]] as const;
    const MOVES: readonly (readonly [string, ResolvedSlot])[] = [
      ["another meal", EGGS], ["changed amount", planned({ components: [{ ...SUG.components[0], qty: 60 }] })],
      ["changed food", planned({ components: [{ ...SUG.components[0], name: "Rye flakes" }] })], ["empty slot", EMPTY_SLOT],
    ];

    it.each(CONTROLS)("%s logs exact foods when unchanged and refuses to un-eat a remote log", async (_c, name) => {
      await renderToday([planned()]);
      await actClickBtn(name);
      await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
      expect(saveEaten.mock.calls[0][4]).toEqual({ baseMealId: "suggested:oats", title: "Oats and berries", components: SUG.components });
      cleanup(); saveEaten.mockClear();
      await renderToday([planned()]);
      move(planned({ eaten: true })); pinned.stored = { eaten: { "meal-1": "2026-12-13T08:00:00.000Z" } };
      await actClickBtn(name);
      expect(saveEaten).not.toHaveBeenCalled();
      expect(within(cardOf()).getByRole("button", { name: "Eaten, Breakfast. Undo" })).toBeTruthy();
    });
    it.each(MOVES)("all three controls write nothing once plan holds %s", async (_s, slot) => {
      for (const [, name] of CONTROLS) {
        cleanup(); await renderToday([planned()]); move(slot); await actClickBtn(name);
        expect(saveEaten).not.toHaveBeenCalled(); expect(screen.getByText(CHANGED)).toBeTruthy();
        if (slot === EGGS) expect(btn("Log Eggs on toast")).toBeTruthy();
      }
      cleanup(); await renderToday([planned()]); move(slot); await tapCard();
      expect(saveEaten).not.toHaveBeenCalled(); expect(screen.getByText(CHANGED)).toBeTruthy();
    });
    it("Review opens card when mark clears; card logs shown meal, shows newer mark, un-eats, and Undo works", async () => {
      for (const name of ["Review Oats and berries", /^Review Oats and berries before/]) {
        cleanup(); await renderToday([marked]); move(planned()); await actClickBtn(name);
        expect(saveEaten).not.toHaveBeenCalled(); expect(isCardOpen()).toBe(true);
      }
      cleanup(); await renderToday([planned()]); move(EGGS); await tapCard(); await cardLogs();
      expect(saveEaten.mock.calls[0][4]).toEqual({ baseMealId: "suggested:eggs", title: "Eggs on toast", components: [egg] });
      cleanup(); saveEaten.mockClear(); await renderToday([planned()]); move(marked); await tapCard();
      expect(saveEaten).not.toHaveBeenCalled(); expect(cardOf().textContent).toContain(BLOCKED.reason); await cardLogs();
      for (const [, slot] of [...MOVES, ["marked", marked] as const]) {
        cleanup(); saveEaten.mockClear(); await renderToday([planned({ eaten: true })]);
        pinned.stored = { eaten: { "meal-1": "2026-12-13T08:00:00.000Z" } }; move(slot); await cardLogs();
        expect(saveEaten.mock.calls[0][2]).toBeNull();
      }
      cleanup(); saveEaten.mockClear(); await renderToday([planned()]); await cardLogs();
      pinned.stored = { eaten: { "meal-1": "2026-12-13T08:00:00.000Z" } }; move(EGGS); await actClickBtn("Undo");
      await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(2));
      expect(saveEaten.mock.calls[1][2]).toBeNull();
    });
  });

  describe("one tap logs only while food rules are checked", () => {
    it.each([
      ["Review Oats and berries", "The check failed."], [/^Review Oats and berries before/, "The check failed."],
      ["Review Oats and berries", SUGGESTIONS_NEED_CONNECTION], [/^Review Oats and berries before/, SUGGESTIONS_NEED_CONNECTION],
    ])("opens card for %s when check errors/offline (%s); card still logs", async (name, msg) => {
      await renderToday([PLANNED_SLOT]);
      rules.read = async () => { throw new Error(msg); };
      await dispatchSynced();
      expect(primaryText()).toContain("Your food rules could not be checked just now.");
      await act(async () => { await new Promise((r) => setTimeout(r, SETTLE_MS)); });
      await actClickBtn(name);
      expect(saveEaten).not.toHaveBeenCalled(); expect(isCardOpen()).toBe(true); await cardLogs();
    });
    it("opens card during pending repeat check, logs after, and honors review gate", async () => {
      for (const name of ["Log Oats and berries", "Mark Oats and berries eaten"]) {
        cleanup(); saveEaten.mockClear(); rules.read = null; await renderToday([PLANNED_SLOT]);
        let answer = (_: Set<string>) => {};
        rules.read = () => new Promise((r) => { answer = r; });
        await dispatchSynced(); await actClickBtn(name);
        expect(saveEaten).not.toHaveBeenCalled(); expect(isCardOpen()).toBe(true);
        expect(screen.getByText("Still checking your food rules.")).toBeTruthy();
        await act(async () => { answer(new Set()); }); await actClickBtn(name);
        await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
      }
      cleanup(); saveEaten.mockClear(); await renderToday([PLANNED_SLOT]);
      rules.read = () => new Promise(() => {}); await dispatchSynced(); await cardLogs();
      cleanup(); saveEaten.mockClear(); rules.gate = "review"; await renderToday([PLANNED_SLOT]);
      expect(primaryText()).toContain("Your food rules need a review first.");
      await actClickBtn("Review Oats and berries"); expect(saveEaten).not.toHaveBeenCalled(); await cardLogs();
    });
  });

  it("JA-006 setup link gating, other-date navigation, and lazy PlanSheet opening", async () => {
    await renderToday([EMPTY_SLOT]);
    expect(screen.queryByRole("link", { name: "Set up your targets" })).toBeNull();
    lastSync.at = "2026-12-12T10:00:00.000Z"; await dispatchSynced();
    expect(screen.queryByRole("link", { name: "Set up your targets" })).toBeNull();
    lastSync.targets = "2026-12-12T10:00:05.000Z"; await dispatchSynced();
    expect((await screen.findByRole("link", { name: "Set up your targets" })).getAttribute("href")).toBe("/settings#goals");
    const n = { kcal: 1800, protein: 120, carbs: 180, fat: 60 };
    pinned.store = { ...pinned.store, settings: { ...pinned.store.settings, activeTargetProfile: { revision: 1, training: n, rest: n } } } as Store;
    await dispatchSynced(); expect(screen.queryByRole("link", { name: "Set up your targets" })).toBeNull();
    cleanup();
    window.history.replaceState(null, "", `/?d=${isoDaysAgo(1)}`); await renderToday([PLANNED_SLOT]);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(h1Text()).not.toBe("Today");
    expect(document.querySelector<HTMLDetailsElement>("#day-controls")!.open).toBe(false);
    await actClickBtn("Back to today"); expect(h1Text()).toBe("Today");
    cleanup();
    await renderToday([EMPTY_SLOT]); await actClickBtn("Plan with JADOS");
    const opening = screen.getByRole("region", { name: "Plan meal" });
    expect(within(opening).getByRole("status").textContent).toBe("Opening…");
    expect(within(opening).getByRole("button", { name: "Close" })).toBeTruthy();
    expect(document.activeElement).toBe(opening);
    planCode.arrive();
    const flow = await screen.findByRole("region", { name: /Plan Meal 1/ }, { timeout: 20_000 });
    expect(screen.queryByRole("region", { name: "Plan meal" })).toBeNull();
    expect(document.activeElement).toBe(flow);
    cleanup(); await renderToday([EMPTY_SLOT]); await actClickBtn("Plan with JADOS");
    expect(document.activeElement).toBe(screen.getByRole("region", { name: /Plan Meal 1/ }));
    expect(screen.queryByText("Opening…")).toBeNull();
  }, 30_000);
});

describe("one tap on a real generated plan", () => {
  const logged = (i: number) => saveEaten.mock.calls[i][4] as { title: string; components: { name: string }[] };
  const primary = () => btn(/^Log (?!what you ate)/);
  const mountReal = async () => {
    pinned.realResolve = pinned.cloneStore = true; pinned.store = generatedDays();
    await act(async () => { render(<Today />); });
    await act(async () => { await new Promise((r) => setTimeout(r, SETTLE_MS)); });
  };
  it("logs generated meals in one tap and stops once a meal's food moves to Avoid", async () => {
    await mountReal();
    const name = primary().textContent!;
    await actClick(primary()); await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
    expect(name).toContain(logged(0).title);
    const cards = screen.getAllByRole("button", { name: /^Mark eaten, / });
    expect(cards.length).toBeGreaterThan(2);
    for (const [i, card] of cards.entries()) {
      await actClick(card); await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(i + 2));
      expect(logged(i + 1).components.length).toBeGreaterThan(0);
    }
    cleanup(); saveEaten.mockClear(); await mountReal();
    await actClick(primary()); await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
    const inMeal = new Set(logged(0).components.map((p) => p.name));
    const food = Object.values(pinned.store.foods).find((f) => inMeal.has(f.name))!;
    pinned.store.foods[food.id] = { ...food, status: "avoid" };
    await actClick(primary());
    expect(saveEaten).toHaveBeenCalledTimes(1);
    expect(screen.getByText("This meal changed. Look at it again before you log it.")).toBeTruthy();
  });
});
