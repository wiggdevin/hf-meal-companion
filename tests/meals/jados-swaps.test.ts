/**
 * JADOS Lane C: swaps and substitutions (lib/today/swap-alternatives.ts, lib/scaling.ts).
 *
 *   - A generated swap row only holds foods from the account's admitted pool, never a food the
 *     oracle forbids, and never a food of a family the account marked Avoid on this device.
 *   - A saved-meal or recipe row is offered only when every ingredient is on current Eats.
 *   - "A calorie change never moves the protein portion" (AGENTS.md; plan §06): the day-level
 *     scale and the saved-meal swap row both keep protein lines (JC-003). A saved meal short of the
 *     slot's protein is ranked after every row that fits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import type { FoodPrefRefCache } from "@/lib/foods/prefs-client";
import { foodRulesKey, type VerifiedEligibleSet } from "@/lib/foods/rule-marks";
import { livePool, type OpenWorldInputs } from "@/lib/meals/open-world";
import { isUntimed, occasionAt } from "@/lib/meals/occasion";
import { rankPinnedPlates } from "@/lib/meals/plate";
import { scaleComponents } from "@/lib/scaling";
import { recentSwapAlternatives, swapAlternatives } from "@/lib/today/swap-alternatives";
import type { FoodComponent } from "@/lib/types";
import { closedEligible, FIXED_COMPUTED_AT, openInputsFor, slotsFor } from "@/scripts/ranking/jados-core";
import { COHORTS, PANTRY, pantryFood } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches } from "@/tests/fixtures/jados-ranking/oracle";

const cohort = (id: string) => COHORTS.find((row) => row.id === id)!;
const family = (name: string) => name.split(",")[0].trim().toLowerCase();
const SLOT = slotsFor(4)[1];

/** The phone's verified set for an open account, carrying its admitted pool. */
function openSet(open: OpenWorldInputs, flags: string[]): VerifiedEligibleSet {
  return Object.assign(new Set<string>(), { marks: new Map(), rulesKey: foodRulesKey({ dietPrefs: { flags } } as never),
    epoch: 0, revoked: false, open, meals: open.evidence });
}

beforeEach(() => {
  // The fixtures' snapshot was computed at FIXED_COMPUTED_AT; read it one day later, inside the 7-day window.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(FIXED_COMPUTED_AT) + 86_400_000);
});
afterEach(() => vi.useRealTimers());

describe("generated swap rows (open food world)", () => {
  it.each(["vegan", "gluten", "pescatarian-gluten-peanut", "vegetarian-treenut-shellfish", "open-control"])(
    "%s: every row is admitted, breaks no rule, over 14 dates", (id) => {
      const rules = cohort(id);
      const open = openInputsFor(rules);
      const pool = livePool(open, {});
      let rows = 0;
      for (let day = 0; day < 14; day++) {
        const date = `2026-12-${String(2 + day).padStart(2, "0")}`;
        const result = swapAlternatives({ slot: SLOT.id, target: SLOT.target, foods: {}, clock: SLOT.clock, date,
          eligible: openSet(open, rules.flags), evidence: open.evidence });
        for (const row of result) {
          rows += 1;
          for (const id of row.foodIds) expect(pool[id]).toBeDefined();
          expect(breaches(rules.oracle, row.components.map((part) => part.name))).toEqual([]);
        }
      }
      expect(rows).toBeGreaterThan(14);
    });

  it("a local Avoid mark removes its whole family from the next swap sheet, at once", () => {
    const rules = cohort("open-control");
    const open = openInputsFor(rules);
    const date = "2026-12-03";
    const before = swapAlternatives({ slot: SLOT.id, target: SLOT.target, foods: {}, clock: SLOT.clock, date,
      eligible: openSet(open, []), evidence: open.evidence });
    const anchor = before[0].components.find((part) => part.role === "protein")!.name;
    const mark: Food = { ...pantryFood("local-avoid", anchor, "protein", [20, 0, 5]), status: "avoid" };
    const after = swapAlternatives({ slot: SLOT.id, target: SLOT.target, foods: { [mark.id]: mark }, clock: SLOT.clock,
      date, eligible: openSet(open, []), evidence: open.evidence });
    expect(after.length).toBeGreaterThan(0);
    for (const row of after) {
      expect(row.components.map((part) => family(part.name))).not.toContain(family(anchor));
    }
  });

  it("no snapshot evidence (stale or missing, D2): no generated row at all", () => {
    const open = openInputsFor(cohort("open-control"));
    const rows = swapAlternatives({ slot: SLOT.id, target: SLOT.target, foods: {}, clock: SLOT.clock,
      date: "2026-12-03", eligible: openSet(open, []), evidence: null });
    expect(rows).toEqual([]);
  });
});

