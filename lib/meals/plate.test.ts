import { describe, expect, it } from "vitest";
import { BREAKFAST, brokenRules, eats, F, food, MAIN } from "@/tests/helpers/meal-foods";
import type { Food } from "@/lib/foods";
import { affinity, pairScore, PAIR_FLOOR } from "./affinity";
import { planDay } from "./day";
import { occasionAt } from "./occasion";
import { byCode, partsOf } from "./parts";
import { rankPlates } from "./plate";
import { eatenClock, entryOccasion, scheduledClock, type MealSchedule } from "./schedule";

const DATE = "2026-10-04";
const CLOCKS = ["07:30", "12:30", "19:00"] as const;
const BF = { kcal: 500, protein: 35, carbs: 55, fat: 14 };
const ACC = eats(F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.banana, F.rice, F.broccoli, F.oliveOil);
type P = { rows: { part: string; food: { id: string } }[] };
const anc = (p: P) => p.rows.find((r) => r.part === "anchor")?.food.id;
const ids = (p: P) => p.rows.map((r) => r.food.id);
const sl = (c: readonly string[] = CLOCKS) =>
  c.map((clock, i) => ({ id: `meal-${i + 1}` as "meal-1", target: i === 0 ? BREAKFAST : MAIN, clock }));
const day = (date = DATE, foods = ACC) => planDay(date, sl(), foods);
const m = (o: "breakfast" | "lunch" | "dinner", foods: typeof ACC, t = o === "breakfast" ? BF : MAIN) =>
  rankPlates({ date: DATE, slot: o === "breakfast" ? "meal-1" : o === "dinner" ? "meal-3" : "meal-2", occasion: o, target: t, foods });
const CUISINES: Record<string, Food[]> = {
  "South Asian": [F.dal, F.paneer, F.roti, F.rice, F.spinach, F.ghee],
  "East Asian": [F.tofu, F.rice, F.bokChoy, F.eggs, F.sesameOil],
  "Latin American": [F.blackBeans, F.tortilla, F.eggs, F.avocado],
  Mediterranean: [F.chickpeas, F.feta, F.bread, F.tomato, F.oliveOil],
};
const VEG_RE = /spinach|bok choy|tomato|broccoli|pepper|beans, green/i;
const FOUR: MealSchedule = { slotTimes: {}, shiftMinutes: 0, mealsPerDay: 4, trainingKcal: null };
const eo = (e: Parameters<typeof entryOccasion>[0], over: Partial<MealSchedule> = {}) => entryOccasion(e, { ...FOUR, ...over });

