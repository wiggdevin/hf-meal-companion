import { describe, expect, it } from "vitest";
import * as fd from "./food-db";
import { rowServingLine, servingOf, servingOfDbFood } from "./catalog/serving";
import type { Food } from "./foods";
import { resolveDay } from "./resolve";
import { defaultSettings } from "./store";
import type { Store } from "./types";

const AT = "2026-10-05T12:00:00.000Z";
const mk = (id: string, name: string, role: Food["role"], unit: Food["unit"], perUnit: Food["perUnit"]): Food =>
  ({ id, name, role, unit, perUnit, status: "eats", updatedAt: "2026-10-05T00:00:00.000Z" });
const chicken = mk("chicken", "Chicken breast, roasted", "protein", "oz", { protein: 8.8, carbs: 0, fat: 1 });
const banana = mk("banana-mine", "Banana", "carb", "whole", { protein: 1.3, carbs: 26.9, fat: 0.4 });
const oil = mk("oil", "Olive oil", "fat", "ml", { protein: 0, carbs: 0, fat: 0.92 });
const milk = mk("milk", "Milk, whole", "carb", "ml", { protein: 0.0315, carbs: 0.048, fat: 0.0325 });
const stew = mk("stew", "Grandma's stew", "protein", "cup", { protein: 20, carbs: 15, fat: 8 });
const tonic = mk("tonic", "Grandma's tonic", "carb", "ml", { protein: 0, carbs: 0.1, fat: 0 });
const rice = mk("rice", "White rice, cooked", "carb", "cup", { protein: 4.3, carbs: 44.5, fat: 0.4 });
const stewM = { protein: 20, carbs: 15, fat: 8, kcal: 212 };
const log = (db: ReturnType<typeof fd.mineAsDb>, qty: number, id: string, p = db.portions[0]) =>
  fd.loggedFoodFor(db, p, qty, { id, at: AT });
const findMine = (q: string, f: Food) => fd.searchFoods(q, { [f.id]: f }).find((h) => h.id === f.id);
const ec = (x: object) => expect.objectContaining(x);
const bKcal = 1.3 * 4 + 26.9 * 4 + 0.4 * 9;
const exact = (f: Food, ml: number) => ({
  protein: Math.round(f.perUnit.protein * ml * 10) / 10, carbs: Math.round(f.perUnit.carbs * ml * 10) / 10,
  fat: Math.round(f.perUnit.fat * ml * 10) / 10, kcal: Math.round((f.perUnit.protein * 4 + f.perUnit.carbs * 4 + f.perUnit.fat * 9) * ml),
});

