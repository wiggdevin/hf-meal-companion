// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import TodayDayStrip, {
  completionFor, mondayFor, resolveStripDay, shiftCalendarDay, weekCaption, weekFlickOffset,
} from "./TodayDayStrip";
import TodayMonthCalendar from "./TodayMonthCalendar";
import WeekGrid from "./week/WeekGrid";
import { attr, btn, hasAll, lacksAll, pressKey, qbtn, qrole, qs, role } from "@/tests/helpers/coloc/components/_helpers-b";
import { defaultStore } from "@/lib/store";
import { resolveDay } from "@/lib/resolve";
import { starterChoices, starterDefaultIds, starterFood } from "@/lib/foods/starter";
import { todayResolveInputs, type TodayLive } from "@/lib/today/resolve-inputs";
import type { LoggedFood, SlotOverride, Store, StoredDay } from "@/lib/types";

const stripResolves = vi.hoisted(() => ({ dates: [] as string[] }));
vi.mock("@/lib/today/resolve-strip-day", async (orig) => {
  const actual = await orig<typeof import("@/lib/today/resolve-strip-day")>();
  return { ...actual, resolveStripDay: (...a: Parameters<typeof actual.resolveStripDay>) => {
    stripResolves.dates.push(a[1]); return actual.resolveStripDay(...a);
  } };
});

const store = defaultStore(), HEADING = /Monday, September 14, 2026/, MONTH = "Following four weeks";
const monthGroup = () => role("group", MONTH), firstDate = () => attr(qs("button[data-date]", monthGroup()), "data-date");
const touch = (el: Element, type: "touchStart" | "touchEnd", x: number) =>
  fireEvent[type](el, type === "touchStart" ? { touches: [{ clientX: x, clientY: 100 }] }
    : { changedTouches: [{ clientX: x, clientY: 100 }] });
