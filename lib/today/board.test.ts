import { describe, expect, it, vi } from "vitest";
import type { ResolvedDay, ResolvedSlot, Store } from "@/lib/types";

const calls = vi.hoisted(() => ({ args: [] as { date: string; eligible?: ReadonlySet<string> }[], partialKcal: 0 }));
vi.mock("@/lib/resolve", () => ({
  dayHasPartialNutrition: (day: ResolvedDay) => day.extras.some((entry) => entry.nutritionPartial === true),
  resolveDay: (_store: Store, date: string, _water = 0, eligible?: ReadonlySet<string>): ResolvedDay => {
    calls.args.push({ date, eligible });
    const [eaten, partial] = [date === "2026-09-29", date === "2026-09-30"];
    return {
      date, dayType: "rest", isFloorDay: false, targets: { kcal: 2000, protein: 150, carbs: 200, fat: 70 },
      slots: [{ slot: "meal-1", time: "08:00", label: "Breakfast", meal: { name: "Oats" } as ResolvedSlot["meal"],
        components: [], macros: { kcal: 500, protein: 30, carbs: 60, fat: 10 }, eaten }],
      extras: partial ? [{ id: "r", foodId: "recipe", name: "Stew", portionLabel: "serving", qty: 1, grams: 300,
        macros: { kcal: 300, protein: 20, carbs: 30, fat: 10 }, nutritionPartial: true, at: `${date}T12:00:00Z` }] : [],
      consumed: { kcal: eaten ? 500 : partial ? calls.partialKcal : 0, protein: 0, carbs: 0, fat: 0 }, waterCups: 0,
    };
  },
}));
const { nextMeal, nextStep, weekSummary } = await import("@/lib/today/board");
const { dayHeading } = await import("@/lib/today/calendar");
const slot = (p: Partial<ResolvedSlot> & Pick<ResolvedSlot, "slot" | "time">): ResolvedSlot => ({
  label: p.slot, meal: { name: `Meal ${p.slot}` } as ResolvedSlot["meal"], components: [],
  macros: { kcal: 400.4, protein: 30.6, carbs: 40, fat: 10 }, eaten: false, ...p,
});
const slots = [slot({ slot: "meal-1", time: "08:00" }), slot({ slot: "meal-2", time: "12:30" }), slot({ slot: "meal-3", time: "18:00" })];
const ws = (d = "2026-10-01", e?: ReadonlySet<string>) => weekSummary({ days: {} } as Store, d, d, e);
const next = { slot: "meal-2" as const, label: "Meal 2", name: "Oats", time: "12:30", kcal: 400, protein: 30, image: null };
describe("nextMeal, weekSummary, nextStep & dayHeading", () => {
  it.each<[string, () => void]>([
    ["nextMeal points at next uneaten meal, rounded", () =>
      expect(nextMeal(slots, 660)).toMatchObject({ slot: "meal-2", time: "12:30", kcal: 400, protein: 31 })],
    ["nextMeal keeps meal up to 2h past time", () =>
      expect([nextMeal(slots, 570)?.slot, nextMeal(slots, 630)?.slot]).toEqual(["meal-1", "meal-2"])],
    ["nextMeal falls back to earliest open, or null", () => {
      expect(nextMeal(slots.map((s) => (s.slot === "meal-1" ? s : { ...s, eaten: true })), 1320)?.slot).toBe("meal-1");
      expect(nextMeal(slots.map((s) => ({ ...s, eaten: true })), 480)).toBeNull();
    }],
    ["nextMeal skips unplanned slots and ignores clock", () =>
      expect(nextMeal([slot({ slot: "meal-1", time: "08:00", meal: null }), ...slots.slice(1)], null)?.slot).toBe("meal-2")],
    ["weekSummary resolves viewed week with eligible set", () => {
      calls.args.length = 0; const eligible = new Set(["tofu"]); const w = ws("2026-10-01", eligible);
      expect(calls.args.map((c) => c.date))
        .toEqual(["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"]);
      expect(calls.args.every((c) => c.eligible === eligible)).toBe(true);
      expect([w.days.map((d) => d.letter).join(""), w.elapsed, w.onPlan, w.averageKcal, w.days.find((d) => d.isToday)?.date])
        .toEqual(["MTWTFSS", 4, 1, 500, "2026-10-01"]);
    }],
    ["weekSummary marks only partial recipe day (#21)", () =>
      expect(ws().days.filter((d) => d.partial).map((d) => d.date)).toEqual(["2026-09-30"])],
    ["weekSummary marks average partial only when counted", () => {
      const whole = ws(); expect([whole.averageKcal, whole.averagePartial]).toEqual([500, false]);
      calls.partialKcal = 300;
      try { const p = ws(); expect([p.averageKcal, p.averagePartial]).toEqual([400, true]); } finally { calls.partialKcal = 0; }
    }],
    ["weekSummary has no partial average when empty", () => {
      const w = ws("2026-10-15"); expect([w.averageKcal, w.averagePartial]).toEqual([null, false]);
    }],
    ["nextStep names one plain step for today", () => expect([
      nextStep({ when: "today", planned: 3, next, water: { cups: 2, goal: 8 } }),
      nextStep({ when: "today", planned: 3, next, water: { cups: 0, goal: 8 } }), nextStep({ when: "today", planned: 3, next: null }),
    ]).toEqual(["Tick each meal once you've had it.", "No water yet today. Tap the cup to log some.",
      "No other meal is planned. Mark the day fully logged when you're done."])],
    ["nextStep never reads unread water as none", () => expect([
      nextStep({ when: "today", planned: 3, next }), nextStep({ when: "today", planned: 3, next, water: { cups: 0, goal: 0 } }),
    ]).toEqual(["Tick each meal once you've had it.", "Tick each meal once you've had it."])],
    ["nextStep speaks to past, future and empty days", () => expect([
      nextStep({ when: "past", planned: 3, next }), nextStep({ when: "past", planned: 3, next: null }),
      nextStep({ when: "future", planned: 3, next }), nextStep({ when: "future", planned: 0, next: null }),
      nextStep({ when: "today", planned: 0, next: null }),
    ]).toEqual(["Tick the meals you had so this day counts.", "Mark this day fully logged if nothing else went in.",
      "Coming up. Tap a meal below to change it.", "Nothing is planned for this day yet.",
      "Nothing is planned. Tap + to log what you have."])],
    ["nextStep never tells anyone to eat", () => {
      for (const when of ["today", "past", "future"] as const) for (const planned of [0, 3]) for (const n of [next, null]) {
        expect(nextStep({ when, planned, next: n, water: { cups: 0, goal: 8 } })).not.toMatch(/\beat\b|\beat more\b|should/i);
      }
    }],
    ["dayHeading names today, yesterday, tomorrow, weekdays", () => expect([
      dayHeading("2026-10-01", "2026-10-01"), dayHeading("2026-09-30", "2026-10-01"),
      dayHeading("2026-10-02", "2026-10-01"), dayHeading("2026-10-05", "2026-10-01"),
    ]).toEqual([{ title: "Today", subtitle: "Thursday 1 October", short: "Thu 1 Oct" },
      { title: "Yesterday", subtitle: "Wednesday 30 September", short: "Wed 30 Sep" },
      { title: "Tomorrow", subtitle: "Friday 2 October", short: "Fri 2 Oct" },
      { title: "Monday", subtitle: "5 October", short: "5 Oct" }])],
    ["dayHeading adds year only outside current one", () => expect(dayHeading("2027-01-04", "2026-10-01").subtitle).toBe("4 January 2027")],
  ])("%s", (_n, fn) => fn());
});