describe("food database, searchFoods & mineAsDb", () => {
  it.each([["has ~500 foods with sane per-100g values", () => {
      expect([fd.FOOD_DB.length >= 450, new Set(fd.FOOD_DB.map((f) => f.id)).size]).toEqual([true, fd.FOOD_DB.length]);
      fd.FOOD_DB.forEach((f) => expect([
        f.per100g.kcal >= 0 && f.per100g.kcal <= 910, f.per100g.protein + f.per100g.carbs + f.per100g.fat <= 101, f.portions.length > 0,
      ], f.name).toEqual([true, true, true]));
    }],
    ["matches USDA reference values", () => expect([fd.dbFood("chicken-breast-roasted")!.per100g, fd.dbFood("banana")!.per100g,
      fd.dbFood("olive-oil")!.per100g])
      .toEqual([ec({ kcal: 165, protein: 31 }), ec({ kcal: 89, carbs: 22.8 }), ec({ kcal: 884, fat: 100 })])],
    ["scales macros by grams and rounds to a phone screen", () => expect([fd.macrosForGrams(fd.dbFood("egg-whole-large")!, 50),
      fd.macrosForGrams(fd.dbFood("egg-whole-large")!, 100).protein]).toEqual([ec({ kcal: 72, protein: 6.3 }), 12.6])],
    ["lists gluten, dairy and apple foods with no default off-plan mark", () => {
      fd.FOOD_DB.forEach((f) => expect(f, f.id).not.toHaveProperty("flags"));
      expect(fd.searchFoods("bread", {}).length).toBeGreaterThan(0);
      fd.searchFoods("bread", {}).forEach((h) => expect(h).not.toHaveProperty("flags"));
    }],
    ["always offers 1 oz and 100 g portions, everyday portions first", () => {
      const p = fd.portionsFor(fd.dbFood("banana")!).map((x) => x.label);
      expect([p.includes("1 oz"), p.includes("100 g"), p[0], fd.portionsFor(fd.dbFood("egg-whole-large")!)[0].label,
        fd.portionsFor(fd.dbFood("olive-oil")!)[0].label]).toEqual([true, true, expect.stringMatching(/medium/),
        expect.stringMatching(/medium|large/), expect.stringMatching(/tablespoon|tbsp/)]);
    }],
    ["prefix ranks exact words first", () => expect(fd.searchFoods("banana")[0].name.toLowerCase().startsWith("banana")).toBe(true)],
    ["tolerates missing letters", () => expect(fd.searchFoods("chkn brst").some((h) => /chicken breast/i.test(h.name))).toBe(true)],
    ["puts account foods first on a tie", () =>
      expect(fd.searchFoods("white rice", { rice: { ...rice, name: "White rice" } })[0].source).toBe("mine")],
    ["returns nothing for empty query", () => expect(fd.searchFoods("   ")).toEqual([])],
    ["matches plain plural against singular USDA", () => expect(fd.searchFoods("eggs").some((h) => h.id === "egg-whole-large")).toBe(true)],
    ["carries serving data with null ids for its own portions", () => {
      const hit = fd.searchFoods("banana")[0];
      expect([typeof hit.kcalPer100g, hit.portions.length > 0, hit.portions.every((p) => p.id === null), hit.portions.at(-1)])
        .toEqual(["number", true, true, { id: null, label: "100 g", grams: 100, kcal: hit.kcalPer100g }]);
      expect(hit).toMatchObject({ per100g: { kcal: hit.kcalPer100g }, defaultPortion: hit.portions[0] });
    }],
    ["carries serving data for an account food ('mine')", () => {
      const m = findMine("white rice", rice)!;
      expect([m.defaultPortion, m.per100g?.carbs]).toEqual([ec({ id: null, grams: 158 }), expect.closeTo((44.5 / 158) * 100, 5)]);
    }],
    ["counts logged extras toward the day's consumed macros", () => {
      const store: Store = {
        version: 1, firstOpenedAt: "2026-08-01T12:00:00.000Z", settings: defaultSettings(), foods: {},
        days: { "2026-09-07": { date: "2026-09-07", extras: [{ id: "x1", foodId: "banana", name: "Banana", portionLabel: "1 medium",
          qty: 1, grams: 118, macros: fd.macrosForGrams(fd.dbFood("banana")!, 118), at: "2026-09-07T10:00:00.000Z" }] } },
      };
      expect(resolveDay(store, "2026-09-07")).toMatchObject({ extras: [expect.anything()], consumed: { kcal: 105, carbs: 27 } });
    }],
    ["converts account foods to per-100g shape", () => expect(Math.round(fd.mineAsDb(chicken).per100g.protein)).toBe(31)],
    ["marks no account food off-plan by name alone", () => {
      const cheese = mk("custom-cheddar-cheese", "Cheddar cheese", "fat", "oz", { protein: 7, carbs: 0.4, fat: 9.3 });
      const nf = expect.not.objectContaining({ flags: expect.anything() });
      expect([fd.mineAsDb(cheese), findMine("cheddar", cheese)]).toEqual([nf, nf]);
      expect(findMine("cheddar", cheese)).toBeDefined();
    }],
    ["converts a banana by 118 g, not 100 g", () => {
      const db = fd.mineAsDb(banana);
      expect([db.servingOnly, db.portions, db.per100g.kcal, db.per100g.carbs]).toEqual([
        undefined, [{ label: "1 each", grams: 118 }], expect.closeTo((bKcal / 118) * 100, 5), expect.closeTo((26.9 / 118) * 100, 5),
      ]);
    }],
    ["offers distinct weighted portions and logs entered macros", () => {
      const [db, p] = [fd.mineAsDb(banana), fd.portionsFor(fd.mineAsDb(banana))];
      expect([p.map((x) => x.label), new Set(p.map((x) => x.grams)).size, fd.macrosForGrams(db, 118), fd.macrosForGrams(db, 100).kcal])
        .toEqual([["1 each", "1 oz", "100 g"], 3, { protein: 1.3, carbs: 26.9, fat: 0.4, kcal: Math.round(bKcal) },
          Math.round((bKcal / 118) * 100)]);
    }],
    ["weighs ml foods by density (15 ml olive oil ≈ 13.8 g)", () => {
      const db = fd.mineAsDb(oil);
      expect([db.servingOnly, db.portions[0].grams, 15 * db.portions[0].grams, db.per100g.fat])
        .toEqual([undefined, expect.closeTo(0.92, 5), expect.closeTo(13.8, 1), expect.closeTo(100, 5)]);
    }],
    ["prefers a curated starter weight (Greek yogurt cup = 245 g)", () => expect([
      fd.mineAsDb(mk("y", "Greek yogurt, plain nonfat", "protein", "cup", { protein: 24.5, carbs: 8.8, fat: 0.9 })).servingOnly,
      fd.mineAsDb(mk("y", "Greek yogurt, plain nonfat", "protein", "cup", { protein: 24.5, carbs: 8.8, fat: 0.9 })).portions[0].grams,
    ]).toEqual([undefined, 245])],
    ["keeps unknown-weight foods on legacy paths with stand-in weights", () => {
      const [db, tonicDb, hit] = [fd.mineAsDb(stew), fd.mineAsDb(tonic), findMine("grandma stew", stew)!];
      const cup = ec({ label: "1 cup", kcal: 212 });
      expect([db.portions, fd.portionsFor(db).map((p) => p.label), db.per100g.fiber])
        .toEqual([[{ label: "1 cup", grams: 240 }], ["1 cup", "1 oz", "100 g"], 0]);
      [0.25, 1, 2.5].forEach((q) => expect(fd.macrosForGrams(db, Math.round(240 * q * 10) / 10))
        .toEqual(fd.macrosForPortion(db, db.portions[0], q)));
      expect([fd.macrosForGrams(db, 240), hit.defaultPortion, servingOf(hit).defaultPortion, servingOfDbFood(db).defaultPortion])
        .toEqual([stewM, ec({ label: "1 cup", grams: 240, kcal: 212 }), cup, cup]);
      expect([tonicDb.portions, fd.macrosForGrams(tonicDb, 250),
        rowServingLine({ offline: true, offlineSource: "mine", offlineFoodId: "tonic" }, { tonic })])
        .toEqual([[{ label: "1 ml", grams: 1 }], ec({ carbs: 25, kcal: 100 }), "100 ml · 40 kcal"]);
    }],
    ["marks unknown-weight foods servingOnly with entered macros for opt-in helpers", () => {
      const [db, tonicDb] = [fd.mineAsDb(stew), fd.mineAsDb(tonic)];
      expect([db.servingOnly, db.perServing, fd.macrosForPortion(db, db.portions[0], 1.5), fd.gramsForDbPortion(db, db.portions[0], 2)])
        .toEqual([true, stewM, { protein: 30, carbs: 22.5, fat: 12, kcal: 318 }, null]);
      expect([log(db, 2, "e1"), log(tonicDb, 250, "e3")]).toEqual([
        ec({ portionLabel: "1 cup", qty: 2, grams: 0, macros: { protein: 40, carbs: 30, fat: 16, kcal: 424 } }),
        ec({ grams: 0, macros: ec({ carbs: 25, kcal: 100 }) }),
      ]);
    }],
    ["refuses a gram portion of a servingOnly food in opt-in helpers", () => {
      const db = fd.mineAsDb(stew);
      const hundred = fd.portionsFor(db).find((p) => p.label === "100 g")!;
      expect(() => fd.macrosForPortion(db, hundred, 1)).toThrow(/no known weight/);
      expect(() => fd.gramsForDbPortion(db, hundred, 1)).toThrow(/no known weight/);
    }],
    ["gives new code a weight-unknown portion and marks the search hit servingOnly", () => {
      const db = fd.mineAsDb(stew);
      expect([fd.logPortionsFor(db), log(db, 1, "s", fd.logPortionsFor(db)[0]), findMine("grandma stew", stew)]).toEqual([
        [{ label: "1 cup", grams: 0 }], ec({ grams: 0, macros: stewM }), ec({ servingOnly: true, perServing: stewM }),
      ]);
      expect(findMine("white rice", { ...stew, id: "r", name: "White rice, cooked", role: "carb" })?.servingOnly).toBeUndefined();
    }],
    ["logs a weighed food through its grams", () => {
      const db = fd.mineAsDb({ ...banana, id: "b" });
      expect(log(db, 2, "e2")).toMatchObject({ grams: 236, macros: fd.macrosForGrams(db, 236) });
    }],
  ])("%s", (_l, check) => check());
  it.each([["1 ml oil", oil, 1, 0.92, 0.92, { ...exact(oil, 1), kcal: 8 }],
    ["15 ml oil", oil, 15, 0.92, 13.8, { protein: 0, carbs: 0, fat: 13.8, kcal: 124 }],
    ["250 ml milk", milk, 250, 1.03, 257.5, exact(milk, 250)],
  ])("rounds liquid density once at the end: %s", (_l, f, ml, perMl, grams, macros) => {
    const db = fd.mineAsDb(f);
    expect([db.portions[0].grams, fd.gramsForDbPortion(db, db.portions[0], ml), fd.macrosForPortion(db, db.portions[0], ml)])
      .toEqual([perMl, grams, macros]);
    if (f === oil && ml === 1) expect(log(db, 1, "o1").grams).toBe(0.92);
    if (f === milk) {
      [1, 3, 7, 33].forEach((n) => expect(fd.macrosForPortion(db, db.portions[0], n)).toEqual(exact(milk, n)));
      expect([fd.gramsForDbPortion(db, db.portions[0], 1), fd.gramsForDbPortion(db, db.portions[0], 3)]).toEqual([1.03, 3.09]);
    }
  });
});
