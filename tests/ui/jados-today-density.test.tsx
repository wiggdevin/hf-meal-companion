// @vitest-environment jsdom
/**
 * Today's density (JB-004, JB-005, JA-006): one primary action, Dash and at most two secondary
 * actions before the day's numbers, and everything that moved off the surface still in reach.
 *
 * How the fold is counted. The fold is everything above the score card. The Profile link and, on
 * another date, "Back to today" are navigation and are asserted by name, not counted. jsdom has no
 * layout: these tests prove order, count and reach, not where a box lands on a phone.
 */
import type { ComponentProps, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import Today from "@/components/jados/Today";
import LogNowButton from "@/components/today/LogNowButton";
import { SETTLE_MS } from "@/components/today/overview/NextMealRow";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { RECIPE_RECHECK } from "@/lib/foods/rule-marks";
import type { ResolvedDay, ResolvedSlot, SlotId, Store } from "@/lib/types";
import { installAppStyles, px } from "@/tests/helpers/app-styles";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string } & Record<string, unknown>) => {
    const { prefetch: _p, onNavigate: _n, ...dom } = rest;
    return <a href={href} {...dom}>{children}</a>;
  },
}));

const openSlotCard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/today/open-slot-card", () => ({ openSlotCard }));

function slot(id: SlotId, time: string, name: string, over: Partial<ResolvedSlot> = {}): ResolvedSlot {
  const macros = { kcal: 620, protein: 42, carbs: 70, fat: 18 };
  return { slot: id, time, label: id, components: [], macros, eaten: false,
    meal: { id: `meal-${name}`, name, slot: id, components: [], macros, prepMinutes: 20, tags: [] }, ...over };
}

const DAY: ResolvedDay = {
  date: "2026-12-12", dayType: "rest", isFloorDay: false,
  targets: { kcal: 2200, protein: 160, carbs: 240, fat: 65 },
  consumed: { kcal: 1440, protein: 98, carbs: 172, fat: 40 },
  slots: [
    slot("meal-1", "08:00", "Oats", { eaten: true, eatenAt: "2026-12-12T08:05:00.000Z" }),
    slot("meal-2", "18:30", "Salmon rice bowl"),
    slot("meal-3", "21:00", "Yogurt"),
  ],
  extras: [], waterCups: 5,
};
/** The day with another meal in the next slot. */
const withNext = (next: ResolvedSlot): ResolvedDay =>
  ({ ...DAY, slots: DAY.slots.map((item) => item.slot === next.slot ? next : item) });
const NOTHING_PLANNED: ResolvedDay = { ...DAY, slots: DAY.slots.map((item) => ({ ...item, meal: null, eaten: false })) };
const HEALTH = { localDate: DAY.date, row: null, days: [], estimate: null, loading: false, offline: false,
  fetchedAt: null, stale: false };

type Props = ComponentProps<typeof Today>;
const spies = () => ({ onLogMeal: vi.fn(), onOpenLog: vi.fn(), onScan: vi.fn(), onWater: vi.fn(),
  onEntry: vi.fn(), onDate: vi.fn() });

function surface(on: ReturnType<typeof spies>, over: Partial<Props> = {}) {
  const { onOpenLog, ...handlers } = on;
  return <CapabilitiesProvider value={{ coach: true, scan: true, captureMethods: ["photo"] }}>
    <Today day={DAY} store={{ days: {}, foods: [], settings: {} } as unknown as Store}
      live={{ accepted: null, recipeAccessEnabled: false, ruleReviewReady: true }} today={DAY.date} minutes={1080}
      health={HEALTH} bodyEnabled={false} water={{ cups: 5, goal: 8, unit: "cups", goalMode: "auto" }}
      title="Today" eyebrow="Sat 12 Dec"
      logButton={(wide) => <LogNowButton onOpen={onOpenLog} wide={wide} />} {...handlers} {...over} />
    <details id="day-controls"><summary>Calendar, water and day settings</summary></details>
  </CapabilitiesProvider>;
}

function mount(over: Partial<Props> = {}) {
  const on = spies();
  const view = render(surface(on, over));
  return { ...view, on, update: (next: Partial<Props>) => view.rerender(surface(on, { ...over, ...next })) };
}

const controlsIn = (root: HTMLElement) =>
  [...within(root).queryAllByRole("button"), ...within(root).queryAllByRole("link")];
const nameOf = (control: HTMLElement) => control.getAttribute("aria-label") ?? control.textContent!.trim();

/** The controls above the score card, sorted into the roles the plan allows. */
function fold(container: HTMLElement) {
  const score = container.querySelector(".score")!;
  const above = controlsIn(container.querySelector<HTMLElement>(".todayScroll")!)
    .filter((control) => control.compareDocumentPosition(score) & Node.DOCUMENT_POSITION_FOLLOWING);
  const navigation = above.filter((control) => ["Profile", "Back to today"].includes(nameOf(control)));
  const primary = above.filter((control) => control.closest(".todayPrimary"));
  const dash = above.filter((control) => nameOf(control).startsWith("Ask Dash"));
  const known = new Set([...navigation, ...primary, ...dash]);
  return { primary: primary.map(nameOf), dash: dash.length, navigation: navigation.map(nameOf),
    secondary: above.filter((control) => !known.has(control)).map(nameOf) };
}

