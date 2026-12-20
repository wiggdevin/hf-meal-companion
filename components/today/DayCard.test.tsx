// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import CalendarFace from "./CalendarFace";
import DayCard from "./DayCard";
import type { OverviewData } from "./overview/types";
import type { WeekSummary } from "@/lib/today/board";
import { DAY_CONSUMED, attr, overviewData, qRole, reduced, role,
  stubJsdomScroll } from "@/tests/helpers/coloc/components/today/_test-helpers";

const WEEK: WeekSummary = {
  days: ["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"].map((date, i) => ({
    date, letter: "MTWTFSS"[i], kcal: i < 3 ? 1800 : 0, target: 2000,
    status: i < 3 ? "all done" : "not due yet", isToday: i === 3, isViewed: i === 3,
  })), onPlan: 3, elapsed: 4, averageKcal: 1800,
};
const NEXT = { slot: "meal-2" as const, label: "Meal 2", name: "Eggs & Jasmine rice", time: "10:30", kcal: 940, protein: 42, image: null };
const HEIGHTS = { calendar: 200, overview: 366 } as const;
const data = (over: Partial<OverviewData> = {}) =>
  overviewData({ dayType: "rest", onSetCups: () => {}, next: NEXT, planned: 3, week: WEEK, ...over });
const card = (over: Partial<OverviewData> = {}, isReduced = false) => {
  const node = <DayCard calendar={<div>Week calendar</div>} overview={data(over)} />;
  return isReduced ? reduced(node) : node;
};
const mount = (over: Partial<OverviewData> = {}, isReduced = false) => {
  const onAddCup = vi.fn(); return { ...render(card({ onAddCup, ...over }, isReduced)), onAddCup };
};
const tab = (name: "Calendar" | "Overview") => role("tab", name);
const panel = (name: "Calendar" | "Overview") => document.getElementById(tab(name).getAttribute("aria-controls")!)!;
const tabNames = () => screen.getAllByRole("tab").map((el) => el.textContent);
const header = () => document.querySelector<HTMLElement>('section[aria-label="Day"] header')!;
const toCalendar = () => fireEvent.click(tab("Calendar"));
beforeEach(() => { stubJsdomScroll(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("CalendarFace and DayCard", () => {
  it("CalendarFace renders week strip lines across next/all-eaten/none/over/partial/no-targets", () => {
    const base = overviewData();
    const { container, rerender } = render(<CalendarFace calendar={<div>Week calendar</div>} data={base} active />);
    expect([Boolean(screen.getByText("Week calendar")), container.textContent?.includes("800 kcal left"),
      qRole("region", "Day widget")]).toEqual([true, true, null]);
    for (const [over, text] of [
      [{ next: { ...NEXT, name: "Eggs", time: "12:30", kcal: 500, protein: 30 }, planned: 4 }, "800 kcal left · Next 12:30"],
      [{ next: null, planned: 4 }, "800 kcal left · All 4 meals eaten"], [{ next: null, planned: 0 }, "800 kcal left"],
      [{ consumed: { ...DAY_CONSUMED, kcal: 2180 } }, "180 kcal over"], [{ partial: true }, "at most 800 kcal left"],
    ] as Array<[Partial<OverviewData>, string]>) {
      rerender(<CalendarFace calendar={null} data={{ ...base, ...over }} />); expect(container.textContent).toBe(text);
    }
    rerender(<CalendarFace calendar={<div>Week calendar</div>} data={{ ...base, targets: null }} active />);
    expect([Boolean(screen.getByText("Finish your profile")), attr(role("link", "Set up"), "href"), qRole("region", "Day widget")])
      .toEqual([true, "/settings", null]);
  });

  it("overview: opens on overview with inert calendar, next meal in Day, and no date heading", () => {
    const { container } = mount({ date: "2026-09-30" });
    expect([tabNames(), attr(tab("Overview"), "aria-selected"), attr(tab("Calendar"), "aria-selected"),
      attr(panel("Overview"), "aria-hidden"), attr(panel("Calendar"), "aria-hidden"), panel("Calendar").hasAttribute("inert")])
      .toEqual([["Calendar", "Overview"], "true", "false", null, "true", true]);
    expect([panel("Overview").textContent?.includes("1,200 of 2,000 eaten"), panel("Overview").textContent?.includes("Eggs & Jasmine rice"),
      panel("Overview").closest('section[aria-label="Day"]') === container.querySelector('section[aria-label="Day"]'),
      screen.queryByRole("heading", { name: "Yesterday" }), screen.queryByText("Wednesday 30 September")])
      .toEqual([true, true, true, null, null]);
  });

  it("calendar: shows week strip and day line (including over-target) without widget", () => {
    const { rerender } = mount(); toCalendar();
    expect([attr(tab("Calendar"), "aria-selected"), attr(panel("Calendar"), "aria-hidden"), attr(panel("Overview"), "aria-hidden"),
      panel("Calendar").textContent?.includes("Week calendar"), panel("Calendar").textContent?.includes("800 kcal left · Next 10:30"),
      within(panel("Calendar")).queryByRole("region", { name: "Day widget" })]).toEqual(["true", null, "true", true, true, null]);
    rerender(card({ consumed: { kcal: 2250, protein: 165, carbs: 80, fat: 30 } }));
    expect(panel("Calendar").textContent).toContain("250 kcal over");
  });

  it("without targets: keeps both tabs, shows prompt without invented kcal, and retains chosen face", () => {
    const { container, rerender } = mount({ targets: null });
    expect([tabNames(), attr(tab("Overview"), "aria-selected"), container.textContent?.includes("Finish your profile"),
      screen.queryByRole("region", { name: "Day widget", hidden: true }),
      panel("Overview").textContent?.includes("kcal eaten of")]).toEqual([["Calendar", "Overview"], "true", true, null, false]);
    rerender(card()); toCalendar(); rerender(card({ targets: null, next: null, planned: 0 }));
    expect([tabNames(), attr(tab("Calendar"), "aria-selected"), attr(panel("Calendar"), "aria-hidden")])
      .toEqual([["Calendar", "Overview"], "true", null]);
  });

  it("shares water cup in header across faces and supports roving tabindex and Arrow/Home/End wrapping", () => {
    const v1 = mount({ dayType: "training-10" });
    const rows = header().children;
    expect([rows.length, rows[0].textContent?.includes("Training"), attr(rows[1], "role")]).toEqual([2, true, "tablist"]);
    const cup = () => within(header()).getByRole("button", { name: "Add a cup of water. 4 of 8 cups." });
    fireEvent.click(cup()); toCalendar(); expect(cup().closest("[inert]")).toBeNull(); fireEvent.click(cup());
    expect(v1.onAddCup).toHaveBeenCalledTimes(2);
    v1.rerender(card({ water: undefined, onAddCup: undefined }));
    expect(within(header()).getByRole("button", { name: "Add a cup of water." })).toBeTruthy(); v1.unmount();

    mount();
    expect([Boolean(role("tablist", "Day card views")), tab("Overview").tabIndex, tab("Calendar").tabIndex,
      tab("Calendar").className.includes("segment"), tab("Overview").className.includes("segment")]).toEqual([true, 0, -1, true, true]);
    fireEvent.keyDown(tab("Overview"), { key: "ArrowLeft" });
    expect([attr(tab("Calendar"), "aria-selected"), document.activeElement, tab("Calendar").tabIndex, tab("Overview").tabIndex])
      .toEqual(["true", tab("Calendar"), 0, -1]);
    for (const [from, key, to] of [
      ["Calendar", "ArrowRight", "Overview"], ["Overview", "Home", "Calendar"],
      ["Calendar", "End", "Overview"], ["Overview", "ArrowRight", "Calendar"],
    ] as const) { fireEvent.keyDown(tab(from), { key }); expect(attr(tab(to), "aria-selected")).toBe("true"); }
  });

  it("reduced motion and height: keeps faces mounted, springs height, and snaps when reduced", async () => {
    const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.style.height) return parseFloat(this.style.height);
        const active = this.querySelector(':scope > [role="tabpanel"][data-active]');
        return active ? HEIGHTS[active.getAttribute("data-face") as keyof typeof HEIGHTS] : 0;
      },
    });
    try {
      const v1 = mount({ onMarkEaten: () => {} });
      const before = { calendar: panel("Calendar"), overview: panel("Overview") };
      const eat = within(before.overview).getByRole("button", { name: "Mark Eggs & Jasmine rice eaten" });
      for (const name of ["Calendar", "Overview", "Calendar", "Overview"] as const) fireEvent.click(tab(name));
      expect([panel("Calendar"), panel("Overview")]).toEqual([before.calendar, before.overview]);
      expect(within(panel("Overview")).getByRole("button", { name: "Mark Eggs & Jasmine rice eaten" })).toBe(eat);
      const box = panel("Calendar").parentElement!; toCalendar(); expect(box.style.height).toBe(`${HEIGHTS.overview}px`);
      await waitFor(() => expect(box.style.height).toBe(""), { timeout: 3000 }); v1.unmount();
      mount({}, true); expect(attr(panel("Overview"), "aria-hidden")).toBeNull(); toCalendar();
      const calBox = panel("Calendar").parentElement!;
      expect([attr(panel("Calendar"), "aria-hidden"), attr(panel("Overview"), "aria-hidden"), calBox.style.height])
        .toEqual([null, "true", ""]);
      fireEvent.click(tab("Overview")); expect(calBox.style.height).toBe("");
    } finally { if (own) Object.defineProperty(HTMLElement.prototype, "offsetHeight", own); }
  });
});
