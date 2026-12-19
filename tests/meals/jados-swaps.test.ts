// JADOS Lane C: swaps, substitutions, day-level calorie scale (JC-003), and pinned plates.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { livePool, type OpenWorldInputs } from "@/lib/meals/open-world";
import { isUntimed, occasionAt } from "@/lib/meals/occasion";
import { rankPinnedPlates } from "@/lib/meals/plate";
import { scaleComponents } from "@/lib/scaling";
import { recentSwapAlternatives, swapAlternatives } from "@/lib/today/swap-alternatives";
import type { FoodComponent } from "@/lib/types";
import { closedEligible, FIXED_COMPUTED_AT, openInputsFor, slotsFor } from "@/scripts/ranking/jados-core";
import { PANTRY, pantryFood } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches } from "@/tests/fixtures/jados-ranking/oracle";
import { cohortById, pantryRefs, verifiedSet } from "./_fixtures";
import { nameFamily } from "./_helpers";
const SLOT = slotsFor(4)[1], BF = PANTRY.filter((f) => ["chicken", "rice", "broccoli"].includes(f.id));
const BM = Object.fromEntries(BF.map((f) => [f.id, f]));
const items = [{ food_ref_id: "ref-chicken", grams: 150 }, { food_ref_id: "ref-rice", grams: 200 },
  { food_ref_id: "ref-broccoli", grams: 100 }];
