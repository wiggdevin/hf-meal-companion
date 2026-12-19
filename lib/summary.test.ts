import { describe, expect, it } from "vitest";
import { m, ZERO_MACROS } from "@/tests/helpers/coloc/lib/_domain-helpers";
import { computeWeekStats, generateWeekSummary } from "./summary";
import type { ResolvedDay, ResolvedSlot } from "./types";

const TARGET = m(1700, 125, 100, 89);
const d = (n: number) => `2026-09-${String(n).padStart(2, "0")}`;
const slot = (over: Partial<ResolvedSlot> & Pick<ResolvedSlot, "slot" | "eaten">): ResolvedSlot => ({
  time: "12:00", label: "Meal", components: [], macros: ZERO_MACROS,
  meal: { id: "m", name: "Meal", slot: over.slot, components: [], macros: ZERO_MACROS, prepMinutes: 0, tags: [] },
  ...over,
});
const meals = (eaten: boolean | [boolean, boolean, boolean]) =>
  (Array.isArray(eaten) ? eaten : [eaten, eaten, eaten]).map((ok, i) =>
    slot({ slot: `meal-${i + 1}` as ResolvedSlot["slot"], label: `Meal ${i + 1}`, eaten: ok }));
const day = (over: Partial<ResolvedDay> & Pick<ResolvedDay, "date">): ResolvedDay => ({
  dayType: "rest", isFloorDay: false, targets: TARGET, slots: [], extras: [],
  waterCups: 0, consumed: { ...ZERO_MACROS }, ...over,
});
const eaten = (date: string, opts: Partial<ResolvedDay> = {}) =>
  day({ date, targets: opts.targets ?? TARGET, consumed: opts.targets ?? TARGET, slots: meals(true), ...opts });
const missed = (date: string, opts: Partial<ResolvedDay> = {}) =>
  day({ date, consumed: ZERO_MACROS, slots: meals(false), ...opts });
const st = (days: ResolvedDay[], today = d(15)) => computeWeekStats(days, today);