const sheet = () => screen.getByRole("dialog");
const openMore = () => fireEvent.click(screen.getByRole("button", { name: "More" }));

beforeEach(() => {
  unbindAccount();
  markAccountReady(bindAccount("11111111-aaaa-4000-8111-123456789012"));
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
  Element.prototype.scrollIntoView = vi.fn();
  openSlotCard.mockClear();
});

afterEach(() => {
  cleanup();
  unbindAccount();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("JB-004: one primary action, Dash and at most two secondary actions", () => {
  it.each<[string, Partial<Props>, ReturnType<typeof fold>]>([
    ["a meal is planned", {},
      { primary: ["Log Salmon rice bowl"], dash: 1, navigation: ["Profile"], secondary: ["Log what you ate", "More"] }],
    ["nothing is planned", { day: NOTHING_PLANNED },
      { primary: ["Log what you ate"], dash: 1, navigation: ["Profile"], secondary: ["Scan", "More"] }],
    ["nothing is planned and scanning is off", { day: NOTHING_PLANNED, onScan: undefined },
      { primary: ["Log what you ate"], dash: 1, navigation: ["Profile"], secondary: ["More"] }],
    ["targets are missing", { needsTargets: true, day: { ...DAY, targets: null } },
      { primary: ["Set up your targets"], dash: 1, navigation: ["Profile"], secondary: ["Log what you ate", "More"] }],
    ["another date is open", { title: "Friday", eyebrow: "Yesterday · 11 Dec", minutes: null, onToday: vi.fn() },
      { primary: ["Log Salmon rice bowl"], dash: 1, navigation: ["Back to today", "Profile"],
        secondary: ["Log what you ate", "More"] }],
  ])("when %s", (_state, props, expected) => {
    const { container } = mount(props);
    expect(fold(container)).toEqual({ ...expected, navigation: expect.arrayContaining(expected.navigation) });
    expect(fold(container).navigation).toHaveLength(expected.navigation.length);
  });

  it("below the fold the score and the nutrition card only show: the range is the one control", () => {
    const { container } = mount();
    expect(controlsIn(container.querySelector<HTMLElement>(".score")!)).toEqual([]);
    expect(controlsIn(container.querySelector<HTMLElement>(".nutrition")!).map(nameOf)).toEqual(["Day", "Week", "Month"]);
  });

  it("logs the next planned meal in one tap, and ignores a tap meant for the meal that just left", () => {
    const { on, update } = mount();
    const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
    fireEvent.click(screen.getByRole("button", { name: "Log Salmon rice bowl" }));
    expect(on.onLogMeal.mock.calls).toEqual([["meal-2"]]);

    update({ day: { ...DAY, slots: DAY.slots.map((item) => item.slot === "meal-2" ? { ...item, eaten: true } : item) } });
    const following = screen.getByRole("button", { name: "Log Yogurt" });
    clock.mockReturnValue(10_000 + SETTLE_MS - 1);
    fireEvent.click(following);
    expect(on.onLogMeal).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(10_000 + SETTLE_MS);
    fireEvent.click(following);
    expect(on.onLogMeal.mock.calls).toEqual([["meal-2"], ["meal-3"]]);
  });

  it("ignores a tap meant for the meal that was just replaced in the same slot", () => {
    const { on, update } = mount();
    const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
    update({ day: withNext(slot("meal-2", "18:30", "Peanut noodles")) });
    const replaced = screen.getByRole("button", { name: "Log Peanut noodles" });
    clock.mockReturnValue(10_000 + SETTLE_MS - 1);
    fireEvent.click(replaced);
    expect(on.onLogMeal).not.toHaveBeenCalled();
    clock.mockReturnValue(10_000 + SETTLE_MS);
    fireEvent.click(replaced);
    expect(on.onLogMeal.mock.calls).toEqual([["meal-2"]]);
  });

  it("writes the next meal's time as the meal card does, everywhere it is shown", async () => {
    const { container } = mount({ minutes: 720, day: withNext(slot("meal-2", "13:30", "Salmon rice bowl")) });
    expect(container.querySelector(".nextMeal")!.textContent).toContain("Next · 1:30 PM");
    openMore();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Meal details" }));
    expect(sheet().textContent).toContain("1:30 PM");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    openMore();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Live widgets" }));
    await waitFor(() => expect(sheet().textContent).toContain("Next meal1:30 PM"));
    expect(document.body.textContent).not.toContain("13:30");
  });

  it("wears the page's busy state while the mark is being saved", () => {
    mount({ logMealControl: (id) => ({ disabled: id === "meal-2", "aria-busy": true }) });
    const primary = screen.getByRole<HTMLButtonElement>("button", { name: "Log Salmon rice bowl" });
    expect(primary.disabled).toBe(true);
    expect(primary.getAttribute("aria-busy")).toBe("true");
  });

  it("says in words when every planned meal is logged", () => {
    mount({ day: { ...DAY, slots: DAY.slots.map((item) => ({ ...item, eaten: true })) } });
    expect(screen.getByText("Every planned meal is logged")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Log what you ate" })).toBeTruthy();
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
    const { container } = mount({ day: withNext(slot("meal-2", "18:30", "Salmon rice bowl", over)) });
    expect(screen.queryByRole("button", { name: /^Log Salmon/ })).toBeNull();
    const review = screen.getByRole("button", { name: "Review Salmon rice bowl" });
    const mark = container.querySelector<HTMLElement>(".todayPrimary [data-rule-mark]")!;
    expect(mark.textContent).toBe(words);
    expect(document.getElementById(review.getAttribute("aria-describedby")!)!.contains(mark)).toBe(true);
  });

  it("an unmarked meal shows no mark and keeps its one-tap Log", () => {
    const { container } = mount();
    expect(container.querySelector(".todayPrimary [data-rule-mark]")).toBeNull();
    expect(screen.getByRole("button", { name: "Log Salmon rice bowl" }).hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("JA-006: setup when targets are missing", () => {
  it("offers setup, keeps logging open and shows no target number", () => {
    const { container } = mount({ needsTargets: true, day: { ...NOTHING_PLANNED, targets: null } });
    expect(screen.getByRole("link", { name: "Set up your targets" }).getAttribute("href")).toBe("/settings#goals");
    expect(screen.getByRole("button", { name: "Log what you ate" })).toBeTruthy();
    expect(container.querySelector(".balance")!.textContent).toBe("Calories logged1,440");
    expect(container.querySelector(".todayPrimary")!.textContent).not.toMatch(/\d/);
  });
});

describe("what moved off the surface stays in reach", () => {
  it("More lists every moved action, each a named 44 px target", () => {
    const removeStyles = installAppStyles();
    mount();
    openMore();
    const rows = controlsIn(sheet());
    expect(rows.map(nameOf).sort()).toEqual(["Calendar and day settings", "Close", "Cook", "Daily score", "Live widgets",
      "Log water", "Meal details", "Meals logged", "Scan", "Share", "Week"]);
    for (const row of rows) expect(px(getComputedStyle(row).minHeight), nameOf(row)).toBeGreaterThanOrEqual(44);
    removeStyles();
  });

  it.each([["Cook", "/foods#recipes"], ["Week", "/week"]])("%s is a link to %s", (name, href) => {
    mount();
    openMore();
    expect(within(sheet()).getByRole("link", { name }).getAttribute("href")).toBe(href);
  });

  it.each([["Scan", "onScan"], ["Log water", "onWater"]] as const)("%s closes the sheet, then acts on the page", (name, handler) => {
    const { on } = mount();
    openMore();
    fireEvent.click(within(sheet()).getByRole("button", { name }));
    expect(on[handler]).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Calendar and day settings opens the day controls and moves the keyboard there", () => {
    const { container } = mount();
    openMore();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Calendar and day settings" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelector<HTMLDetailsElement>("#day-controls")!.open).toBe(true);
    expect(document.activeElement).toBe(container.querySelector("#day-controls summary"));
  });

  it.each(["Meal details", "Meals logged", "Daily score", "Live widgets", "Share"])(
    "%s opens in the same sheet and keeps the keyboard in it", async (name) => {
      mount();
      openMore();
      const row = within(sheet()).getByRole("button", { name });
      row.focus();
      await act(async () => { fireEvent.click(row); });
      expect(screen.getByRole("dialog", { name })).toBeTruthy();
      expect(document.activeElement).toBe(within(sheet()).getByRole("button", { name: "Close" }));
    });

  it("Meal details opens the meal's own card", () => {
    mount();
    openMore();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Meal details" }));
    fireEvent.click(within(sheet()).getByRole("button", { name: "Open meal" }));
    expect(openSlotCard).toHaveBeenCalledWith("meal-2");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Meals logged opens the logged meal, with the sheet out of the way", () => {
    mount();
    expect(screen.queryByText("Oats")).toBeNull();
    openMore();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Meals logged" }));
    fireEvent.click(within(sheet()).getByRole("button", { name: /Oats/ }));
    expect(openSlotCard).toHaveBeenCalledWith("meal-1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Live widgets still leads to the water control", async () => {
    const { on } = mount();
    openMore();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Live widgets" }));
    await waitFor(() => expect(within(sheet()).getAllByRole("button").length).toBeGreaterThan(1));
    const water = within(sheet()).getAllByRole("button").find((button) => /water/i.test(nameOf(button)));
    fireEvent.click(water!);
    expect(on.onWater).toHaveBeenCalledTimes(1);
  });

  it("Back to today returns from another date", () => {
    const onToday = vi.fn();
    mount({ title: "Friday", eyebrow: "Yesterday · 11 Dec", minutes: null, onToday });
    fireEvent.click(screen.getByRole("button", { name: "Back to today" }));
    expect(onToday).toHaveBeenCalledTimes(1);
  });
});
