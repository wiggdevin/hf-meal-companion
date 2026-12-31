/** Render spec for Week stat cards (nothing logged, partly logged, populated) and WeekGrid statuses. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";
import WeekGrid from "@/components/week/WeekGrid";
import TodayDayStrip from "@/components/TodayDayStrip";
import { computeWeekStats } from "@/lib/summary";
import { loadStore } from "@/lib/store";
import type { Macros, ResolvedDay, ResolvedSlot } from "@/lib/types";
import { has, noop } from "./_kit";

const TODAY = "2026-09-10";
const WEEK = ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12", "2026-09-13"];
const TARGETS: Macros = { kcal: 2_100, protein: 135, carbs: 220, fat: 70 };
const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const slot = (id: ResolvedSlot["slot"], time: string, eaten: boolean): ResolvedSlot => ({
  slot: id, time, label: id, components: [], macros: eaten ? TARGETS : ZERO, eaten,
  meal: eaten ? { id: `m-${id}`, name: "Meal", slot: id, components: [], macros: TARGETS, prepMinutes: 0, tags: [] } : null,
  ...(eaten ? { eatenAt: time } : {}),
});
const day = (date: string, opts: { targets?: Macros | null; eaten?: boolean } = {}): ResolvedDay => ({
  date, dayType: "rest", isFloorDay: false, targets: opts.targets === undefined ? TARGETS : opts.targets,
  slots: [slot("meal-1", "08:00", opts.eaten ?? false), slot("meal-2", "13:00", false), slot("meal-3", "19:00", false)],
  extras: [], consumed: opts.eaten ? TARGETS : ZERO, waterCups: 0,
});

describe("Week stat cards, WeekGrid, and TodayDayStrip", () => {
  it("handles nothing logged, partly logged, populated, and dash presentation rules", () => {
    const empty = computeWeekStats(WEEK.map((d) => day(d, { targets: null })), TODAY);
    expect([empty.proteinHitRate, empty.calories]).toEqual([null, null]); expect(empty.rangeLabel).not.toBe("");
    const partial = computeWeekStats(WEEK.map((d) => day(d, { eaten: d === "2026-09-08" })), TODAY);
    expect([partial.proteinHitRate?.total, partial.calories?.target]).toEqual([3, TARGETS.kcal]);
    const full = computeWeekStats(WEEK.map((d) => day(d, { eaten: true })), TODAY);
    expect([full.proteinHitRate?.pct, full.calories?.avg]).toEqual([100, TARGETS.kcal]);
    has(readFileSync(new URL("../../app/week/page.tsx", import.meta.url), "utf8"),
      ["const weekHasLoggedPastDay = weekDays.some(", "hit-rate · nothing logged yet", "average · fills in from tomorrow",
        "stats.proteinHitRate && weekHasLoggedPastDay", "stats.calories && weekHasLoggedPastDay"]);
  });
  it("renders week cells, strip around today, and all done, partially done, missed, not due yet statuses", () => {
    has(html(<WeekGrid days={WEEK.map((d) => day(d, { eaten: d === "2026-09-08" }))} stored={{}} today={TODAY} />), WEEK);
    has(html(<TodayDayStrip date={TODAY} today={TODAY} store={loadStore()} onSelect={noop} />), ["10"], ["NaN"]);
    const week = [
      { ...day("2026-09-07"), slots: ["meal-1", "meal-2", "meal-3"].map((id) => slot(id as ResolvedSlot["slot"], "08:00", true)) }, { ...day("2026-09-08"), extras: [{ id: "x" }] as never },
      { ...day("2026-09-09", { eaten: true }), slots: day("2026-09-09", { eaten: true }).slots.map((s) => ({ ...s, eaten: false })) },
      day("2026-09-12"),
    ];
    has(html(<WeekGrid days={week} stored={{}} today={TODAY} />),
      ["7 Sep, all done", "8 Sep, partially done", "9 Sep, missed", "12 Sep, not due yet", "var(--color-alert)", "rgba(0,0,0,0.12)"]);
  });
  it.each(["tests/week/week-grid.test.tsx", "components/TodayDayStrip.test.tsx"])(
    "keeps %s as the spec of record", (spec) => { expect(existsSync(new URL(`../../${spec}`, import.meta.url))).toBe(true); });
});