describe("plates, O1 regressions, cuisines and schedule", () => {
  it.each<[string, () => void]>([
    ["egg/yogurt outrank tuna at breakfast", () => {
      const [e, y, t] = [F.eggs, F.yogurt, F.tuna].map((f) => affinity(f, "breakfast").score);
      const { plates } = m("breakfast", ACC, BREAKFAST);
      const bt = plates.find((p) => anc(p) === "tuna");
      expect(e > t && y > t && t > 0 && ["eggs", "yogurt"].includes(anc(plates[0]) ?? "") && (!bt || bt.score < plates[0].score))
        .toBe(true);
    }],
    ["tuna never takes banana", () => {
      expect(pairScore(F.tuna, F.banana, "fruit", "breakfast", "breakfast").score).toBeLessThan(PAIR_FLOOR);
      expect(pairScore(F.yogurt, F.banana, "fruit", "breakfast", "breakfast").score).toBeGreaterThanOrEqual(0.7);
      for (const occasion of ["breakfast", "lunch", "snack", "dinner"] as const) {
        const { plates } = rankPlates({ date: DATE, slot: "meal-1", occasion, target: BREAKFAST, foods: ACC });
        expect(plates.some((p) => ids(p).includes("tuna") && ids(p).includes("banana"))).toBe(false);
      }
    }],
    ["day has no tuna at 07:30; dinner is anchor+starch+veg", () => {
      const plan = day();
      const [bf, , dn] = plan.plates;
      expect([plan.shortages, bf.plate.occasion, anc(bf.plate) !== "tuna"]).toEqual([[], "breakfast", true]);
      expect(dn.plate.rows.map((r) => r.part)).toEqual(expect.arrayContaining(["anchor", "starch", "veg"]));
      expect(plan.plates.every(({ plate }) => !(ids(plate).includes("tuna") && ids(plate).includes("banana")))).toBe(true);
    }],
    ["names plate after dish with second protein", () => {
      for (const { plate } of day().plates) {
        expect(plate.name).toMatch(/^[A-Z][\w ]+( and (Greek|[a-z])[\w ]+)?( with (Greek|[a-z])[\w ]+( and (Greek|[a-z])[\w ]+)?)?$/);
      }
      expect(m("breakfast", eats(F.yogurt, F.blueberries, F.oats, F.almonds), BREAKFAST).plates[0].name)
        .toBe("Yogurt oatmeal bowl with blueberries and almonds");
    }],
    ["keeps template, pairs and bands across occasions/targets", () => {
      for (const clock of ["07:30", "12:30", "15:30", "19:00", "02:00"]) {
        for (const target of [BREAKFAST, MAIN, { kcal: 900, protein: 60, carbs: 100, fat: 30 }]) {
          const { plates } = rankPlates({ date: DATE, slot: "meal-1", occasion: occasionAt(clock), target, foods: ACC });
          expect(plates.length).toBeGreaterThan(0);
          for (const p of plates) expect([p.name, brokenRules(p)]).toEqual([p.name, []]);
        }
      }
    }],
    ["(d) eggs anchor/protein; lentils anchor/starch", () => {
      const { plates } = m("breakfast", eats(F.yogurt, F.eggs, F.oats, F.banana), { kcal: 650, protein: 60, carbs: 60, fat: 18 });
      expect([partsOf(F.eggs), partsOf(F.lentils), plates.some((p) => anc(p) === "eggs"),
        plates.some((p) => p.rows.some((r) => r.food.id === "eggs" && r.part === "protein"))])
        .toEqual([["anchor", "protein"], ["anchor", "starch"], true, true]);
    }],
    ["(e) 02:00 is 'other' with main template", () =>
      expect([occasionAt("02:00"), affinity(F.tuna, "other").score,
        planDay(DATE, [{ id: "meal-1", target: MAIN, clock: "02:00" }], ACC).plates[0].plate.template]).toEqual(["other", 0.5, "main"])],
    ["(f) unknown food gets neutral valid plate", () => {
      const { plates } = m("lunch", eats(F.quorn, F.rice, F.broccoli, F.oliveOil));
      expect([affinity(F.quorn, "lunch"), plates.length > 0, anc(plates[0]), brokenRules(plates[0])])
        .toEqual([{ score: 0.5, source: "neutral" }, true, "quorn", []]);
    }],
    ["(g) shortage names missing part", () => expect([
      m("breakfast", eats(F.eggs, F.oliveOil), BREAKFAST).plates, m("breakfast", eats(F.eggs, F.oliveOil), BREAKFAST).shortage,
      m("breakfast", eats(F.tuna, F.banana), BREAKFAST).shortage?.reason, m("lunch", eats(F.tuna, F.oliveOil)).shortage?.reason,
      m("dinner", eats(F.rice, F.oliveOil)).shortage,
    ]).toEqual([[], { missing: ["starch", "fruit"], reason: "No breakfast starch or fruit fits yet — try another food" },
      "No breakfast starch or fruit fits yet — try another food", "No lunch starch fits yet — try another food",
      { missing: ["anchor"], reason: "No dinner protein fits yet — try another food" }])],
    ["deterministic regardless of Eats order", () => expect(JSON.stringify(day(DATE, Object.fromEntries(Object.entries(ACC).reverse()))))
      .toBe(JSON.stringify(day()))],
    ["rotates coherently over 14 dates", () => {
      const [richer, names] = [{ ...ACC, ...eats(F.chicken, F.lentils, F.blueberries, F.spinach, F.almonds) }, new Set<string>()];
      for (let n = 0; n < 14; n += 1) {
        for (const { plate } of day(`2026-10-${String(n + 1).padStart(2, "0")}`, richer).plates) {
          expect(brokenRules(plate)).toEqual([]);
          names.add(plate.name);
        }
      }
      expect(names.size).toBeGreaterThan(3);
    }],
    ["O1 BLOCK 2: anchors legumes/paneer regardless of role", () =>
      ([{ ...F.dal, role: "carb" as const }, { ...F.blackBeans, role: "carb" as const },
        { ...F.chickpeas, role: "carb" as const }, { ...F.paneer, role: "fat" as const }]).forEach((a) => {
        const { plates, shortage } = m("lunch", eats(a, F.rice, F.roti, F.spinach));
        expect([a.id, shortage, plates[0].anchor?.id]).toEqual([a.id, null, a.id]);
      })],
    ["O1: never lets a veg lead a plate", () =>
      expect(new Set(m("lunch", eats(F.chicken, F.rice, F.broccoli, F.spinach,
        food("green-beans", "Green beans, cooked", "carb", [1.9, 7.9, 0.3]))).plates.map((p) => p.anchor?.id)))
        .toEqual(new Set(["chicken"]))],
    ["O1 BLOCK 3: serves mixed dish as whole plate", () => {
      const { plates, shortage } = m("lunch", eats(food("chicken-rice", "Chicken and rice", "protein", [12, 20, 4])));
      expect([shortage, plates[0].anchor?.id]).toEqual([null, "chicken-rice"]);
    }],
    ["O1 BLOCK 4: keeps servable side past unservable ones", () => {
      const pk = (id: string) => ({ ...food(id, `Rice meal pack ${id}`, "carb", [3, 100, 2]), unit: "whole" as const });
      const { plates, shortage } = m("lunch", eats(F.chicken, F.tortilla, pk("a"), pk("b")));
      expect([shortage, plates.length > 0]).toEqual([null, true]);
    }],
    ["O1 BLOCK 6: orders by code point", () =>
      expect(["Z protein", "Ä protein", "a protein"].sort(byCode)).toEqual(["Z protein", "a protein", "Ä protein"])],
    ["O1 BLOCK 7: reports protein miss", () => {
      const pl = planDay(DATE, [{ id: "meal-2", clock: "12:30", target: { kcal: 880, protein: 110, carbs: 70, fat: 25 } }],
        eats(F.chicken, F.rice, F.broccoli, F.oliveOil));
      expect([pl.plates.length, pl.misses]).toEqual([1, [{ slot: "meal-2",
        reason: "These foods can’t reach this meal’s protein in usual portions" }]]);
    }],
    ["O1 WARN 8: keeps fruit off savoury breakfast/veg", () => m("breakfast", eats(F.eggs, F.rice, F.banana, F.broccoli)).plates
      .forEach((p) => expect([p.name, p.rows.some((r) => r.part === "fruit")
        && p.rows.some((r) => r.part === "veg" || r.part === "starch")]).toEqual([p.name, false]))],
    ["O1: keeps yogurt off rice at breakfast", () => m("breakfast", eats(F.eggs, F.yogurt, F.rice, F.oats)).plates
      .forEach((p) => expect([p.name, ids(p).includes("yogurt") && ids(p).includes("rice")]).toEqual([p.name, false]))],
    ["O1 r2 #12: blocks family-name carb anchor", () => {
      const { plates, shortage } = m("lunch", eats(food("chicken-rice-mix", "Chicken flavored rice", "carb", [2, 28, 1]),
        F.rice, F.broccoli));
      expect([plates, shortage?.missing]).toEqual([[], ["anchor"]]);
    }],
    ["O1 r2 #13: yogurt+flatbread and missing base", () =>
      expect([m("breakfast", eats(F.yogurt, F.roti)).shortage, m("breakfast", eats(F.yogurt, F.rice)).shortage]).toEqual([
        null, { missing: ["starch"], reason: "No bread, porridge or cereal fits this meal yet — try another food" },
      ])],
    ["D5: spreads 2 proteins across 4 slots", () => {
      const pl = planDay(DATE, sl(["07:30", "12:30", "15:30", "19:00"]),
        eats(F.eggs, F.tuna, F.rice, F.oats, F.banana, F.broccoli, F.oliveOil));
      const a = pl.plates.map(({ plate }) => anc(plate));
      expect([pl.shortages, a.length, new Set(a), a.slice(1).every((id, i) => id !== a[i]),
        pl.plates.every(({ plate }) => brokenRules(plate).length === 0)]).toEqual([[], 4, new Set(["eggs", "tuna"]), true, true]);
    }],
    ["D5: prefers distinct anchors when enough", () => {
      const a = day(DATE, eats(F.eggs, F.yogurt, F.tuna, F.oats, F.toast, F.banana, F.rice, F.broccoli, F.oliveOil))
        .plates.map(({ plate }) => anc(plate));
      expect([new Set(a).size, a[2] !== "yogurt"]).toEqual([3, true]);
    }],
    ["D5 amended: repeats sole protein", () => {
      const pl = planDay("2026-09-27", [{ id: "meal-1", clock: "08:00", target: { kcal: 500, protein: 35, carbs: 50, fat: 15 } },
        { id: "meal-2", clock: "12:30", target: { kcal: 600, protein: 40, carbs: 60, fat: 20 } },
        { id: "meal-3", clock: "18:30", target: { kcal: 600, protein: 40, carbs: 60, fat: 20 } }], [F.tofu, F.rice, F.broccoli]);
      expect([pl.shortages, pl.plates.map((r) => r.plate.anchor?.id)]).toEqual([[], ["tofu", "tofu", "tofu"]]);
    }],
    ["D6: whole days for multi-protein cuisines", () => ["South Asian", "East Asian", "Latin American"].forEach((c) => {
      const pl = day(DATE, eats(...CUISINES[c]));
      expect([c, pl.shortages, pl.plates.length]).toEqual([c, [], 3]);
    })],
    ["schedule: slot clock", () => expect(["meal-1", "meal-2", "meal-3", "meal-4"].map((slot) => eo({ slot })))
      .toEqual(["breakfast", "lunch", "snack", "dinner"].map((occasion) => ({ occasion, source: "slot_clock" })))],
    ["schedule: own slot times and shift", () => expect([eo({ slot: "meal-1" }, { slotTimes: { "meal-1": "11:00" } }).occasion,
      scheduledClock({ ...FOUR, shiftMinutes: 180 }, "meal-1")]).toEqual(["lunch", "11:00"])],
    ["schedule: meal count from target", () => expect([
      scheduledClock({ ...FOUR, mealsPerDay: null, trainingKcal: 1700 }, "meal-3"),
      scheduledClock({ ...FOUR, mealsPerDay: null, trainingKcal: 3000 }, "meal-3")]).toEqual(["18:30", "13:30"])],
    ["schedule: day time edit beats schedule", () =>
      expect([eo({ slot: "meal-1", dayTime: "13:00" }).occasion, eo({ slot: "meal-1", dayTime: "1pm-ish" }).occasion])
        .toEqual(["lunch", "breakfast"])],
    ["schedule: outside-schedule eaten time and zone", () => expect([
      eatenClock("2026-10-04T12:15:00Z", "America/New_York"),
      eo({ slot: "snack", eatenAt: "2026-10-04T12:15:00Z", tz: "America/New_York" }),
      eo({ slot: "meal-6", eatenAt: "2026-10-04T23:30:00Z", tz: "UTC" }).occasion, eo({ slot: "snack" }).occasion])
      .toEqual(["08:15", { occasion: "breakfast", source: "slot_clock" }, "other", "other"])],
    ["schedule: occasion override wins", () =>
      expect(eo({ slot: "meal-2" }, { overrides: { "meal-2": "breakfast" } })).toEqual({ occasion: "breakfast", source: "override" })],
  ])("%s", (_, check) => check());
  it.each(Object.entries(CUISINES))("%s: valid non-empty plates", (_, list) => {
    const [foods, hasVeg] = [eats(...list), list.some((f) => f.role === "carb" && VEG_RE.test(f.name))];
    for (const clock of CLOCKS) {
      const occasion = occasionAt(clock);
      const target = occasion === "breakfast" ? BREAKFAST : MAIN;
      const { plates, shortage } = rankPlates({ date: DATE, slot: "meal-1", occasion, target, foods });
      expect([clock, shortage, plates[0].components.length >= 2]).toEqual([clock, null, true]);
      for (const p of plates) expect([clock, p.name, brokenRules(p)]).toEqual([clock, p.name, []]);
      if (occasion !== "breakfast" && hasVeg) expect([clock, plates[0].rows.some((r) => r.part === "veg")]).toEqual([clock, true]);
    }
  });
});