const savedBowl = (kcal: number, mealItems = items) => swapAlternatives({ slot: SLOT.id,
  target: { kcal, protein: 45, carbs: 50, fat: 12 }, foods: BM, refs: pantryRefs(BF),
  savedMeals: [{ id: "bowl", name: "Chicken rice bowl", items: mealItems }], evidence: undefined })
  .find((e) => e.id === "saved:bowl");
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.parse(FIXED_COMPUTED_AT) + 86_400_000); });
afterEach(() => vi.useRealTimers());
describe("JADOS swaps, calorie scale (JC-003), and pinned plates", () => {
  it("checks open swaps across 5 cohorts, local Avoid, missing evidence, saved meals, and scaling", () => {
    for (const id of ["vegan", "gluten", "pescatarian-gluten-peanut", "vegetarian-treenut-shellfish", "open-control"]) {
      const rules = cohortById(id), open = openInputsFor(rules), pool = livePool(open, {}); let rows = 0;
      for (let d = 0; d < 14; d++) for (const row of swapAlternatives({ slot: SLOT.id, target: SLOT.target, foods: {},
        clock: SLOT.clock, date: `2026-12-${String(2 + d).padStart(2, "0")}`,
        eligible: verifiedSet([], { flags: rules.flags, open }), evidence: open.evidence })) {
        rows += 1; for (const fid of row.foodIds) expect(pool[fid]).toBeDefined();
        expect(breaches(rules.oracle, row.components.map((p) => p.name))).toEqual([]);
      }
      expect(rows).toBeGreaterThan(14);
    }
    const open = openInputsFor(cohortById("open-control")), eligible = verifiedSet([], { open });
    const base = { slot: SLOT.id, target: SLOT.target, clock: SLOT.clock, date: "2026-12-03", eligible, evidence: open.evidence };
    const anchor = swapAlternatives({ ...base, foods: {} })[0].components.find((p) => p.role === "protein")!.name;
    const mark: Food = { ...pantryFood("local-avoid", anchor, "protein", [20, 0, 5]), status: "avoid" };
    const after = swapAlternatives({ ...base, foods: { [mark.id]: mark } });
    expect([after.length > 0, after.every((r) => !r.components.map((p) => nameFamily(p.name)).includes(nameFamily(anchor))),
      swapAlternatives({ ...base, foods: {}, evidence: null })]).toEqual([true, true, []]);
    const sh = closedEligible(cohortById("shellfish"), PANTRY).eligible;
    expect([swapAlternatives({ slot: SLOT.id, target: { kcal: 600, protein: 45, carbs: 60, fat: 15 },
      foods: Object.fromEntries(sh.map((f) => [f.id, f])), refs: pantryRefs(sh),
      savedMeals: [{ id: "shrimp", name: "Shrimp rice bowl",
        items: [{ food_ref_id: "ref-shrimp", grams: 150 }, { food_ref_id: "ref-rice", grams: 200 }] }], evidence: undefined })
      .find((r) => r.id === "saved:shrimp"), sh.map((f) => f.id).includes("shrimp")]).toEqual([undefined, false]);
    const targets = [500, 600, 700], rows = targets.map((k) => savedBowl(k)!);
    const riceQ = rows.map((r) => r.components.find((p) => p.name === "Rice, white, cooked")!.qty);
    expect([rows.map((r) => r.components.find((p) => p.role === "protein")!.qty),
      rows[2].components.find((p) => p.role === "protein")!.macros.protein,
      riceQ[0] < riceQ[1] && riceQ[1] < riceQ[2],
      rows.every((r, i) => Math.abs(r.macros.kcal - targets[i]) <= targets[i] * 0.1)])
      .toEqual([[150, 150, 150], rows[0].components.find((p) => p.role === "protein")!.macros.protein, true, true]);
    const target = { kcal: 500, protein: 45, carbs: 50, fat: 12 }, shared = { target, foods: BM, refs: pantryRefs(BF) };
    const light = { id: "light", name: "Light chicken rice", items: [{ food_ref_id: "ref-chicken", grams: 60 },
      { food_ref_id: "ref-rice", grams: 300 }] }, bowl = { id: "bowl", name: "Chicken rice bowl", items };
    const ranked = swapAlternatives({ ...shared, slot: SLOT.id, savedMeals: [light, bowl],
      savedSlots: { light: SLOT.id }, evidence: undefined }), si = ranked.findIndex((r) => r.id === "saved:light");
    const cOnly = [{ food_ref_id: "ref-chicken", grams: 150 }];
    expect([ranked[0].id, si, ranked.some((r) => r.source === "Your foods"), ranked[si].macros.protein < target.protein * 0.9,
      recentSwapAlternatives({ ...shared, recent: [light, bowl] }).map((r) => r.id),
      recentSwapAlternatives({ ...shared, recent: [light, bowl], limit: 1 }).map((r) => r.id),
      savedBowl(250), savedBowl(1200), savedBowl(240, cOnly)?.components[0].qty, savedBowl(500, cOnly)])
      .toEqual(["saved:bowl", ranked.length - 1, true, true, ["logged:bowl", "logged:light"], ["logged:bowl"],
        undefined, undefined, 150, undefined]);
    const parts: FoodComponent[] = [
      { name: "Chicken breast", qty: 150, unit: "g", role: "protein", macros: { kcal: 248, protein: 46.5, carbs: 0, fat: 5.4 } },
      { name: "Rice, white, cooked", qty: 200, unit: "g", role: "carb", macros: { kcal: 230, protein: 5.4, carbs: 56, fat: 0.6 } },
      { name: "Olive oil", qty: 10, unit: "g", role: "fat", macros: { kcal: 88, protein: 0, carbs: 0, fat: 10 } }];
    for (const f of [0.6, 0.85, 1.2, 1.6]) {
      const sc = scaleComponents(parts, f); expect([sc[0], sc[1].qty !== parts[1].qty]).toEqual([parts[0], true]);
    }
  });
  it.each([["vegan", /^tofu/i], ["gluten", /^chicken breast/i], ["pescatarian-gluten-peanut", /^cod\b/i],
    ["vegetarian-treenut-shellfish", /^lentils/i]] as const)("pinned %s plates use admitted pool only", (id, pin) => {
    const rules = cohortById(id), open = openInputsFor(rules), occ = occasionAt(SLOT.clock, { slot: SLOT.id });
    const closed = Object.fromEntries(closedEligible(rules, PANTRY).eligible.map((f) => [f.id, f])); let plates = 0;
    for (const [pool, w] of [[closed, undefined], [livePool(open, {}), open]] as [Record<string, Food>,
      OpenWorldInputs | undefined][]) {
      const pinned = Object.values(pool).find((f) => pin.test(f.name))!;
      expect(pinned, `${id}: an admitted ${pin} exists`).toBeDefined();
      for (let d = 0; d < 14; d++) for (const p of rankPinnedPlates({ date: `2026-12-${String(2 + d).padStart(2, "0")}`,
        slot: SLOT.id, occasion: occ, untimed: isUntimed(occ, SLOT.clock), target: SLOT.target, foods: pool,
        ...(w ? { evidence: w.evidence, taste: w.taste, open: w.ranking } : {}) }, [pinned]).plates) {
        plates += 1; const ids = p.rows.map((r) => r.food.id);
        expect([ids.includes(pinned.id), ids.every((fid) => pool[fid] !== undefined),
          breaches(rules.oracle, p.components.map((part) => part.name))]).toEqual([true, true, []]);
      }
    }
    expect(plates).toBeGreaterThan(0);
  });
});
