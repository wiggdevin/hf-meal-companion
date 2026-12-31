// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ComingMeals from "@/components/week/ComingMeals";
import { account, DATE, eatenAt, saved } from "@/lib/rebalance/__fixtures__/days";
import { eats, F } from "@/tests/helpers/meal-foods";
import { shiftCalendarDate } from "@/lib/dates/range";
import { resolveDay } from "@/lib/resolve";
import { plannedRuleMark, RULES_UNCHECKED, ruleMarkReason } from "@/lib/rule-mark";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import type { Store } from "@/lib/types";

const mocks = vi.hoisted(() => ({
  access: { enabled: false, loading: false, unavailable: false, retry: () => {} },
  accepted: { accepted: null as unknown, acceptedError: null as string | null, clearAccepted: () => {} },
  load: vi.fn(),
}));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => mocks.access }));
vi.mock("@/components/today/useAcceptedRecipes", () => ({
  useAcceptedRecipes: (date: string, enabled: boolean) => { mocks.load(date, enabled); return mocks.accepted; },
}));

// DATE is a Tuesday.
const MONDAY = shiftCalendarDate(DATE, -1), SUNDAY = shiftCalendarDate(DATE, 5), THURSDAY = shiftCalendarDate(DATE, 2);
const week = (start: string) => Array.from({ length: 7 }, (_, i) => shiftCalendarDate(start, i));
const planned = () => {
  const store = account();
  store.foods = eats(...Object.values(F));
  return { store, ids: new Set(Object.keys(store.foods)) };
};
const namesOn = (store: Store, date: string, ids: ReadonlySet<string>) => resolveDay(store, date, 0, ids).slots
  .filter((s) => s.meal && !s.eaten).map((s) => s.meal!.name);
const view = (store: Store | null, ids?: ReadonlySet<string>, start = MONDAY, state: "loading" | "ready" | "failed" = "ready") =>
  render(<ComingMeals store={store} weekDates={week(start)} today={DATE} eligible={{ state, ids }} />);
const rows = () => screen.queryAllByRole("link");
const known = (value: number) => ({ value, status: "known", sourceRevisionId: 1 });
const recipe = (localDate: string) => ({
  id: "s", localDate, slotId: "meal-2", recipeId: "bowl", recipeRevisionId: "bowl-v1", recipeName: "Test grain bowl",
  servingFraction: 1, ingredientSnapshot: [], nutritionSnapshot: { kcal: known(500), protein: known(40), carbs: known(45), fat: known(15) },
  exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1,
  ruleMark: { verdict: "blocked", reason: "sauce has peanut, which your rules exclude." },
});

beforeEach(() => {
  mocks.access = { ...mocks.access, enabled: false, loading: false };
  mocks.accepted = { ...mocks.accepted, accepted: null, acceptedError: null };
  mocks.load.mockClear();
});
afterEach(cleanup);

