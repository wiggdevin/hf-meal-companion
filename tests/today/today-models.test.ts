import { describe, expect, it } from "vitest";
import { menuShift } from "@/components/DayTypeMenu";
import { suggestionItemsVerdict } from "@/lib/coach/suggest-verdict";
import { namedRuleMark } from "@/lib/foods/rule-reason";
import type { DailyHealthRow } from "@/lib/health/contract";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import { nutrientBalance, ORBIT_KEYS, orbitNodes, sleepAmount, type OrbitBody } from "@/lib/today/health-orbit";
import { mealNote } from "@/lib/today/meal-note";
import { slotIsReplaced, swapBaseMealId } from "@/lib/today/swap-base";
import { CLEAR_AT, DELETE_AT, swipeStage, swipeTravel, trayStrength } from "@/lib/today/swipe-detents";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { SlotOverride, Store } from "@/lib/types";

describe("held allergen rule mark (W101)", () => {
  const REF = "11111111-1111-4111-8111-111111111111";
  const verdict = (held: boolean) => suggestionItemsVerdict([{ foodRefId: REF, catalogFoodRevisionId: null, verdict: "allowed" }], {
    status: "ready", preferenceFlags: [],
    byIdentity: { [`ref:${REF}`]: { allergenTags: null,
      allergenEvidence: { peanut: { level: "listed", labelComplete: false, ...(held ? { held: true as const } : {}) } },
      foodName: "Trail mix", policyCategories: [], facets: { human_food: { p: 0.99 } } as never,
      noCook: null, onEatsList: true, onAvoidList: false, role: null } },
  }, { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] }, false);

  it("renders shared held copy and still blocks deterministic listings", () => {
    const held = verdict(true);
    expect(held.outcome).toBe("unverified");
    expect(namedRuleMark("Trail mix", { verdict: "unknown", reason: held.reason! }).reason)
      .toBe("Trail mix needs review. Peanut: Not verified. Evidence under review.");
    expect(verdict(false).outcome).toBe("blocked");
  });
});

describe("mealNote", () => {
  it("reports remaining/overage and hides when eaten, targetless, empty, partial, or logged", () => {
    const meal = { kcal: 541, protein: 52, carbs: 56, fat: 13 };
    const targets = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
    const consumed = { kcal: 400, protein: 20, carbs: 40, fat: 10 };
    expect(mealNote(meal, { consumed, targets }, false)).toEqual({
      type: "note", eyebrow: "In your day",
      text: "Covers 35% of today's protein. After it, about 1,059 kcal are left for today.",
    });
    expect(mealNote(meal, { consumed: { ...consumed, kcal: 1700 }, targets }, false)?.text)
      .toContain("today is about 241 kcal over target.");
    expect(mealNote(meal, { consumed, targets }, true)).toBeNull();
    expect(mealNote(meal, { consumed, targets: null }, false)).toBeNull();
    expect(mealNote({ kcal: 0, protein: 0, carbs: 0, fat: 0 }, { consumed, targets }, false)).toBeNull();
    expect(mealNote(meal, { consumed, targets, partial: true }, false)).toBeNull();
    expect(mealNote(meal, { consumed, targets, loggedSlots: ["meal-2"] }, false, "meal-2")).toBeNull();
    expect(mealNote(meal, { consumed, targets, loggedSlots: ["meal-1"] }, false, "meal-2")).not.toBeNull();
  });
});

describe("swapBase (JA-005)", () => {
  it("tracks replaced slots, drops recipe base ids, lets later swaps win, and avoids recipe marks", () => {
    const DATE = "2026-12-13", SLOT = "meal-3";
    const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: null });
    const sel = {
      id: "s", localDate: DATE, slotId: SLOT, recipeId: "r", recipeRevisionId: "rev", recipeName: "Stew",
      servingFraction: 1, ingredientSnapshot: [], exactFitAvailable: true, approximateFitAvailable: true,
      evidenceIssues: [], planRevision: 1, baselineSwap: null, baselineOverride: null, acceptedAt: "2026-12-13T10:00:00Z",
      nutritionSnapshot: { kcal: known(300), protein: known(20), carbs: known(40), fat: known(8) },
    } as unknown as AcceptedRecipeSelection;
    const eggs = [{ name: "Eggs", qty: 2, unit: "whole" as const, role: "protein" as const, macros: { kcal: 140, protein: 12, carbs: 1, fat: 10 } }];
    const store = (override?: SlotOverride): Store => ({
      ...defaultStore(), days: { [DATE]: { date: DATE, updatedAt: "2026-12-13T11:00:00Z", ...(override ? { itemOverrides: { [SLOT]: override } } : {}) } },
    });
    const shown = (o?: SlotOverride) => withAcceptedRecipeSelections(store(o), [sel]).days[DATE].itemOverrides?.[SLOT];
    expect([slotIsReplaced(undefined, "recipe:rev"), slotIsReplaced(undefined, "gen:plate"),
      slotIsReplaced({ baseMealId: null, components: [], followPlan: true }, "gen:plate"),
      slotIsReplaced({ baseMealId: null, components: eggs }, "gen:plate")]).toEqual([true, false, false, true]);
    expect([swapBaseMealId("gen:plate"), swapBaseMealId("recipe:rev"), swapBaseMealId(undefined)]).toEqual(["gen:plate", null, null]);
    expect(shown()?.title).toBe("Stew");
    expect(shown({ baseMealId: null, components: eggs, title: "Eggs", mutationId: "m1" })?.title).toBe("Eggs");
    expect(shown({ baseMealId: null, components: [], followPlan: true, mutationId: "m2" })?.title).toBeUndefined();
    const reason = (baseMealId: string | null) =>
      resolveDay(store({ baseMealId, components: eggs, title: "Eggs", mutationId: "m1" }), DATE).slots.find((s) => s.slot === SLOT)?.ruleMark?.reason ?? null;
    expect(reason("recipe:rev")).toMatch(/recipe/i);
    expect(reason(swapBaseMealId("recipe:rev")) ?? "").not.toMatch(/recipe/i);
  });
});