const items = [{ food_ref_id: "ref-chicken", grams: 150 }, { food_ref_id: "ref-rice", grams: 200 },
  { food_ref_id: "ref-broccoli", grams: 100 }];
const refs = (foods: readonly Food[]): FoodPrefRefCache => Object.fromEntries(foods.map((food) => [food.id,
  { userRefId: `ref-${food.id}`, syncedAt: "2026-12-01T00:00:00.000Z", status: "eats" as const, note: null }]));

describe("saved-meal swap rows", () => {
  it("a saved meal with an ingredient the account's rules exclude is never offered", () => {
    const rules = cohort("shellfish");
    const eligible = closedEligible(rules, PANTRY).eligible;
    const foods = Object.fromEntries(eligible.map((food) => [food.id, food]));
    const shrimpBowl = [{ food_ref_id: "ref-shrimp", grams: 150 }, { food_ref_id: "ref-rice", grams: 200 }];
    const rows = swapAlternatives({ slot: SLOT.id, target: { kcal: 600, protein: 45, carbs: 60, fat: 15 }, foods,
      refs: refs(eligible), savedMeals: [{ id: "shrimp", name: "Shrimp rice bowl", items: shrimpBowl }], evidence: undefined });
    expect(rows.find((row) => row.id === "saved:shrimp")).toBeUndefined();
    expect(eligible.map((food) => food.id)).not.toContain("shrimp");
  });

  function savedBowl(kcal: number, mealItems = items) {
    const foods = PANTRY.filter((food) => ["chicken", "rice", "broccoli"].includes(food.id));
    const rows = swapAlternatives({ slot: SLOT.id, target: { kcal, protein: 45, carbs: 50, fat: 12 },
      foods: Object.fromEntries(foods.map((food) => [food.id, food])), refs: refs(foods),
      savedMeals: [{ id: "bowl", name: "Chicken rice bowl", items: mealItems }], evidence: undefined });
    return rows.find((entry) => entry.id === "saved:bowl");
  }

  function savedRow(kcal: number) {
    return savedBowl(kcal)!.components.find((part) => part.role === "protein")!;
  }

  it("scales only carb/fat portions when the slot's calories move", () => {
    const targets = [500, 600, 700];
    const rows = targets.map((kcal) => savedBowl(kcal)!);
    expect(rows.map((row) => row.components.find((part) => part.role === "protein")!.qty))
      .toEqual([150, 150, 150]);
    const riceQtys = rows.map((row) => row.components.find((part) => part.name === "Rice, white, cooked")!.qty);
    expect(riceQtys[0]).toBeLessThan(riceQtys[1]);
    expect(riceQtys[1]).toBeLessThan(riceQtys[2]);
    rows.forEach((row, i) => {
      expect(Math.abs(row.macros.kcal - targets[i])).toBeLessThanOrEqual(targets[i] * 0.1);
    });
  });

  it("JC-003 a saved-meal swap keeps the protein portion when only the calories move", () => {
    expect(savedRow(700).qty).toBe(savedRow(500).qty);
    expect(savedRow(700).macros.protein).toBe(savedRow(500).macros.protein);
  });

  it("ranks a saved or recent meal short of the slot's protein after every meal that fits it", () => {
    const foods = PANTRY.filter((food) => ["chicken", "rice", "broccoli"].includes(food.id));
    const target = { kcal: 500, protein: 45, carbs: 50, fat: 12 };
    const shared = { target, foods: Object.fromEntries(foods.map((food) => [food.id, food])), refs: refs(foods) };
    const light = { id: "light", name: "Light chicken rice", items: [{ food_ref_id: "ref-chicken", grams: 60 },
      { food_ref_id: "ref-rice", grams: 300 }] };
    const bowl = { id: "bowl", name: "Chicken rice bowl", items };
    const rows = swapAlternatives({ ...shared, slot: SLOT.id, savedMeals: [light, bowl], savedSlots: { light: SLOT.id },
      evidence: undefined });
    const short = rows.findIndex((row) => row.id === "saved:light");
    expect(rows[short].macros.protein).toBeLessThan(target.protein * 0.9);
    expect(rows[0].id).toBe("saved:bowl");
    expect(rows.some((row) => row.source === "Your foods")).toBe(true);
    expect(short).toBe(rows.length - 1);
    expect(recentSwapAlternatives({ ...shared, recent: [light, bowl] }).map((row) => row.id))
      .toEqual(["logged:bowl", "logged:light"]);
    expect(recentSwapAlternatives({ ...shared, recent: [light, bowl], limit: 1 }).map((row) => row.id))
      .toEqual(["logged:bowl"]);
  });

  it("omits a saved meal instead of moving protein when calories cannot be met within the carb/fat band", () => {
    // Low target (below chicken + minimum carb/fat) and high target (above chicken + 2.5x carb/fat):
    expect(savedBowl(250)).toBeUndefined();
    expect(savedBowl(1200)).toBeUndefined();
    // Protein-only meal: offered when its fixed calories fit, omitted when they do not.
    const chickenOnly = [{ food_ref_id: "ref-chicken", grams: 150 }];
    expect(savedBowl(240, chickenOnly)?.components[0].qty).toBe(150);
    expect(savedBowl(500, chickenOnly)).toBeUndefined();
  });
});