const pickMonth = (name: RegExp) => fireEvent.click(within(monthGroup()).getByRole("button", { name }));
function stubEnv() {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  window.matchMedia = ((media: string) => ({ matches: false, media, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    dispatchEvent: () => false })) as typeof window.matchMedia;
}
function starterAccount(): { store: Store; live: TodayLive } {
  const rules = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
  const foods = Object.fromEntries(starterDefaultIds(starterChoices([], rules)).map((id) => {
    const f = starterFood(id, "eats"); return [f.id, f];
  }));
  const base = defaultStore(); base.foods = foods as Store["foods"];
  base.settings = { ...base.settings, onboardedAt: "2026-09-26T12:00:00Z", trainingWeekdays: [],
    mealsPerDay: 3, ruleReviewReady: true, activeTargetProfile: { revision: 1,
      training: { kcal: 2000, protein: 140, carbs: 180, fat: 72 }, rest: { kcal: 2000, protein: 140, carbs: 180, fat: 72 },
      pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as Store["settings"];
  return { store: base, live: { eligibleFoodIds: new Set(Object.keys(foods)), accepted: null,
    recipeAccessEnabled: false, ruleReviewReady: true } };
}

describe("TodayDayStrip calendar navigation", () => {
  it("moves across DST, leap days, and year boundaries without repeating or skipping", () => {
    const prevTz = process.env.TZ; process.env.TZ = "America/Los_Angeles";
    try {
      expect([shiftCalendarDay("2026-03-07", 1), shiftCalendarDay("2026-03-08", 1), shiftCalendarDay("2026-11-01", 1),
        shiftCalendarDay("2026-11-02", -1), mondayFor("2026-11-01")])
        .toEqual(["2026-03-08", "2026-03-09", "2026-11-02", "2026-11-01", "2026-10-26"]);
    } finally { if (prevTz === undefined) delete process.env.TZ; else process.env.TZ = prevTz; }
    expect([shiftCalendarDay("2028-02-28", 1), shiftCalendarDay("2028-02-29", 1), mondayFor("2027-01-01"),
      shiftCalendarDay("2026-12-28", 7), shiftCalendarDay(shiftCalendarDay("2026-09-15", 7000), -7000),
      weekCaption("2026-12-28"), weekCaption("2026-09-14")])
      .toEqual(["2028-02-29", "2028-03-01", "2026-12-28", "2027-01-04", "2026-09-15", "December 2026 – January 2027", "September 2026"]);
  });

  it("handles materialized day +30, flick thresholds, and complete/partial completionFor rules", () => {
    const start = "2026-09-20", future = shiftCalendarDay(start, 30);
    const plannedId = resolveDay(store, future).slots.find((s) => s.slot === "meal-1")!.meal?.id ?? null;
    const comp = { name: "Sourdough toast", qty: 76, unit: "g" as const, role: "carb" as const,
      macros: { kcal: 202, protein: 7, carbs: 37, fat: 2.4 } };
    const mat = { ...store, days: { ...store.days, [future]: { date: future,
      itemOverrides: { "meal-1": { baseMealId: plannedId, title: "Toast, bacon & eggs", components: [comp] } } } } };
    const sel = resolveDay(mat, future).slots.find((s) => s.slot === "meal-1");
    expect(renderToStaticMarkup(<TodayDayStrip date={future} today={start} store={mat} onSelect={() => {}} />))
      .toContain(`data-date="${future}"`);
    expect([sel?.meal?.name, sel?.components]).toEqual(["Toast, bacon & eggs", [comp]]);
    expect([[-90, 150], [90, 150], [-90, 800], [-20, 20], [-90, 0]].map(([d, ms]) => weekFlickOffset(d, ms)))
      .toEqual([7, -7, 0, 0, 0]);
    const day = resolveDay(store, "2026-09-13");
    const planned = { ...day, slots: day.slots.map((s) => ({ ...s, meal: s.slot === "hot-chocolate" ? null
      : { id: s.slot, name: s.label, slot: s.slot, components: [], macros: s.macros, prepMinutes: 0, tags: [] } })) };
    const done = { ...planned, slots: planned.slots.map((s) => ({ ...s, eaten: s.slot !== "hot-chocolate" })) };
    const partial = { ...planned, slots: planned.slots.map((s, i) => ({ ...s, eaten: i === 0 })) };
    expect([[day, "2026-09-15"], [day, "2026-09-13"], [done, "2026-09-15"], [done, "2026-09-12"], [partial, "2026-09-15"]]
      .map(([d, today]) => completionFor(d as typeof day, today as string, undefined)))
      .toEqual(["unplanned", "unplanned", "all done", "not due yet", "partially done"]);
  });

  it("marks selected day vs today, uses narrow-phone snap targets, and renders only the week initially", () => {
    const html = renderToStaticMarkup(<TodayDayStrip date="2026-09-14" today="2026-09-15" store={store} onSelect={() => {}} />);
    hasAll(html, [
      'data-date="2026-09-14" aria-label="Monday 14 September 2026, unplanned" aria-pressed="true"',
      'data-date="2026-09-15" aria-label="Tuesday 15 September 2026, unplanned" aria-pressed="false" aria-current="date"',
      'aria-label="Monday, September 14, 2026. Expand calendar"', 'data-day-lens=""',
      "basis-[max(44px,100%/7)]", "shrink-0", "snap-x", "overflow-x-auto", "snap-center", 'aria-expanded="false"',
    ]);
    lacksAll(html, ['aria-label="Previous week"', 'aria-label="Next week"', 'aria-label="Jump to date"',
      'aria-label="Month calendar"', ">Today</button>", 'type="date"', "data-day-tick", "data-month-calendar"]);
    expect([html.match(/role="group"/g)?.length, html.match(/data-date=/g)?.length]).toEqual([1, 57]);
    for (const [cls, day] of [["text-graphite", "Mon"], ["text-on-primary", "14"], ["text-charcoal", "16"], ["text-alert", "15"]]) {
      expect(html).toMatch(new RegExp(`class="[^"]*${cls}[^"]*">${day}</span>`));
    }
    expect(html).not.toMatch(/class="[^"]*\bground(-muted)?\b[^"]*">(Mon|14)<\/span>/);
  });
});

describe("a day is done when every meal place is eaten (strip and Week grid)", () => {
  const DATE = "2026-09-14", TODAY = "2026-09-15", AT = `${DATE}T12:00:00.000Z`;
  const comp = { name: "Rice", qty: 100, unit: "g" as const, role: "carb" as const, macros: { kcal: 130, protein: 3, carbs: 28, fat: 0 } };
  const meal: SlotOverride = { baseMealId: null, title: "Rice bowl", components: [comp] };
  const cleared: SlotOverride = { baseMealId: null, components: [], cleared: true };
  const log = (slot?: LoggedFood["slot"]): LoggedFood => ({ id: `log-${slot}`, foodId: "f", name: "Soup", slot, portionLabel: "bowl",
    qty: 1, grams: 300, macros: comp.macros, at: AT });
  const one: Omit<StoredDay, "date"> = { itemOverrides: { "meal-1": meal }, eaten: { "meal-1": AT } };
  const cases: [string, Omit<StoredDay, "date">, string][] = [
    ["one meal eaten, two places empty", one, "partially done"],
    ["all three eaten", { itemOverrides: { "meal-1": meal, "meal-2": meal, "meal-3": meal },
      eaten: { "meal-1": AT, "meal-2": AT, "meal-3": AT } }, "all done"],
    ["the empty places cleared on purpose", { ...one, itemOverrides: { "meal-1": meal, "meal-2": cleared, "meal-3": cleared } }, "all done"],
    ["one place cleared, one still empty", { ...one, itemOverrides: { "meal-1": meal, "meal-2": cleared } }, "partially done"],
    ["one place deleted from the day, one still empty", { ...one,
      itemOverrides: { "meal-1": meal, "meal-2": { ...cleared, removed: true } } }, "partially done"],
    ["the empty places filled by logs of their own", { ...one, extras: [log("meal-2"), log("meal-3")] }, "all done"],
    ["a snack is no meal place", { ...one, extras: [log("snack")] }, "partially done"],
    ["only a note in an old extra place", { ...one, itemOverrides: { "meal-1": meal, "meal-2": cleared, "meal-3": cleared },
      notes: { "hot-chocolate": "with milk", coffee: "black" } }, "all done"],
    ["marked fully logged with places empty", { ...one, dayCompleteAt: AT }, "all done"],
    ["marked fully logged with a planned meal not eaten", { ...one, itemOverrides: { "meal-1": meal, "meal-2": meal }, dayCompleteAt: AT },
      "partially done"],
    ["nothing planned", {}, "unplanned"], ["everything cleared", { itemOverrides: { "meal-1": cleared, "meal-2": cleared, "meal-3": cleared } }, "unplanned"],
    ["only a log", { extras: [log()], dayCompleteAt: AT }, "partially done"],
    ["planned, nothing eaten", { itemOverrides: { "meal-1": meal } }, "missed"],
  ];
  beforeEach(stubEnv); afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it.each(cases)("%s", (_name, stored, status) => {
    const days = { [DATE]: { ...stored, date: DATE } }, day = resolveDay({ ...store, days }, DATE);
    expect(completionFor(day, TODAY, days[DATE])).toBe(status);
    expect(renderToStaticMarkup(<WeekGrid days={[day]} stored={days} today={TODAY} />)).toContain(`14 Sep, ${status}"`);
  });
  it("shows on the strip, and changes when the day is marked fully logged", async () => {
    const withDay = (day: Omit<StoredDay, "date">): Store => ({ ...store, days: { [DATE]: { ...day, date: DATE } } });
    const strip = (s: Store) => <TodayDayStrip date={DATE} today={TODAY} store={s} onSelect={() => {}} />;
    const label = (status: string) => waitFor(() => expect(attr(btn(/^Monday 14 September 2026/), "aria-label")).toContain(status));
    const { rerender } = render(strip(withDay(one))); await label("partially done");
    rerender(strip(withDay({ ...one, dayCompleteAt: AT }))); await label("all done");
  });
});

describe("TodayDayStrip month calendar interactions", () => {
  beforeEach(stubEnv); afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  const renderStrip = () => {
    const onSelect = vi.fn();
    return { ...render(<TodayDayStrip date="2026-09-14" today="2026-09-15" store={store} onSelect={onSelect} />),
      onSelect, heading: btn(HEADING) };
  };

  it("opens from heading/double-click/empty region and closes via heading or Escape", () => {
    const { heading } = renderStrip();
    expect([qrole("textbox", "Jump to date"), qbtn("Month calendar")]).toEqual([null, null]);
    fireEvent.click(heading); expect([attr(heading, "aria-expanded"), Boolean(monthGroup())]).toEqual(["true", true]);
    pressKey(monthGroup(), "Escape"); expect([attr(heading, "aria-expanded"), document.activeElement]).toEqual(["false", heading]);
    fireEvent.click(heading); fireEvent.click(heading); expect(qrole("group", MONTH)).toBeNull();
    fireEvent.doubleClick(btn(/Monday 14 September 2026/));
    expect([Boolean(within(monthGroup()).getByRole("button", { name: /Friday 18 September 2026/ })),
      Boolean(within(monthGroup()).getByRole("button", { name: /Thursday 15 October 2026/ })),
      qbtn("Close month calendar")]).toEqual([true, true, null]);
  });

  it("toggles on double-tap (ignoring dblclick echo) and stationary touch taps, not swipes", () => {
    vi.useFakeTimers(); const { heading } = renderStrip(), region = role("region", "Choose a day");
    fireEvent.doubleClick(region); fireEvent.doubleClick(region); expect(attr(heading, "aria-expanded")).toBe("true");
    vi.advanceTimersByTime(500); fireEvent.doubleClick(region); expect(attr(heading, "aria-expanded")).toBe("false");
    touch(region, "touchStart", 100); touch(region, "touchEnd", 170);
    touch(region, "touchStart", 100); touch(region, "touchEnd", 100); expect(attr(heading, "aria-expanded")).toBe("false");
    vi.advanceTimersByTime(400); touch(region, "touchStart", 100); touch(region, "touchEnd", 100);
    vi.advanceTimersByTime(120); touch(region, "touchStart", 100); touch(region, "touchEnd", 100);
    expect(attr(heading, "aria-expanded")).toBe("true");
  });

  it("stays expanded on select, shifts rows with date changes, and keeps focus continuous", () => {
    const { heading, onSelect, rerender } = renderStrip();
    fireEvent.click(heading); pickMonth(/Thursday 24 September 2026/);
    expect([onSelect.mock.calls[0], attr(heading, "aria-expanded"), firstDate()]).toEqual([["2026-09-24"], "true", "2026-09-18"]);
    rerender(<TodayDayStrip date="2026-09-29" today="2026-09-15" store={store} onSelect={onSelect} />);
    expect(firstDate()).toBe("2026-10-03"); cleanup();
    function Controlled() {
      const [date, setDate] = useState("2026-09-14");
      return <TodayDayStrip date={date} today="2026-09-15" store={store} onSelect={setDate} />;
    }
    render(<Controlled />); fireEvent.click(btn(HEADING)); pickMonth(/Thursday 24 September 2026/);
    expect([firstDate(), attr(document.activeElement, "data-date")]).toEqual(["2026-09-28", "2026-09-24"]);
  });
});

describe("TodayDayStrip parity with Today (resolve-inputs)", () => {
  const DATE = "2026-10-06";
  beforeEach(() => { stripResolves.dates.length = 0; stubEnv(); }); afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("matches todayResolveInputs with live, skips future resolves, and skips unchanged rerenders", async () => {
    const { store: starter, live } = starterAccount();
    const viaStrip = resolveStripDay(starter, DATE, live), bare = resolveDay(starter, DATE);
    expect(viaStrip).toEqual(resolveDay(...todayResolveInputs(starter, DATE, live).args));
    expect(viaStrip).not.toEqual(bare);
    expect([viaStrip.slots.some((s) => s.meal !== null), bare.slots.some((s) => s.meal !== null)]).toEqual([true, false]);
    expect(resolveStripDay(starter, DATE)).toEqual(bare);

    const w = render(<TodayDayStrip date={DATE} today={DATE} store={starter} onSelect={() => {}} live={live} />);
    await waitFor(() => expect(attr(btn(/Tuesday 6 October 2026/), "aria-label")).toContain("not due yet"), { timeout: 10_000 });
    w.unmount(); cleanup();
    render(<TodayDayStrip date={DATE} today={DATE} store={starter} onSelect={() => {}} />);
    await waitFor(() => expect(attr(btn(/Tuesday 6 October 2026/), "aria-label")).toContain("unplanned"), { timeout: 10_000 });
    cleanup(); stripResolves.dates.length = 0;
    const future = shiftCalendarDay(DATE, 10);
    render(<TodayDayStrip date={future} today={DATE} store={starter} onSelect={() => {}} live={live} />);
    await waitFor(() => expect(stripResolves.dates.length).toBeGreaterThan(0), { timeout: 10_000 });
    expect(stripResolves.dates).not.toContain(future);
    cleanup(); stripResolves.dates.length = 0;
    const onSelect = () => {};
    const { rerender } = render(<TodayDayStrip date={DATE} today={DATE} store={starter} onSelect={onSelect} live={live} />);
    await waitFor(() => expect(stripResolves.dates.length).toBe(29), { timeout: 10_000 });
    rerender(<TodayDayStrip date={DATE} today={DATE} store={starter} onSelect={onSelect} live={live} />);
    await new Promise((r) => setTimeout(r, 200)); expect(stripResolves.dates.length).toBe(29);
  });
});

describe("TodayMonthCalendar", () => {
  afterEach(cleanup);
  const renderCal = (reducedMotion = false) => {
    const onSelect = vi.fn(), onClose = vi.fn();
    return { onSelect, onClose, ...render(<TodayMonthCalendar date="2026-09-17" start="2026-09-14" today="2026-09-18"
      onSelect={onSelect} onClose={onClose} reducedMotion={reducedMotion}
      dayStatus={() => ({ label: "not due yet", dot: "var(--color-primary)" })} />) };
  };

  it("renders four contiguous weeks with strip cells, arrow keys, Escape, and reduced motion", () => {
    const { onSelect, onClose, unmount } = renderCal();
    const month = monthGroup(), days = month.querySelectorAll("button[data-date]");
    expect([days.length, attr(days[0], "data-date"), attr(days[27], "data-date"),
      month.querySelector("h3, input[type=date]"), within(month).queryByRole("button", { name: "Next month" })])
      .toEqual([28, "2026-09-21", "2026-10-18", null, null]);
    const mon = btn("Monday 21 September 2026, not due yet"), tue = btn("Tuesday 22 September 2026, not due yet");
    expect([mon.textContent, Boolean(qs("[aria-hidden=true]", mon))]).toEqual(["Mon21", true]);
    hasAll(mon.className, ["h-14", "min-w-11"]);
    fireEvent.click(tue);
    expect([onSelect.mock.calls[0]?.[0], typeof onSelect.mock.calls[0]?.[1], onClose.mock.calls.length])
      .toEqual(["2026-09-22", "number", 0]);
    pressKey(mon, "ArrowRight"); expect(document.activeElement).toBe(tue);
    pressKey(mon, "Escape"); expect(onClose).toHaveBeenCalledOnce();
    hasAll(month.className, ["overflow-x-auto", "today-month-enter"]);
    unmount(); renderCal(true); expect(monthGroup().className).not.toContain("today-month-enter");
  });
});