describe("healthOrbitModel", () => {
  it("orders 7 nodes, separates eaten vs active, handles states, fallbacks, and water copy", () => {
    const targets = { kcal: 2000, protein: 150, carbs: 200, fat: 70 }, consumed = { kcal: 1200, protein: 90, carbs: 80, fat: 30 };
    const ROW: DailyHealthRow = {
      local_date: "2026-09-30", steps: 8012, active_kcal: 412, sleep_minutes: 444, body_mass_kg: null,
      sources: [], resting_heart_rate: null, hrv_sdnn: null, readiness_score: 82, provenance: {},
    };
    const ready = (row: DailyHealthRow | null): OrbitBody => ({ capability: "enabled", loading: false, row, offline: false, fetchedAt: null });
    const node = (body: OrbitBody | undefined, key: string, water = { cups: 3, goal: 8 }) =>
      orbitNodes({ targets, consumed, water, body }).find((n) => n.key === key)!;
    expect(ORBIT_KEYS).toEqual(["calories", "carbs", "protein", "fat", "water", "activity", "recovery"]);
    expect(orbitNodes({ targets, consumed, water: undefined, body: undefined }).map((n) => n.key)).toEqual(ORBIT_KEYS);
    expect(node(ready(ROW), "calories")).toMatchObject({ name: "Calories eaten", label: "Eaten", amount: "1,200 kcal" });
    expect(node(ready(ROW), "activity")).toMatchObject({ name: "Active burn", label: "Active", amount: "412 kcal" });
    expect([nutrientBalance(1200, 2000), nutrientBalance(2250, 2000)]).toEqual([{ remaining: 800, over: 0 }, { remaining: 0, over: 250 }]);
    expect(node(undefined, "fat").progress).toBeCloseTo(30 / 70);
    expect(orbitNodes({ targets, consumed: { ...consumed, kcal: 2250 }, water: undefined, body: undefined })[0])
      .toMatchObject({ over: true, spoken: "Calories eaten: 2,250 of 2,000 kcal, 250 kcal over" });
    expect(node(undefined, "activity").state).toBe("loading");
    expect(node({ ...ready(null), capability: "unknown" }, "activity").amount).toBe("…");
    expect(node({ ...ready(null), loading: true }, "recovery").state).toBe("loading");
    expect(node({ ...ready(null), capability: "disabled" }, "activity")).toMatchObject({ state: "off", amount: "Off" });
    expect(node(ready({ ...ROW, active_kcal: null, steps: null }), "activity")).toMatchObject({ state: "empty", amount: "—" });
    expect(node(ready({ ...ROW, active_kcal: null }), "activity")).toMatchObject({ label: "Steps", amount: "8,012" });
    expect(node(ready(ROW), "recovery")).toMatchObject({ label: "Sleep", amount: "7h 24m" });
    expect(node(ready({ ...ROW, sleep_minutes: null }), "recovery")).toMatchObject({ label: "Readiness", amount: "82" });
    expect(sleepAmount(45)).toBe("45m");
    expect(orbitNodes({ targets, consumed, water: undefined, body: undefined })[4]).toMatchObject({ state: "loading", amount: "…" });
    expect(node(undefined, "water")).toMatchObject({ amount: "3 cups", spoken: "Water: 3 of 8 cups" });
    expect(node(undefined, "water", { cups: 1, goal: 0 }).spoken).toBe("Water: 1 cup");
  });
});

describe("menuShift and swipeDetents", () => {
  it("keeps DayTypeMenu inside gutters and applies sticky detents on meal-card swipe", () => {
    for (const width of [320, 375, 390]) {
      const anchorRight = width - 16 - 118, menu = Math.min(256, width - 32);
      const shift = menuShift(anchorRight, menu, width);
      expect(anchorRight + shift - menu).toBeGreaterThanOrEqual(16);
      expect(anchorRight + shift).toBeLessThanOrEqual(width - 16);
    }
    expect([menuShift(400, 256, 430), menuShift(425, 256, 430)]).toEqual([0, -11]);
    expect([swipeTravel(50, 360), swipeTravel(CLEAR_AT, 360), swipeTravel(2000, 360)]).toEqual([50, CLEAR_AT, 360]);
    expect(swipeTravel(CLEAR_AT + 30, 360) - CLEAR_AT).toBeLessThan(8);
    const atDelete = [...Array(400).keys()].find((d) => swipeTravel(d, 360) >= DELETE_AT)!;
    expect(swipeTravel(atDelete + 40, 360) - DELETE_AT).toBeLessThan(12);
    expect([0, 79, 80, 188, 189, 260, 261].map((d) => swipeStage(d, 300))).toEqual([0, 0, 1, 1, 2, 2, 3]);
    expect([0, 40, 120, 400].map(trayStrength)).toEqual([
      { clear: 0, del: 0 }, { clear: 0.5, del: 0 }, { clear: 1, del: 0.5 }, { clear: 1, del: 1 },
    ]);
  });
});
