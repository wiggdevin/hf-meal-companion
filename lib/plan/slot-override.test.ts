import { describe, expect, it } from "vitest";
import { ingredientQtyLabel as lb, ingredientStep, stepIngredientQty as st } from "@/lib/plan/ingredient-step";
import {
  addComponent, componentsForSlot as c4, removeComponent, replaceComponent, setComponentQty as sq,
  slotDifference as sd, stepComponent as sc, sumComponents,
} from "@/lib/plan/slot-override";
import type { FoodComponent, Macros } from "@/lib/types";

const comp = (name: string, unit: FoodComponent["unit"], macros: Macros): FoodComponent => ({ name, qty: 1, unit, role: "free", macros });
const oat = comp("Oat milk", "cup", { kcal: 125, protein: 3, carbs: 17, fat: 5 });
const whole = comp("Whole milk", "cup", { kcal: 168, protein: 8, carbs: 12, fat: 9 });
const esp = comp("Espresso", "oz", { kcal: 3, protein: 0, carbs: 1, fat: 0 });
const pl = [esp, oat];
const ov = (components: FoodComponent[]) => ({ baseMealId: "coffee-latte", components });
const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const tgt: Macros = { kcal: 128, protein: 3, carbs: 18, fat: 5 };
const g = (qty: number) => ({ unit: "g" as const, qty });
const TBSP = { label: "1 tbsp", grams: 14 };

describe("slot-override and ingredient stepper", () => {
  it.each<[string, () => void]>([
    ["planned when unedited", () => expect(c4(pl, undefined)).toEqual(pl)],
    ["actual once edited", () => expect(c4(pl, ov([esp, whole]))).toEqual([esp, whole])],
    ["removes a line", () => expect(c4(pl, ov([esp]))).toEqual([esp])],
    ["emptied slot is an edit", () => expect(c4(pl, ov([]))).toEqual([])],
    ["leaves other components untouched", () => expect([c4(pl, ov([esp, whole]))[0], c4(pl, ov([esp, whole]))[0].qty,
      c4(pl, ov([esp, whole]))[0].macros]).toEqual([esp, 1, esp.macros])],
    ["sumComponents adds card macros", () => expect(sumComponents([esp, whole])).toEqual({ kcal: 171, protein: 8, carbs: 13, fat: 9 })],
    ["sumComponents zeroes empty slot", () => expect(sumComponents([])).toEqual(ZERO)],
    ["slotDifference distance", () => expect(sd(sumComponents([esp, whole]), tgt)).toEqual({ kcal: 43, protein: 5, carbs: -5, fat: 4 })],
    ["slotDifference zero on target", () => expect(sd(tgt, tgt)).toEqual(ZERO)],
    ["slotDifference null without target", () => expect(sd({ kcal: 171, protein: 8, carbs: 13, fat: 9 }, undefined)).toBeNull()],
    ["replaceComponent swaps milk", () => expect(replaceComponent(pl, 1, whole)).toEqual([esp, whole])],
    ["removeComponent removes uneaten", () => expect(removeComponent(pl, 1)).toEqual([esp])],
    ["addComponent appends eaten", () => expect(addComponent(pl, whole)).toEqual([...pl, whole])],
    ["editing ignores bad indices", () => expect(replaceComponent(removeComponent(pl, -1), 5, whole)).toEqual(pl)],
    ["editing never mutates input", () => {
      const cp = [...pl]; replaceComponent(cp, 1, whole); removeComponent(cp, 0); addComponent(cp, whole); expect(cp).toEqual(pl);
    }],
    ["setComponentQty doubles", () => expect(sq(oat, 2))
      .toEqual({ ...oat, qty: 2, macros: { kcal: 250, protein: 6, carbs: 34, fat: 10 } })],
    ["setComponentQty halves", () => expect(sq(oat, 0.5).macros).toEqual({ kcal: 63, protein: 1.5, carbs: 8.5, fat: 2.5 })],
    ["setComponentQty zeroes", () => expect(sq(oat, 0).macros).toEqual(ZERO)],
    ["setComponentQty refuses negative", () => expect(sq(oat, -1)).toEqual(oat)],
    ["setComponentQty skips zero-qty", () => expect(sq({ ...oat, qty: 0 }, 3)).toEqual({ ...oat, qty: 0 })],
    ["setComponentQty never mutates", () => { const cp = { ...oat }; sq(cp, 5); expect(cp).toEqual(oat); }],
    ["stepComponent scales up", () => {
      const n = sc(pl, 1, 1); expect([n[1].qty, n[1].macros, n[0]]).toEqual([2, { kcal: 250, protein: 6, carbs: 34, fat: 10 }, esp]);
    }],
    ["stepComponent two back to one", () => expect(sc([esp, sq(oat, 2)], 1, -1)[1].qty).toBe(1)],
    ["stepComponent removes below one", () => expect(sc(pl, 1, -1)).toEqual([esp])],
    ["stepComponent removes part-qty", () => expect(sc([esp, sq(oat, 0.5)], 1, -1)).toEqual([esp])],
    ["stepComponent never mutates", () => { const cp = [...pl]; sc(cp, 1, 1); sc(cp, 1, -1); expect(cp).toEqual(pl); }],
    ["stepComponent ignores missing index", () => expect([sc(pl, 5, 1), sc(pl, -1, -1)]).toEqual([pl, pl])],
    ["ingredientStep rules", () => expect([ingredientStep(g(28), TBSP), ingredientStep(g(28), null),
      ingredientStep({ unit: "cup" }), ingredientStep({ unit: "whole" }, TBSP)]).toEqual([14, 25, 0.25, 1])],
    ["stepIngredientQty snaps to portions", () => expect([st(g(28), 1, TBSP), st(g(28), -1, TBSP), st(g(100), 1, TBSP),
      st(g(100), -1, TBSP)]).toEqual([42, 14, 112, 98])],
    ["stepIngredientQty clamps at one portion", () => expect([st(g(14), -1, TBSP), st(g(5), -1, TBSP), st(g(5), 1, TBSP)])
      .toEqual([14, 5, 14])],
    ["stepIngredientQty unit fallback", () => expect([st(g(100), 1, null), st(g(10), -1, null),
      st({ unit: "cup", qty: 0.25 }, -1), st({ unit: "whole", qty: 2 }, 1, TBSP)]).toEqual([125, 1, 0.25, 3])],
    ["ingredientQtyLabel clean portions", () => expect([lb(g(28), TBSP, "28 g"), lb(g(7), TBSP, "7 g"),
      lb(g(27), { label: "1 tablespoon", grams: 13.5 }, "27 g")]).toEqual(["2 tbsp · 28 g", "½ tbsp · 7 g", "2 tbsp · 27 g"])],
    ["ingredientQtyLabel fallback", () => expect([lb(g(30), TBSP, "30 g"),
      lb(g(172), { label: "0.5 breast, bone and skin removed", grams: 86 }, "172 g"),
      lb(g(100), { label: "1 unit (yield from 1 lb)", grams: 52 }, "100 g"),
      lb(g(100), null, "100 g"), lb({ unit: "cup", qty: 0.5 }, TBSP, "½ cup")])
      .toEqual(["30 g", "1 breast · 172 g", "100 g", "100 g", "½ cup"])],
  ])("%s", (_, check) => check());
});
