import { describe, expect, it } from "vitest";
import { weightChange } from "@/lib/social/weight-badge";
import type { DayWeight } from "@/lib/expenditure-slope";

const LB = 0.45359237, TODAY = 1000;
/** Three weigh-ins a week, from `from` days ago until `to` days ago, on the line given in lb. */
const every = (from: number, lb: (daysAgo: number) => number, to = 0): DayWeight[] =>
  Array.from({ length: from - to + 1 }, (_, i) => from - i).filter((ago) => [0, 2, 5].includes(ago % 7))
    .map((ago) => ({ day: TODAY - ago, kg: lb(ago) * LB }));
const badge = (readings: DayWeight[], over: { heightCm?: number | null; unit?: "lb" | "kg" } = {}) =>
  weightChange(readings, { today: TODAY, heightCm: 178, unit: "lb", ...over });

describe("weightChange", () => {
  it("counts a slow loss in whole steps, from the trend", () => {
    // 1 lb a week for 20 weeks: the trend starts about 12 days in, so a little over 18 lb counts.
    expect(badge(every(140, (ago) => 200 + ago / 7))).toMatchObject({ direction: "down", amount: 15, unit: "lb" });
    expect(badge(every(140, (ago) => 200 + ago / 7), { unit: "kg" })).toMatchObject({ direction: "down", amount: 7.5, unit: "kg" });
  });

  it("is not moved by one odd weigh-in", () => {
    const odd = every(84, () => 180).map((r) => (r.day === TODAY ? { ...r, kg: 150 * LB } : r));
    expect(badge(odd)).toMatchObject({ direction: "steady", amount: 0 });
  });

  it("needs a month of weigh-ins, about three a week, up to now", () => {
    expect(badge([{ day: TODAY - 270, kg: 180 * LB }, { day: TODAY - 2, kg: 164 * LB }])).toBeNull();
    expect(badge(every(35, () => 180))).toBeNull();
    expect(badge(every(42, () => 180))).not.toBeNull();
    expect(badge(every(140, () => 180, 21))).toBeNull();
    expect(badge(every(140, () => 180).filter((r) => (TODAY - r.day) % 7 === 0))).toBeNull();
  });

  it("never credits a loss above 2 lb or 1 % of body weight a week", () => {
    expect(badge(every(70, (ago) => 250 + (ago * 2.3) / 7))).toBeNull();
    // 1.5 lb a week is under 2 lb, and still above 1 % of 125 lb.
    expect(badge(every(70, (ago) => 125 + (ago * 1.5) / 7), { heightCm: 160 })).toBeNull();
    expect(badge(every(70, (ago) => 200 + (ago * 1.5) / 7))).toMatchObject({ direction: "down", amount: 10 });
  });

  it("starts counting after a fast loss, also when the pace is steady later", () => {
    // 24 lb in 6 weeks, then 20 steady weeks.
    const change = badge(every(182, (ago) => 180 + (Math.max(0, ago - 140) * 4) / 7));
    expect(change).toMatchObject({ direction: "steady", amount: 0 });
    expect(change!.sinceDay).toBeGreaterThan(TODAY - 140);
  });

  it("shows nothing at a low weight for the height, or without a height", () => {
    const readings = every(140, (ago) => 128 + ago / 14);
    expect(badge(readings, { heightCm: 178 })).toBeNull();
    expect(badge(readings, { heightCm: null })).toBeNull();
    expect(badge(readings, { heightCm: 165 })).toMatchObject({ direction: "down", amount: 5 });
  });

  it("names a gain the same way, and shows nothing between two steps", () => {
    expect(badge(every(140, (ago) => 160 - ago / 14))).toMatchObject({ direction: "up", amount: 5 });
    expect(badge(every(140, (ago) => 160 + ago / 35))).toBeNull();
  });
});
