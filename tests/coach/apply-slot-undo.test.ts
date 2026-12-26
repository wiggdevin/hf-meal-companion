/** Slot item/meal apply & undo invert only their own change, fail closed on bad data, and stop on account switch. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { noteRulesToken } from "@/lib/foods/rules-epoch";
import { componentsForSlot } from "@/lib/plan/slot-override";
import type { FoodComponent, SlotId, SlotOverride } from "@/lib/types";
import { AccountChanged, bindAccount } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";
import { STAMP } from "./fixtures/rules-stamp";

type Slot = { planned: FoodComponent[]; override: SlotOverride | null };
type Edit = { components?: FoodComponent[] | null; planned: FoodComponent[]; title?: string | null };
const fake = vi.hoisted(() => ({ slots: new Map<string, unknown>(), saveMealEdit: vi.fn() }));
const key = (date: string, slot: string) => `${date}/${slot}`;
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/eligible-client", async (orig) => ({ ...(await orig<object>()),
  ...(await import("./fixtures/rules-stamp")).allVerified }));
vi.mock("@/lib/foods/rule-marks", async (orig) => (await import("./fixtures/rules-stamp")).everyLineClear(orig as never));
vi.mock("@/lib/recipes/accepted-client", async () => (await import("./fixtures/rules-stamp")).noPlannedRecipe);
vi.mock("@/lib/plan-day-client", () => ({ saveMealEdit: fake.saveMealEdit }));
vi.mock("@/lib/coach/apply-shared", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/apply-shared")>()),
  slotContext: (date: string, slot: SlotId) => {
    const state = fake.slots.get(key(date, slot)) as Slot | undefined;
    if (!state) return null;
    const previous = state.override ? structuredClone(state.override) : null;
    return { baseMealId: "breakfast", planned: state.planned,
      components: componentsForSlot(state.planned, previous ?? undefined), previous };
  },
}));
import { applySetSlotMeal, applySlot, undoSlot } from "@/lib/coach/apply-slot";

const DATE = "2026-09-16";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const comp = (name: string, qty: number, unit: FoodComponent["unit"], role: FoodComponent["role"],
  kcal: number, protein: number, carbs: number, fat: number): FoodComponent =>
  ({ name, qty, unit, role, macros: { kcal, protein, carbs, fat } });
const chicken = comp("Chicken breast", 100, "g", "protein", 165, 31, 0, 3.6);
const rice = comp("White rice", 100, "g", "carb", 130, 2.7, 28, 0.3);
const oil = comp("Olive oil", 1, "tbsp", "fat", 119, 0, 0, 13.5);
const gr = (over: Partial<GroundedActionItem> = {}): GroundedActionItem => ({ name: "Banana", grams: 120,
  foodRefId: "ref-banana", catalogFoodRevisionId: 1, kcalPer100g: 89, proteinPer100g: 1.1, carbsPer100g: 22.8,
  fatPer100g: 0.3, verdict: "allowed", ...over });
type SlotAction = Parameters<typeof applySlot>[0];
const addB = (over: Partial<GroundedActionItem> = {}): SlotAction =>
  ({ actionId: "a-add", kind: "add_slot_item", date: DATE, slot: "meal-2", item: gr(over), flagged: [] }) as SlotAction;
const setI = (name: string, grams: number, extra: Record<string, unknown> = {}): SlotAction => ({
  ...gr({ name, grams, kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 }),
  actionId: `a-set-${name}-${grams}`, kind: "set_slot_item", date: DATE, slot: "meal-2", name, grams, flagged: [], ...extra,
}) as unknown as SlotAction;
const remR = (): SlotAction =>
  ({ actionId: "a-rem", kind: "remove_slot_item", date: DATE, slot: "meal-2", name: "rice", flagged: [] }) as unknown as SlotAction;
const setMeal = (items: GroundedActionItem[], dates = [DATE], title = "Jerky plate", extra: Record<string, unknown> = {}) =>
  applySetSlotMeal({ actionId: "a-meal", kind: "set_slot_meal", from: dates[0], dates, slot: "meal-2",
    title, items, flagged: [], ...extra } as unknown as Extract<CoachAction, { kind: "set_slot_meal" }>,
  { tz: "UTC", now: new Date(`${DATE}T08:00:00Z`), ...(extra.rules ? { rules: extra.rules as typeof STAMP } : {}) });
const slotState = () => fake.slots.get(key(DATE, "meal-2")) as Slot;
const resetSlot = (planned = [chicken, rice, oil]) => fake.slots.set(key(DATE, "meal-2"), { planned, override: null });
const current = () => componentsForSlot(slotState().planned, slotState().override ?? undefined);
const names = () => current().map((c) => `${c.name}:${c.qty}`);
const apply = async (action: SlotAction) => {
  const res = await applySlot(action);
  if (res.status !== "applied") throw new Error(`expected applied, got ${res.reason}`);
  return res.token as Parameters<typeof undoSlot>[0];
};
let owner = "";

beforeEach(async () => {
  owner = (await resetTestAccount()).userId; noteRulesToken(STAMP, owner); fake.slots.clear();
  for (const d of [DATE, "2026-09-17", "2026-09-18"]) {
    fake.slots.set(key(d, "meal-2"), { planned: [chicken, rice, oil], override: null });
    fake.slots.set(key(d, "meal-1"), { planned: [], override: null });
  }
  fake.saveMealEdit.mockReset().mockImplementation(async (date: string, slot: string, baseMealId: string | null, e: Edit) => {
    const state = fake.slots.get(key(date, slot)) as Slot;
    const ov: SlotOverride = state.override
      ? { ...state.override, baseMealId } : { baseMealId, components: e.planned, followPlan: true };
    if (e.components === null) { ov.components = e.planned; ov.followPlan = true; }
    else if (e.components !== undefined) { ov.components = e.components; delete ov.followPlan; }
    if (e.components === null || e.title === null) delete ov.title; else if (e.title !== undefined) ov.title = e.title;
    state.override = ov.followPlan && ov.title === undefined ? null : ov;
    return { date };
  });
});

describe("apply-slot undo, identity, validation & account switch", () => {
  it("inverts only its own add/remove/set/meal edit and returns to plan when back at baseline", async () => {
    const tAdd = await apply(addB()); await apply(setI("chicken", 250)); await undoSlot(tAdd);
    expect(names()).toEqual(["Chicken breast:250", "White rice:100", "Olive oil:1"]);
    resetSlot(); const tRem = await apply(remR()); await apply(addB()); await undoSlot(tRem);
    expect(names()).toEqual(["Chicken breast:100", "White rice:100", "Olive oil:1", "Banana:120"]);
    resetSlot(); const tSet = await apply(setI("chicken", 250)); await apply(addB()); await undoSlot(tSet);
    expect([current()[0], names()]).toEqual([chicken, ["Chicken breast:100", "White rice:100", "Olive oil:1", "Banana:120"]]);
    resetSlot(); await undoSlot(await apply(addB())); expect(slotState().override).toBeNull();
    const tA = await apply(addB()); const tB = await apply(setI("chicken", 250));
    await undoSlot(tB); await undoSlot(tA); expect(slotState().override).toBeNull();
    const tRef = await apply(setI("chicken", 250)); await apply(setI("chicken", 300));
    await expect(undoSlot(tRef)).rejects.toThrow(/changed since/i); expect(names()[0]).toBe("Chicken breast:300");

    resetSlot();
    const r1 = await setMeal([gr({ name: "Beef jerky", grams: 40 })]);
    if (r1.status !== "applied") throw new Error("expected applied");
    await undoSlot(r1.token as Parameters<typeof undoSlot>[0]);
    expect([slotState().override, names()]).toEqual([null, ["Chicken breast:100", "White rice:100", "Olive oil:1"]]);
    const r2 = await setMeal([gr({ name: "Beef jerky", grams: 40 })]);
    if (r2.status !== "applied") throw new Error("expected applied");
    await apply(addB()); await expect(undoSlot(r2.token as Parameters<typeof undoSlot>[0])).rejects.toThrow();
    expect(names()).toEqual(["Beef jerky:40", "Banana:120"]);
  });

  it("keeps line nutrition/foodKey, refuses tbsp/bad grams/sparse nutrition, and stops on switch", async () => {
    await apply(setI("chicken", 200, { kcalPer100g: 365, proteinPer100g: 7, carbsPer100g: 80, fatPer100g: 1 }));
    expect(current()[0]).toEqual({ ...chicken, qty: 200, macros: { kcal: 330, protein: 62, carbs: 0, fat: 7.2 } });
    const keyed = { ...rice, foodKey: "food:rice-cooked" }; resetSlot([chicken, keyed, oil]);
    await apply(setI("rice", 150, { kcalPer100g: 365 }));
    expect(current()[1]).toEqual({ ...keyed, qty: 150, macros: { kcal: 195, protein: 4.1, carbs: 42, fat: 0.5 } });
    expect(await applySlot(setI("olive oil", 20, { kcalPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 100 })))
      .toMatchObject({ status: "failed",
        reason: "Olive oil is measured in tbsp, not grams, so I left it as it is. Change its amount on the meal card." });
    expect(names()[2]).toBe("Olive oil:1");
    await apply(setI("chicken", 250, { proteinPer100g: null, fatPer100g: null })); expect(names()[0]).toBe("Chicken breast:250");
    await apply(setI("chicken", 2000)); expect(names()[0]).toBe("Chicken breast:2000");

    resetSlot();
    for (const g of [-50, 0, Number.NaN, Number.POSITIVE_INFINITY, 2001]) {
      expect(await applySlot(setI("chicken", g))).toMatchObject({ status: "failed", reason: expect.stringMatching(/needs an amount/) });
      expect((await applySlot(addB({ grams: g }))).status).toBe("failed");
      expect((await setMeal([gr({ name: "Beef jerky", grams: g })])).status).toBe("failed");
      expect(slotState().override).toBeNull();
    }
    const sparse = { proteinPer100g: null, fatPer100g: null };
    expect(await applySlot(addB(sparse))).toMatchObject({ status: "failed", reason: expect.stringMatching(/incomplete nutrition/) });
    expect((await setMeal([gr({ name: "Mystery jerky", grams: 40, ...sparse })], [DATE], "Sparse plate")).status).toBe("failed");
    expect(slotState().override).toBeNull();

    const dates = [DATE, "2026-09-17", "2026-09-18"];
    fake.saveMealEdit.mockClear().mockImplementationOnce(async () => { bindAccount(B); }).mockResolvedValue(undefined);
    await expect(setMeal([gr({ name: "Chicken breast", grams: 150 })], dates, "Chicken", { slot: "meal-1", rules: STAMP }))
      .rejects.toBeInstanceOf(AccountChanged);
    expect(fake.saveMealEdit).toHaveBeenCalledTimes(1);
    bindAccount(owner);
    fake.saveMealEdit.mockClear().mockImplementationOnce(async () => { bindAccount(B); }).mockResolvedValue(undefined);
    await expect(undoSlot({ kind: "set_slot_meal",
      dates: dates.map((date) => ({ date, slot: "meal-1" as const, baseMealId: null, planned: [], previous: null })) }, { now: new Date(`${DATE}T08:00:00Z`) }))
      .rejects.toBeInstanceOf(AccountChanged);
    expect(fake.saveMealEdit).toHaveBeenCalledTimes(1);
  });
});