describe("ComingMeals", () => {
  it("lists today to Sunday, labelled, linked, with the names Today resolves in slot order", () => {
    const { store, ids } = planned();
    view(store, ids);
    expect(screen.getByRole("heading", { name: "What's coming" })).toBeTruthy();
    expect(rows().map((r) => r.getAttribute("href"))).toEqual(week(MONDAY).slice(1).map((d) => `/?d=${d}`));
    expect(rows().map((r) => r.querySelector("span")!.textContent))
      .toEqual(["Today", "Tomorrow", "Thursday", "Friday", "Saturday", "Sunday"]);
    const names = namesOn(store, DATE, ids);
    expect(names.length).toBeGreaterThan(1);
    const text = rows()[0].textContent!, at = names.map((n) => text.indexOf(n));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    for (const row of rows()) expect(row.classList.contains("tap")).toBe(true);
  });

  it("lists all seven days of a future week", () => {
    const { store, ids } = planned();
    view(store, ids, shiftCalendarDate(MONDAY, 7));
    expect(rows()).toHaveLength(7);
    expect(rows()[0].querySelector("span")!.textContent).toBe("Monday");
  });

  it("renders nothing for a past week, an empty plan, or eligibility loading or failed", () => {
    const { store, ids } = planned();
    for (const element of [
      () => view(store, ids, shiftCalendarDate(MONDAY, -7)),
      () => view(account(null), new Set<string>()),
      () => view(store, undefined, MONDAY, "loading"),
      () => view(store, undefined, MONDAY, "failed"),
      () => view(null, ids),
    ]) {
      expect(element().container.innerHTML).toBe("");
      cleanup();
    }
  });

  it("leaves out eaten and cleared slots", () => {
    const { store, ids } = planned();
    const [first, second, third] = resolveDay(store, DATE, 0, ids).slots;
    store.days[DATE] = { date: DATE, eaten: eatenAt("meal-1"),
      itemOverrides: { "meal-2": { ...saved(0, "Gone"), cleared: true } } };
    view(store, ids);
    const text = rows()[0].textContent;
    expect(text).not.toContain(`${first.label}: `);
    expect(text).not.toContain(`${second.label}: `);
    expect(text).toContain(`${third.label}: `);
  });

  it("names an accepted recipe in place of the generated meal, with its rule mark", () => {
    const { store, ids } = planned();
    const generated = resolveDay(store, THURSDAY, 0, ids).slots.find((s) => s.slot === "meal-2")!.meal!.name;
    mocks.access = { ...mocks.access, enabled: true };
    const selections = [recipe(THURSDAY)];
    mocks.accepted = { ...mocks.accepted, accepted: { date: THURSDAY, rows: selections } };
    view(store, ids);
    expect(mocks.load).toHaveBeenCalledWith(THURSDAY, true);
    const row = rows()[2];
    expect(row.textContent).toContain("Test grain bowl");
    // The freed meal may come back later that day, so only its own place is checked.
    expect(row.textContent).not.toContain(`Meal 2: ${generated}`);
    const slot = resolveStripDay(store, THURSDAY, { eligibleFoodIds: ids, accepted: { date: THURSDAY, rows: selections as never },
      recipeAccessEnabled: true, ruleReviewReady: true }).slots.find((s) => s.slot === "meal-2")!;
    expect(row.textContent).toContain(ruleMarkReason(plannedRuleMark(slot)!));
  });

  it("holds a saved meal as unchecked, as Today does, while the rules are not confirmed", () => {
    const { store, ids } = planned();
    store.settings.ruleReviewReady = false;
    store.days[DATE] = { date: DATE, eaten: {}, itemOverrides: { "meal-2": saved(0, "Saved lunch") } };
    view(store, ids);
    expect(rows()[0].textContent).toContain("Saved lunch");
    expect(rows()[0].textContent).toContain(ruleMarkReason(RULES_UNCHECKED));
  });

  it("waits for accepted recipes, and says when they could not load", () => {
    const { store, ids } = planned();
    mocks.access = { ...mocks.access, enabled: true };
    expect(view(store, ids).container.innerHTML).toBe("");
    cleanup();
    mocks.accepted = { ...mocks.accepted, accepted: { date: DATE, rows: [] } };
    expect(view(store, ids).container.innerHTML).toBe("");
    cleanup();
    mocks.accepted = { ...mocks.accepted, accepted: null, acceptedError: "Accepted recipes couldn't load. Try again." };
    view(store, ids);
    expect(screen.getByRole("status").textContent).toContain("couldn't load");
    expect(rows()).toHaveLength(0);
    for (const state of ["loading", "failed"] as const) {
      cleanup();
      expect(view(store, undefined, MONDAY, state).container.innerHTML).toBe("");
    }
  });

  it("resolves again when the loader re-issues the same rows array", () => {
    const { store, ids } = planned();
    mocks.access = { ...mocks.access, enabled: true };
    const selections = [recipe(THURSDAY)];
    mocks.accepted = { ...mocks.accepted, accepted: { date: THURSDAY, rows: selections } };
    // Held constant, so only the loader's new answer can move the card.
    const fixed = week(MONDAY);
    const element = () => <ComingMeals store={store} weekDates={fixed} today={DATE} eligible={{ state: "ready", ids }} />;
    const { rerender } = render(element());
    expect(rows()[2].textContent).toContain("Test grain bowl");
    selections[0] = { ...selections[0], recipeName: "Renamed bowl" };
    mocks.accepted = { ...mocks.accepted, accepted: { date: THURSDAY, rows: selections } };
    rerender(element());
    expect(rows()[2].textContent).toContain("Renamed bowl");
  });

  it("does not ask for recipes on a past week, and stops at Sunday", () => {
    const { store, ids } = planned();
    mocks.access = { ...mocks.access, enabled: true };
    mocks.accepted = { ...mocks.accepted, acceptedError: "no" };
    expect(view(store, ids, shiftCalendarDate(MONDAY, -7)).container.innerHTML).toBe("");
    expect(mocks.load).toHaveBeenCalledWith(expect.any(String), false);
    cleanup();
    mocks.access = { ...mocks.access, enabled: false };
    render(<ComingMeals store={store} weekDates={week(MONDAY)} today={SUNDAY} eligible={{ state: "ready", ids }} />);
    expect(rows().map((r) => r.getAttribute("href"))).toEqual([`/?d=${SUNDAY}`]);
  });
});