describe("computeWeekStats and generateWeekSummary", () => {
  it.each<[string, () => void]>([
    ["counts only meal-1/2/3 slots, not rituals", () =>
      expect(st([day({ date: d(14), slots: [slot({ slot: "coffee", label: "Coffee", eaten: true }),
        slot({ slot: "pouches-pre", label: "Pre-training carbs", eaten: false }), ...meals(true)] })]).meals)
        .toEqual({ hit: 3, total: 3, pct: 100 })],
    ["18/21 rounds to 86% (PRD §8 worked example)", () => {
      const days = [14, 15, 16, 17, 18, 20].map((n) => eaten(d(n)));
      days.splice(5, 0, missed(d(19)));
      const res = st(days, d(21));
      expect([res.meals, res.missed]).toEqual([{ hit: 18, total: 21, pct: 86 }, ["Sat Meal 1", "Sat Meal 2", "Sat Meal 3"]]);
    }],
    ["excludes future days from missed meals", () =>
      expect([st([missed(d(14)), missed(d(15))], d(14)).meals, st([missed(d(14)), missed(d(15))], d(14)).missed])
        .toEqual([null, []])],
    ["excludes today from missed meals", () => {
      const res = st([missed(d(14)), missed(d(15))]);
      expect([res.meals, res.missed]).toEqual([{ hit: 0, total: 3, pct: 0 }, ["Mon Meal 1", "Mon Meal 2", "Mon Meal 3"]]);
    }],
    ["counts protein hits when >= target", () =>
      expect(st([125, 130, 100].map((p, i) => eaten(d(14 + i), { consumed: m(1700, p, 100, 89) })), d(17)).proteinHitRate)
        .toEqual({ met: 2, total: 3, pct: 67 })],
    ["returns null proteinHitRate when unscoreable", () => expect(st([missed(d(14))], d(14)).proteinHitRate).toBeNull()],
    ["averages and rounds protein and calories", () =>
      expect(st([eaten(d(14), { consumed: m(1800, 120, 100, 80) }),
        eaten(d(15), { consumed: m(1900, 122, 100, 80) })], d(16)))
        .toMatchObject({ protein: { avg: 121, target: 125 }, calories: { avg: 1850, target: 1700 } })],
    ["rounds single-day average accurately", () =>
      expect(st([eaten(d(14), { consumed: m(1701, 125, 100, 89) })]).calories?.avg).toBe(1701)],
    ["no weigh-ins -> weight is null", () => expect(st([eaten(d(14))]).weight).toBeNull()],
    ["one weigh-in -> first === last, count 1", () =>
      expect(st([eaten(d(14), { weightLb: 127.4 })]).weight).toEqual({ first: 127.4, last: 127.4, count: 1 })],
    ["two weigh-ins -> first earliest, last latest", () =>
      expect(st([eaten(d(14), { weightLb: 127.4 }), eaten(d(15), { weightLb: 128.1 })], d(20)).weight)
        .toEqual({ first: 127.4, last: 128.1, count: 2 })],
    ["no gut check-ins -> gut is null", () => expect(st([eaten(d(14))]).gut).toBeNull()],
    ["counts gut check-ins including today", () =>
      expect(st([eaten(d(14), { gut: "good" }), day({ date: d(15), gut: "iffy" })]).gut)
        .toEqual({ good: 1, iffy: 1, flare: 0 })],
    ["reports zero floor days with empty lists", () =>
      expect(st([eaten(d(14))])).toMatchObject({ floorDays: { count: 0, days: [] }, overTargetDays: [] })],
    ["names floor days by weekday", () =>
      expect(st([eaten(d(17), { isFloorDay: true })], d(18)).floorDays).toEqual({ count: 1, days: ["Thu"] })],
    ["returns empty stats shape for empty week", () =>
      expect(st([])).toMatchObject({ rangeLabel: "", meals: null, protein: null, calories: null, gut: null, weight: null })],
    ["omits target-derived stats when targets missing", () =>
      expect(st([day({ date: d(14), targets: null, consumed: { ...ZERO_MACROS, kcal: 450 } })]))
        .toMatchObject({ protein: null, calories: null, proteinHitRate: null })],
    ["produces PRD §8 summary block", () => {
      const [wk, wknd] = [m(1900, 122, 100, 89), m(1850, 118, 95, 89)];
      const days = [
        eaten(d(14), { consumed: wk, gut: "good" }), eaten(d(15), { consumed: wk, gut: "good" }),
        eaten(d(16), { consumed: wk, gut: "good" }), eaten(d(17), { consumed: wk, gut: "good", isFloorDay: true }),
        eaten(d(18), { consumed: wk, gut: "good", weightLb: 127.4 }),
        day({ date: d(19), consumed: wknd, gut: "iffy", weightLb: 128.1, slots: meals([true, false, true]) }),
        day({ date: d(20), consumed: wknd, gut: "iffy", slots: meals([true, false, true]) }),
      ];
      expect(generateWeekSummary(days, d(21))).toBe([
        "JADOS — Sep 14–20", "Meals hit: 19/21 (90%)", "Protein: avg 121g (target 125)",
        "Calories: avg 1,886 (target 1,700)", "Gut: 5 good, 2 iffy, 0 flare",
        "Weight: 127.4 → 128.1 lb", "Floor days used: 1 (Thu)", "Missed: Sat Meal 2, Sun Meal 2",
      ].join("\n"));
    }],
    ["reports 'Floor days used: 0'", () => expect(generateWeekSummary([eaten(d(14))], d(15))).toContain("Floor days used: 0")],
    ["returns empty string for empty week", () => expect(generateWeekSummary([], d(15))).toBe("")],
  ])("%s", (_l, run) => run());

  it.each([
    ["same month", d(15), d(21), d(22), "Sep 15–21"],
    ["crosses month", "2026-08-28", "2026-09-03", "2026-09-04", "Aug 28–Sep 3"],
    ["crosses year", "2026-12-29", "2027-01-04", "2027-01-05", "Dec 29, 2026–Jan 4, 2027"],
  ])("formats range: %s", (_l, a, b, t, exp) => expect(st([eaten(a), eaten(b)], t).rangeLabel).toBe(exp));

  it.each(["Weight", "Gut", "Missed"])("omits %s when unlogged", (line) =>
    expect(generateWeekSummary([eaten(d(14))], d(15))).not.toContain(line));
});
