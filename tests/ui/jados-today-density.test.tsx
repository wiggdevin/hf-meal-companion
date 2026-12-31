// @vitest-environment jsdom
/** Today's density (JB-004, JB-005, JA-006): one primary action, Dash, <= 2 secondary actions above
 *  the score card (Profile & "Back to today" are navigation), and moved actions reachable in More. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_MS } from "@/components/today/overview/NextMealRow";
import { RECIPE_RECHECK } from "@/lib/foods/rule-marks";
import type { ResolvedDay, ResolvedSlot } from "@/lib/types";
import {
  BASE_DAY, assertMinTarget, btn, controlsIn, expectFocus, makeSlot, nameOf, setupAccount,
  stubDialog, tap, teardownUi, todayElement, todaySpies, withAppStyles, type TodayProps,
} from "./_harness";

vi.mock("next/navigation", async () => (await import("./_mocks")).mockNavigation());
vi.mock("next/link", async () => ({ default: (await import("./_mocks")).MockLink }));
const openSlotCard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/today/open-slot-card", () => ({ openSlotCard }));
const DAY: ResolvedDay = {
  ...BASE_DAY, dayType: "rest", slots: [
    makeSlot("meal-1", "08:00", "Oats", { eaten: true, eatenAt: "2026-12-12T08:05:00.000Z" }),
    makeSlot("meal-2", "18:30", "Salmon rice bowl"), makeSlot("meal-3", "21:00", "Yogurt"),
  ],
};
const withNext = (next: ResolvedSlot): ResolvedDay => ({ ...DAY, slots: DAY.slots.map((s) => s.slot === next.slot ? next : s) });
const NOTHING_PLANNED: ResolvedDay = { ...DAY, slots: DAY.slots.map((s) => ({ ...s, meal: null, eaten: false })) };
const DAY_CONTROLS = <details id="day-controls"><summary>Calendar, water and day settings</summary></details>;
function mount(over: Partial<TodayProps> = {}) {
  const on = todaySpies(); const base = { day: DAY, ...over };
  const view = render(todayElement(on, base, DAY_CONTROLS));
  return { ...view, on, update: (next: Partial<TodayProps>) => view.rerender(todayElement(on, { ...base, ...next }, DAY_CONTROLS)) };
}
function fold(container: HTMLElement) {
  const score = container.querySelector(".score")!;
  const above = controlsIn(container.querySelector<HTMLElement>(".todayScroll")!)
    .filter((c) => c.compareDocumentPosition(score) & Node.DOCUMENT_POSITION_FOLLOWING);
  const navigation = above.filter((c) => ["Profile", "Back to today"].includes(nameOf(c)));
  const primary = above.filter((c) => c.closest(".todayPrimary"));
  const dash = above.filter((c) => nameOf(c).startsWith("Ask Dash"));
  const known = new Set([...navigation, ...primary, ...dash]);
  return {
    primary: primary.map(nameOf), dash: dash.length, navigation: navigation.map(nameOf),
    secondary: above.filter((c) => !known.has(c)).map(nameOf),
  };
}
const sheet = () => screen.getByRole("dialog");
const inSheet = (role: "button" | "link", name: string | RegExp) => within(sheet()).getByRole(role, { name });
const clickMoreItem = (name: string) => { tap("More"); fireEvent.click(inSheet("button", name)); };
beforeEach(() => { setupAccount(); stubDialog("sync"); Element.prototype.scrollIntoView = vi.fn(); openSlotCard.mockClear(); });
afterEach(teardownUi);

describe("JB-004: one primary action, Dash and at most two secondary actions", () => {
  const exp = (primary: string[], secondary: string[], navigation = ["Profile"]) => ({ primary, dash: 1, navigation, secondary });
  it.each<[string, Partial<TodayProps>, ReturnType<typeof fold>]>([
    ["a meal is planned", {}, exp(["Log Salmon rice bowl"], ["Log what you ate", "More"])],
    ["nothing is planned", { day: NOTHING_PLANNED }, exp(["Log what you ate"], ["Scan", "More"])],
    ["nothing is planned and scanning is off", { day: NOTHING_PLANNED, onScan: undefined }, exp(["Log what you ate"], ["More"])],
    ["targets are missing", { needsTargets: true, day: { ...DAY, targets: null } },
      exp(["Set up your targets"], ["Log what you ate", "More"])],
    ["another date is open", { title: "Friday", eyebrow: "Yesterday · 11 Dec", minutes: null, onToday: vi.fn() },
      exp(["Log Salmon rice bowl"], ["Log what you ate", "More"], ["Back to today", "Profile"])],
  ])("when %s", (_state, props, expected) => {
    const actual = fold(mount(props).container);
    expect(actual).toEqual({ ...expected, navigation: expect.arrayContaining(expected.navigation) });
    expect(actual.navigation).toHaveLength(expected.navigation.length);
  });
  it("below the fold the score and the nutrition card only show: the range is the one control", () => {
    const { container } = mount();
    expect(controlsIn(container.querySelector<HTMLElement>(".score")!)).toEqual([]);
    expect(controlsIn(container.querySelector<HTMLElement>(".nutrition")!).map(nameOf)).toEqual(["Day", "Week", "Month"]);
  });
  it("logs the next planned meal in one tap, and ignores a tap meant for the meal that just left", () => {
    const { on, update } = mount(); const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
    tap("Log Salmon rice bowl"); expect(on.onLogMeal.mock.calls).toEqual([["meal-2"]]);
    update({ day: withNext(makeSlot("meal-2", "18:30", "Salmon rice bowl", { eaten: true })) });
    const next = btn("Log Yogurt"); clock.mockReturnValue(10_000 + SETTLE_MS - 1); fireEvent.click(next);
    expect(on.onLogMeal).toHaveBeenCalledTimes(1); clock.mockReturnValue(10_000 + SETTLE_MS); fireEvent.click(next);
    expect(on.onLogMeal.mock.calls).toEqual([["meal-2"], ["meal-3"]]);
  });
  it("ignores a tap meant for the meal that was just replaced in the same slot", () => {
    const { on, update } = mount(); const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
    update({ day: withNext(makeSlot("meal-2", "18:30", "Peanut noodles")) });
    const replaced = btn("Log Peanut noodles"); clock.mockReturnValue(10_000 + SETTLE_MS - 1); fireEvent.click(replaced);
    expect(on.onLogMeal).not.toHaveBeenCalled(); clock.mockReturnValue(10_000 + SETTLE_MS); fireEvent.click(replaced);
    expect(on.onLogMeal.mock.calls).toEqual([["meal-2"]]);
  });
  it("writes the next meal's time as the meal card does, everywhere it is shown", async () => {
    const { container } = mount({ minutes: 720, day: withNext(makeSlot("meal-2", "13:30", "Salmon rice bowl")) });
    expect(container.querySelector(".nextMeal")!.textContent).toContain("Next · 1:30 PM");
    clickMoreItem("Meal details"); expect(sheet().textContent).toContain("1:30 PM");
    fireEvent.click(inSheet("button", "Close")); clickMoreItem("Live widgets");
    await waitFor(() => expect(sheet().textContent).toContain("Next meal1:30 PM"));
    expect(document.body.textContent).not.toContain("13:30");
  });
  it("wears the page's busy state while the mark is being saved", () => {
    mount({ logMealControl: (id) => ({ disabled: id === "meal-2", "aria-busy": true }) });
    const primary = screen.getByRole<HTMLButtonElement>("button", { name: "Log Salmon rice bowl" });
    expect([primary.disabled, primary.getAttribute("aria-busy")]).toEqual([true, "true"]);
  });
  it("says in words when every planned meal is logged", () => {
    mount({ day: { ...DAY, slots: DAY.slots.map((s) => ({ ...s, eaten: true })) } });
    expect(screen.getByText("Every planned meal is logged")).toBeTruthy(); expect(btn("Log what you ate")).toBeTruthy();
  });
  it.each([
    ["today", BASE_DAY.date, "No other meal is planned"],
    ["a day that is over", "2026-12-31", "No other meal was planned"],
  ])("does not say every meal is logged when one of three is and the others are not planned: %s", (_when, today, words) => {
    mount({ today, day: { ...DAY, slots: DAY.slots.map((s) => (s.eaten ? s : { ...s, meal: null })) } });
    expect(screen.getByText(words)).toBeTruthy(); expect(screen.queryByText("Every planned meal is logged")).toBeNull();
  });
});

describe("a planned meal the food rules mark", () => {
  it.each<[string, Partial<ResolvedSlot>, string]>([
    ["blocked", { ruleMark: { verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." } },
      "Off your rulesPeanut butter has peanut, which your rules exclude."],
    ["unknown", { ruleMark: { verdict: "unknown", reason: "Granola has not been verified against your current food rules." } },
      "CheckGranola has not been verified against your current food rules."],
    ["still being checked", { ruleMark: { verdict: "unknown", reason: RECIPE_RECHECK } }, `Check${RECIPE_RECHECK}`],
    ["marked on one ingredient only", { componentRuleMarks: [null, { verdict: "blocked", reason: "whey is off." }] },
      "Off your rulesWhey is off."],
  ])("%s: says so beside the action, which reads Review", (_state, over, words) => {
    const { container } = mount({ day: withNext(makeSlot("meal-2", "18:30", "Salmon rice bowl", over)) });
    expect(screen.queryByRole("button", { name: /^Log Salmon/ })).toBeNull();
    const review = btn("Review Salmon rice bowl");
    const mark = container.querySelector<HTMLElement>(".todayPrimary [data-rule-mark]")!;
    expect(mark.textContent).toBe(words);
    expect(document.getElementById(review.getAttribute("aria-describedby")!)!.contains(mark)).toBe(true);
  });
  it("an unmarked meal shows no mark and keeps its one-tap Log", () => {
    const { container } = mount();
    expect(container.querySelector(".todayPrimary [data-rule-mark]")).toBeNull();
    expect(btn("Log Salmon rice bowl").hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("JA-006: setup when targets are missing", () => {
  it("offers setup, keeps logging open and shows no target number", () => {
    const { container } = mount({ needsTargets: true, day: { ...NOTHING_PLANNED, targets: null } });
    expect(screen.getByRole("link", { name: "Set up your targets" }).getAttribute("href")).toBe("/settings#goals");
    expect(btn("Log what you ate")).toBeTruthy();
    expect(container.querySelector(".balance")!.textContent).toBe("Calories logged1,440");
    expect(container.querySelector(".todayPrimary")!.textContent).not.toMatch(/\d/);
  });
});

describe("what moved off the surface stays in reach", () => {
  it("More lists every moved action, each a named 44 px target", () => {
    withAppStyles(() => {
      mount(); tap("More"); const rows = controlsIn(sheet());
      expect(rows.map(nameOf).sort()).toEqual(["Calendar and day settings", "Close", "Cook", "Daily score", "Live widgets",
        "Log water", "Meal details", "Meals logged", "Scan", "Share", "Week"]);
      for (const row of rows) assertMinTarget(row);
    });
  });
  it.each([["Cook", "/foods#recipes"], ["Week", "/week"]])("%s is a link to %s", (name, href) => {
    mount(); tap("More"); expect(inSheet("link", name).getAttribute("href")).toBe(href);
  });
  it.each([["Scan", "onScan"], ["Log water", "onWater"]] as const)("%s closes the sheet, then acts on the page", (name, handler) => {
    const { on } = mount(); clickMoreItem(name);
    expect(on[handler]).toHaveBeenCalledTimes(1); expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("Calendar and day settings opens the day controls and moves the keyboard there", () => {
    const { container } = mount(); clickMoreItem("Calendar and day settings");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelector<HTMLDetailsElement>("#day-controls")!.open).toBe(true);
    expectFocus(container.querySelector("#day-controls summary"));
  });
  it("Daily score leads to the address that opens the body data", () => {
    mount(); clickMoreItem("Daily score"); expect(inSheet("link", "Activity and sleep").getAttribute("href")).toBe("/body");
  });
  it.each(["Meal details", "Meals logged", "Daily score", "Live widgets", "Share"])(
    "%s opens in the same sheet and keeps the keyboard in it", async (name) => {
      mount(); tap("More"); const row = inSheet("button", name); row.focus();
      await act(async () => { fireEvent.click(row); });
      expect(screen.getByRole("dialog", { name })).toBeTruthy(); expectFocus(inSheet("button", "Close"));
    });
  it.each<[string, string | RegExp, string, boolean]>([
    ["Meal details", "Open meal", "meal-2", false], ["Meals logged", /Oats/, "meal-1", true],
  ])("%s opens the meal's own card with the sheet out of the way", (item, target, slotId, hiddenFirst) => {
    mount(); if (hiddenFirst) expect(screen.queryByText("Oats")).toBeNull();
    clickMoreItem(item); fireEvent.click(inSheet("button", target));
    expect(openSlotCard).toHaveBeenCalledWith(slotId); expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("Live widgets still leads to the water control", async () => {
    const { on } = mount(); clickMoreItem("Live widgets");
    await waitFor(() => expect(within(sheet()).getAllByRole("button").length).toBeGreaterThan(1));
    fireEvent.click(within(sheet()).getAllByRole("button").find((b) => /water/i.test(nameOf(b)))!);
    expect(on.onWater).toHaveBeenCalledTimes(1);
  });
  it("Back to today returns from another date", () => {
    const onToday = vi.fn();
    mount({ title: "Friday", eyebrow: "Yesterday · 11 Dec", minutes: null, onToday });
    tap("Back to today"); expect(onToday).toHaveBeenCalledTimes(1);
  });
});