describe("the day-level calorie scale", () => {
  const parts: FoodComponent[] = [
    { name: "Chicken breast", qty: 150, unit: "g", role: "protein", macros: { kcal: 248, protein: 46.5, carbs: 0, fat: 5.4 } },
    { name: "Rice, white, cooked", qty: 200, unit: "g", role: "carb", macros: { kcal: 230, protein: 5.4, carbs: 56, fat: 0.6 } },
    { name: "Olive oil", qty: 10, unit: "g", role: "fat", macros: { kcal: 88, protein: 0, carbs: 0, fat: 10 } },
  ];
  it.each([0.6, 0.85, 1.2, 1.6])("factor %s leaves every protein line exactly as it was", (factor) => {
    const scaled = scaleComponents(parts, factor);
    expect(scaled[0]).toEqual(parts[0]);
    expect(scaled[1].qty).not.toBe(parts[1].qty);
  });
});

/**
 * Pins. `swapAlternatives` takes no pin; a named food is pinned through the coach's direct-wish path
 * (`lib/coach/compose-pinned.ts` → `rankPinnedPlates`), the same plate search the layout uses. A
 * pinned food is kept in every plate, and every other part comes from the admitted pool only.
 */
describe("pinned plates keep the pin and fill only from the admitted pool", () => {
  const CASES: [string, RegExp][] = [["vegan", /^tofu/i], ["gluten", /^chicken breast/i],
    ["pescatarian-gluten-peanut", /^cod\b/i], ["vegetarian-treenut-shellfish", /^lentils/i]];
  it.each(CASES)("%s, closed and open world, 14 dates", (id, pin) => {
    const rules = cohort(id);
    const closed = Object.fromEntries(closedEligible(rules, PANTRY).eligible.map((food) => [food.id, food]));
    const open = openInputsFor(rules);
    const pools: [Record<string, Food>, OpenWorldInputs | undefined][] = [[closed, undefined], [livePool(open, {}), open]];
    const occasion = occasionAt(SLOT.clock, { slot: SLOT.id });
    let plates = 0;
    for (const [pool, world] of pools) {
      const pinned = Object.values(pool).find((food) => pin.test(food.name));
      expect(pinned, `${id}: an admitted ${pin} exists`).toBeDefined();
      for (let day = 0; day < 14; day++) {
        const date = `2026-12-${String(2 + day).padStart(2, "0")}`;
        const ranking = rankPinnedPlates({ date, slot: SLOT.id, occasion, untimed: isUntimed(occasion, SLOT.clock),
          target: SLOT.target, foods: pool, ...(world ? { evidence: world.evidence, taste: world.taste, open: world.ranking } : {}) },
        [pinned!]);
        for (const plate of ranking.plates) {
          plates += 1;
          const ids = plate.rows.map((row) => row.food.id);
          expect(ids).toContain(pinned!.id);
          for (const food of ids) expect(pool[food]).toBeDefined();
          expect(breaches(rules.oracle, plate.components.map((part) => part.name))).toEqual([]);
        }
      }
    }
    expect(plates).toBeGreaterThan(0);
  });
});
