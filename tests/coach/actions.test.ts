import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import CoachActionCard, { actionFlaggedCopy, actionMacroStrip, actionTitle, actionUndoLabel,
  type CoachActionStatus } from "@/components/CoachActionCard";
import { ALREADY_UNDONE_COPY, actionCardNotes } from "@/components/coach/action-notes";
import { assertSupported } from "@/lib/ai/json-schema";
import { ACTION_KINDS, claimsAction, coachActionSchema, coachActionWireSchema, coachActionWireSchemaFor,
  deriveMealTitle, flatCoachActionSchema, groundActions, groundedCoachActionSchema, providerActionSchema,
  type CoachAction, type CoachActionInput } from "@/lib/coach/actions";
import { usualServing } from "@/lib/coach/actions/ground-kit";
import { ACTION_PROMPTS } from "@/lib/coach/actions/prompts";
import type { FoodHit } from "@/lib/coach/executors";
import { turnStepWireSchema } from "@/lib/coach/wire";
import { actionLine } from "@/lib/coach/history";
import { buildSystemPrompt, SHOPPING_LOOKUP_PROMPT } from "@/lib/coach/prompt";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

const AID = "3f1b1a2c-0000-4000-8000-0000000000a1";
const ENTRY = "3f1b1a2c-0000-4000-8000-0000000000e1";
const D = "2026-09-16";
const TODAY = "2026-09-19";
const SHOP_DAY = "2026-10-02";
const REF = (c: string) => `3f1b1a2c-0000-4000-8000-0000000000${c}`;
const hit = (ref: string, name: string, kcal: number, p: number, c: number, f: number,
  extra: Partial<FoodHit> = {}): FoodHit => ({ foodRefId: REF(ref), name, brand: null, kcalPer100g: kcal,
  proteinPer100g: p, carbsPer100g: c, fatPer100g: f, prefStatus: "eats", portionGrams: null,
  catalogFoodRevisionId: 7, ...extra });
const makePorts = (fn: (q: string) => FoodHit[], id = () => AID) => ({
  searchFoods: vi.fn(async (_u: string, q: string) => fn(q)), newActionId: id,
  knownEntries: async () => new Map([[ENTRY, "eggs at 09:00"]]),
});
const g = (inputs: CoachActionInput | CoachActionInput[], fn: (q: string) => FoodHit[],
  profile = TEST_PROFILE, id?: () => string) =>
  groundActions("u1", Array.isArray(inputs) ? inputs : [inputs], profile, makePorts(fn, id));
const lm = (slot: string, items: unknown[], extra: Record<string, unknown> = {}, date = D) =>
  ({ kind: "log_meal", date, slot, items, ...extra });
const sm = (slot: string, items: unknown[], extra: Record<string, unknown> = {}, date?: string) =>
  ({ kind: "set_slot_meal", ...(date ? { date } : {}), slot, items, ...extra });
const chicken = { name: "chicken", grams: 150, foodRefId: "33333333-3333-4333-8333-333333333333",
  catalogFoodRevisionId: 77, kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6,
  verdict: "allowed" as const };
const cardHtml = (action: CoachAction, status: CoachActionStatus, canUndo: boolean, reason?: string) =>
  renderToStaticMarkup(createElement(CoachActionCard, { action, status, canUndo, reason, onRetry: () => {}, onUndo: () => {} }));

describe("claimsAction, kinds, schemas & wire", () => {
  it("classifies action claims, keeps kind order, and checks Gemini schema safety", () => {
    for (const [reply, want] of [
      ["Logged 150g rice for meal 1.", true], ["I've logged", true], ["I have logged", true],
      ["Added rice to meal 2.", true], ["Removed rice from meal 2.", true], ["Moved dinner to 7:30.", true],
      ["Updated slot meal-3.", true], ["Set meal 2 to 150g rice.", true], ["Changed the meal-2 slot.", true], ["Corrected the chicken to 200 g.", true], ["I've corrected your lunch.", true], ["I corrected my answer: yogurt has protein.", false],
      ["Set a reminder", false], ["Changed my mind", false], ["Your meal 1 target is ready.", false],
    ] as const) expect(claimsAction(reply)).toBe(want);
    expect([...ACTION_KINDS]).toEqual([
      "log_meal", "add_slot_item", "remove_slot_item", "set_slot_item", "move_slot", "add_to_avoid",
      "remove_from_avoid", "set_slot_meal", "delete_entry", "move_entry", "save_recipe", "shift_schedule",
      "log_water", "log_weight", "update_profile", "set_targets", "add_to_eats", "remove_from_eats",
      "add_to_shopping_list", "skip_slot", "restore_slot", "set_shopping_focus", "log_gut", "move_workout", "change_exercises", "log_workout", "correct_amount",
      "mark_eaten", "mark_not_eaten", "set_meal_times", "plan_meals", "set_reminder", "delete_reminder", "set_meal_count", "note_meal", "change_shopping_list", "build_shopping_list", "change_kitchen", "set_day_type", "remove_logged_food", "routine_change", "change_runs",
    ]);
    for (const s of [flatCoachActionSchema, providerActionSchema, coachActionWireSchema]) {
      expect(() => assertSupported(s)).not.toThrow();
    }
  });

  it("enforces gram, slot, uuid, weekday, title, legacy replay, wire, and profile bounds", () => {
    for (const bad of [
      lm("meal-1", [{ name: "steak", grams: 0 }]),
      { kind: "set_slot_item", date: D, slot: "meal-2", name: "rice", grams: 0 },
      lm("meal-1", [{ name: "eggs", grams: 150 }], { at: "9am" }), sm("snack", [{ name: "eggs", grams: 150 }], {}, D),
      { kind: "delete_entry", entryId: "the eggs one" },
      lm("snack", [{ name: "pasta", grams: 350 }], { title: " \u0000\n " }, "2026-09-20"),
      ...[-1, 2000.1].map((gr) => lm("meal-1", [{ name: "steak", grams: gr }])),
      ...[{ heightCm: 49.9 }, { weightKg: 400.1 }, { birthYear: 1899 }, { bodyFatPct: 70.1 }, { trainingWeekdays: [7] }]
        .map((f) => ({ kind: "update_profile", ...f })),
    ]) expect(coachActionSchema.safeParse(bad).success).toBe(false);
    for (const v of [-1, 2000.1]) {
      expect(coachActionWireSchema.safeParse({ kind: "set_slot_item", date: D, slot: "meal-1", name: "steak", grams: v }).success)
        .toBe(false);
    }
    expect(coachActionWireSchema.safeParse(lm("meal-1", [{ name: "steak", grams: 170 }])).success).toBe(true);
    expect(coachActionWireSchema.safeParse(lm("meal-1", [{ name: "steak", grams: 0 }])).data).toMatchObject({ kind: "log_meal", items: [{ name: "steak" }] });
    expect(coachActionSchema.safeParse(lm("snack", [{ name: "eggs", grams: 150 }], { at: "09:00" })).success).toBe(true);

    const range = sm("meal-1", [{ name: "oatmeal", grams: 234 }], { from: "2026-09-20", through: "2026-10-03",
      title: "Oatmeal with blueberries" });
    expect(coachActionSchema.safeParse({ ...range, weekdays: [0, 1, 6] }).success).toBe(true);
    for (const wd of [[7], [-1]]) expect(coachActionSchema.safeParse({ ...range, weekdays: wd }).success).toBe(false);
    const canon = coachActionSchema.parse(sm("meal-1", [{ name: "eggs", grams: 200 }],
      { title: "  Sourdough\u0007   toast, bacon & eggs  " }, "2026-09-20"));
    expect(canon).toMatchObject({ kind: "set_slot_meal", from: "2026-09-20", through: "2026-09-20",
      title: "Sourdough toast, bacon & eggs" });
    expect(canon).not.toHaveProperty("dates");
    const logBase = lm("snack", [{ name: "spaghetti bolognese", grams: 350 }], {}, "2026-09-20");
    const long = coachActionSchema.parse({ ...logBase, title: "x".repeat(41) });
    expect(long.kind === "log_meal" && long.title).toBe("x".repeat(40));
    expect(coachActionSchema.parse({ ...logBase, title: "  Spaghetti   bolognese " }))
      .toMatchObject({ kind: "log_meal", title: "Spaghetti bolognese" });
    expect(coachActionSchema.parse(sm("meal-1", [{ name: "sourdough toast", grams: 76 }, { name: "bacon", grams: 24 },
      { name: "eggs", grams: 200 }], {}, "2026-09-20"))).not.toHaveProperty("title");
    expect(coachActionSchema.parse(logBase)).not.toHaveProperty("title");
    expect(groundedCoachActionSchema.parse({ actionId: AID, flagged: [], ...sm("meal-1",
      [{ ...hit("11", "eggs", 410, 33, 30, 16), grams: 200, verdict: "allowed" }], {}, "2026-09-20") }))
      .toMatchObject({ from: "2026-09-20", through: "2026-09-20", dates: ["2026-09-20"], title: "Eggs" });
    expect([deriveMealTitle([]), deriveMealTitle([{ name: "meal" }])]).toEqual([null, null]);

    const slot = sm("meal-2", [{ name: "beef jerky", grams: 40 }], {}, D);
    expect(coachActionWireSchema.safeParse({ ...slot, title: "Beef jerky" }).success).toBe(true);
    expect(coachActionWireSchema.safeParse(slot).success).toBe(false);
    expect(coachActionWireSchema.safeParse({ ...slot, title: " \u0000 " }).success).toBe(false);
    expect(coachActionSchema.parse(slot)).toMatchObject({ from: D });
    expect(coachActionWireSchema.parse(lm("snack", [{ name: "beef jerky", grams: 40 }]))).not.toHaveProperty("title");
    const req = (z.toJSONSchema(providerActionSchema).required ?? []) as string[];
    expect(req).toEqual(expect.arrayContaining(["from", "through", "weekdays", "title"]));
    expect(req).not.toContain("dates");
    expect(coachActionWireSchema.parse(sm("meal-1", [{ name: "eggs", grams: 200 }], { from: "2026-09-20",
      through: "2026-09-22", weekdays: [1, 2], dates: ["2099-01-01"], title: "Eggs" }))).not.toHaveProperty("dates");
    expect(coachActionWireSchema.safeParse({ kind: "delete_entry", entryId: ENTRY }).success).toBe(true);

    for (const [good, bad] of [
      [{ kind: "shift_schedule", date: TODAY, minutes: 30, scope: "remaining" },
        { kind: "shift_schedule", date: TODAY, minutes: 0, scope: "remaining" }],
      [{ kind: "log_water", date: TODAY, ml: 480 }, { kind: "log_water", date: TODAY, ml: 0 }],
      [{ kind: "log_weight", date: TODAY, kg: 58.1 }, { kind: "log_weight", date: TODAY, kg: 19.9 }],
      [{ kind: "update_profile", heightCm: 165, activityLevel: "moderate" }, { kind: "update_profile" }],
      [{ kind: "set_targets", dayType: "training", kcal: 2300 }, { kind: "set_targets", dayType: "training" }],
      [{ kind: "add_to_eats", name: "salmon" }, { kind: "add_to_eats", name: "" }],
      [{ kind: "remove_from_eats", name: "salmon" }, { kind: "remove_from_eats", name: "" }],
    ]) {
      expect(coachActionSchema.safeParse(good).success).toBe(true);
      expect(coachActionSchema.safeParse(bad).success).toBe(false);
      const wire = coachActionWireSchema.safeParse(good);
      expect(wire.success && wire.data).toEqual(good);
    }
  });
});

describe("groundActions, act-not-ask & shopping", () => {
  const jerky = hit("11", "beef jerky", 410, 33, 30, 16, { prefStatus: null, portionGrams: 28,
    allergenTags: null, category: null, portionLabel: "1 piece" } as Partial<FoodHit>);
  const seed: Record<string, FoodHit> = {
    chicken: hit("01", "Chicken breast, roasted", 165, 31, 0, 3.6), rice: hit("02", "Rice, white, cooked", 130, 2.7, 28, 0.3),
    oatmeal: hit("03", "Oatmeal, cooked", 71, 2.5, 12, 1.5), blueberries: hit("04", "Blueberries, raw", 57, 0.7, 14, 0.3),
  };
  const seedFind = (q: string) => { const k = Object.keys(seed).find((n) => q.toLowerCase().includes(n)); return k ? [seed[k]] : []; };

  it("grounds batches, flags blocked items, blocks branded clearance, and verifies entries/recipes", async () => {
    const steak = hit("b1", "steak", 250, 26, 0, 17, { catalogFoodRevisionId: 41 });
    const cheese = hit("c1", "cheese", 402, 25, 1.3, 33,
      { catalogFoodRevisionId: 52, prefStatus: null, allergenTags: ["dairy"], category: null });
    const rice = hit("b2", "rice", 130, 2.7, 28, 0.3, { catalogFoodRevisionId: 42 });
    expect(await g(lm("meal-1", [{ name: "steak", grams: 170 }, { name: "unicorn egg", grams: 150 }]) as CoachActionInput,
      (n) => n === "steak" ? [steak] : []))
      .toEqual({ actions: [], clarifications: ['I could not find "unicorn egg" — what should I log it as?'] });
    expect((await g({ kind: "add_slot_item", date: D, slot: "meal-2", item: { name: "cheese", grams: 30 } },
      () => [cheese])).actions[0]).toMatchObject({ actionId: AID, kind: "add_slot_item", flagged: ["cheese"],
      item: { name: "cheese", grams: 30, foodRefId: REF("c1"), catalogFoodRevisionId: 52,
        kcalPer100g: 402, proteinPer100g: 25, carbsPer100g: 1.3, fatPer100g: 33, verdict: "blocked" } });
    const mix = await g([{ kind: "add_slot_item", date: D, slot: "meal-2", item: { name: "rice", grams: 150 } },
      { kind: "add_slot_item", date: D, slot: "meal-2", item: { name: "unicorn egg", grams: 100 } }],
    (n) => n === "rice" ? [rice] : []);
    expect([mix.actions.length, mix.clarifications])
      .toEqual([1, ['I could not find "unicorn egg" — what should I log it as?']]);
    expect(mix.actions[0]).toMatchObject({ kind: "add_slot_item", item: { name: "rice" } });

    const branded = hit("d1", "Chicken breast", 165, 31, 0, 3.6, { brand: "Acme Farms", prefStatus: null });
    const br = await g(lm("meal-1", [{ name: "Chicken breast", grams: 150 }]) as CoachActionInput,
      () => [branded], { ...TEST_PROFILE, avoid_allergens: ["dairy"] });
    expect((br.actions[0] as { items: { verdict: string }[] }).items[0].verdict).toBe("unverified");

    const wm = await g({ kind: "add_to_avoid", name: "watermelon" }, () => [{ ...jerky, name: "watermelon", foodRefId: REF("22") }]);
    expect([wm.clarifications, wm.actions[0]]).toMatchObject([[], { kind: "add_to_avoid", name: "watermelon", foodRefId: REF("22") }]);
    const miss = await g({ kind: "add_to_avoid", name: "zzzz" }, () => []);
    expect(miss.actions).toEqual([]); expect(miss.clarifications[0]).toContain("zzzz");
    const flagged = await g(sm("meal-2", [{ name: "beef jerky", grams: 40 }, { name: "Chobani yogurt", grams: 150 }], {}, D) as
      CoachActionInput, (q) => q.toLowerCase().includes("chobani")
      ? [{ ...jerky, name: "Chobani yogurt", foodRefId: REF("33"), allergenTags: ["dairy"] }] : [jerky]);
    expect(flagged.actions[0].flagged).toEqual(["Chobani yogurt"]);
    expect(flagged.actions[0].kind === "set_slot_meal" && flagged.actions[0].items).toHaveLength(2);
    const gone = await g({ kind: "delete_entry", entryId: "3f1b1a2c-0000-4000-8000-0000000000ff" }, () => []);
    expect(gone.actions).toEqual([]); expect(gone.clarifications[0]).toContain("could not find that entry");
    expect((await g({ kind: "move_entry", entryId: ENTRY, at: "13:30" }, () => [])).actions[0])
      .toMatchObject({ kind: "move_entry", at: "13:30", what: "eggs at 09:00" });
    const rec = await g({ kind: "save_recipe", name: "Chicken wrap",
      items: [{ name: "chicken", grams: 120 }, { name: "tortilla", grams: 45 }] }, () => [jerky]);
    expect(rec.actions[0].kind === "save_recipe" && [rec.actions[0].name, rec.actions[0].items.length]).toEqual(["Chicken wrap", 2]);
  });

  it("logs the person's own food without an amount, not a catalog food of that name that has a portion", async () => {
    const own = hit("0a", "Granola", 480, 10, 60, 20, { catalogFoodRevisionId: null, ingredientsText: "Oats, almonds, honey.", ingredientsTextIsLabel: true });
    const catalog = hit("0b", "Granola", 450, 9, 64, 15, { prefStatus: null, portionGrams: 55, allergenTags: [], ingredientsText: "Oats, honey.", ingredientsTextIsLabel: true });
    const profile = { ...TEST_PROFILE, avoid_allergens: ["tree_nut"] };
    for (const [given, grams] of [[{}, 55], [{ grams: 50 }, 50]] as const) {
      const [action] = (await g(lm("meal-1", [{ name: "granola", ...given }]) as CoachActionInput, () => [own, catalog], profile)).actions;
      expect(action.kind === "log_meal" && action.items[0]).toMatchObject({ foodRefId: own.foodRefId, kcalPer100g: 480, verdict: "blocked", grams });
    }
  });

  it("adds one food to a slot and saves a recipe without an amount, by the rules of a meal without grams", async () => {
    const jerkyRow = hit("11", "beef jerky", 410, 33, 30, 16, { prefStatus: null, portionGrams: 28, allergenTags: [] });
    const add = (name: string) => ({ kind: "add_slot_item", date: D, slot: "meal-2", item: { name, grams: 0 } });
    const save = (name: string) => ({ kind: "save_recipe", name: "Snack", items: [{ name, grams: 0 }] });
    for (const input of [add("jerky"), save("jerky")]) expect(coachActionWireSchema.safeParse(input).success).toBe(true);
    const ground = async (input: object, hits: FoodHit[], profile = TEST_PROFILE) =>
      g(coachActionWireSchema.parse(input) as CoachActionInput, () => hits, profile);
    expect((await ground(add("jerky"), [jerkyRow])).actions).toMatchObject([{ item: { grams: 28 } }]);
    expect((await ground(save("jerky"), [jerkyRow])).actions).toMatchObject([{ items: [{ grams: 28 }] }]);
    const honey = hit("12", "Honey", 304, 0, 82, 0, { prefStatus: null, portionGrams: 339 });
    for (const input of [add("honey"), save("honey")]) expect(await ground(input, [honey])).toEqual({ actions: [], clarifications: ["How much Honey?"] });
    // A catalog portion that is far too much of the person's own food, or of another preparation, is not taken.
    const butter = hit("13", "Butter", 717, 1, 0, 81, { catalogFoodRevisionId: null });
    const cup = hit("14", "Butter, salted", 717, 1, 0, 81, { portionGrams: 227 }), spread = hit("15", "Butter, light", 350, 1, 0, 39, { portionGrams: 14 });
    expect((await ground(add("butter"), [butter, cup, spread])).actions).toMatchObject([{ item: { foodRefId: butter.foodRefId, grams: 10 } }]);
    expect((await ground(add("jerky"), [{ ...jerkyRow, allergenTags: ["dairy"] }], { ...TEST_PROFILE, avoid_allergens: ["dairy"] })).actions)
      .toMatchObject([{ flagged: ["jerky"], item: { verdict: "blocked" } }]);
    const step = turnStepWireSchema.parse({ kind: "final", text: "Added.", actions: [add("jerky")], suggestions: [{ name: "jerky", grams: 0 }] });
    expect(step).not.toHaveProperty("suggestions");
  });

  it("gives the person's own food the portion of the catalog food, a usual serving without one, and asks when it has no nutrition", async () => {
    const log = (name: string, hits: FoodHit[]) => g(lm("meal-1", [{ name }]) as CoachActionInput, () => hits);
    const mango = hit("0a", "Dried mango", 320, 2, 78, 1, { catalogFoodRevisionId: null }), soup = { ...mango, name: "Soup", kcalPer100g: 50 };
    expect(await log("dried mango", [mango, hit("0b", "Mango, dried", 319, 2, 79, 1, { portionGrams: 40 })])).toEqual({ actions: [], clarifications: ["How much Dried mango?"] });
    const jam = { ...mango, name: "Mango chutney", kcalPer100g: 200 };
    const [spoon] = (await log("chutney", [jam, hit("0b", "Chutney, mango", 210, 1, 50, 0, { portionGrams: 40 })])).actions;
    expect(spoon.kind === "log_meal" && spoon.items[0]).toMatchObject({ foodRefId: jam.foodRefId, grams: 40 });
    const [bowl] = (await log("soup", [soup])).actions;
    expect(bowl.kind === "log_meal" && bowl.items[0].grams).toBe(usualServing(soup));
    expect(await log("soup", [{ ...soup, kcalPer100g: null, proteinPer100g: null }, hit("0b", "Soup, canned", 40, 2, 6, 1, { portionGrams: 245 })]))
      .toEqual({ actions: [], clarifications: ['Your saved "soup" is missing some nutrition facts — what should I log it as?'] });
  });

  it("takes no portion that is far too much of the food, also not its own", async () => {
    const own = hit("0a", "Butter", 717, 1, 0, 81, { catalogFoodRevisionId: null }), label = { ...own, kcalPer100g: null };
    const portion = (name: string, kcal: number, portionGrams: number | null) => hit("0b", name, kcal, 1, 0, kcal / 9, { portionGrams });
    for (const [hits, grams] of [
      [[own, portion("Butter, salted", 717, 227)], 10], [[own, portion("Butter, salted", 717, 227), portion("Butter, salted", 717, 14)], 14],
      [[label, portion("Butter, salted", 717, 227)], 10], [[label, portion("Butter, salted", 717, 14)], 14],
      [[portion("Nuts, almonds", 579, 143)], 25], [[portion("Nuts, almonds", 579, 28)], 28],
      [[{ ...own, name: "Cheeseburger", kcalPer100g: 295 }, portion("Cheeseburger", 295, 199)], 199], [[portion("Lasagna", 135, 300)], 300],
      [[portion("Pie, pecan, commercially prepared", 407, 113)], 113], [[portion("Nuts, mixed nuts, dry roasted", 594, 137)], 25],
    ] as const) for (const input of [lm("meal-1", [{ name: "food" }]), ...(hits[0].catalogFoodRevisionId === null ? [sm("meal-1", [{ name: "food" }], {}, D)] : [])]) {
      const [action] = (await g(input as CoachActionInput, () => [...hits])).actions;
      expect("items" in action && action.items[0], hits.map((h) => `${h.name} ${h.portionGrams}`).join()).toMatchObject({ grams });
    }
  });

  it("borrows a portion only from the same preparation, and never for a concentrate", async () => {
    const row = (ref: string, name: string, kcal: number, portionGrams: number | null = null) => hit(ref, name, kcal, 1, 1, 1, { prefStatus: null, portionGrams });
    const log = async (hits: FoodHit[]) => g(lm("meal-1", [{ name: "food" }]) as CoachActionInput, () => hits);
    const rice = row("0a", "Rice, white, raw", 360);
    // Raw rice alone takes a usual serving. Beside a cooked row with a portion, nobody knows which of the two was weighed.
    const [raw] = (await log([rice])).actions;
    expect(raw.kind === "log_meal" && raw.items[0]).toMatchObject({ foodRefId: rice.foodRefId, grams: usualServing(rice) });
    for (const [first, other] of [
      [row("0a", "Coffee, instant, powder", 241), row("0b", "Coffee, brewed", 1, 237)],
      [row("0a", "Cocoa mix, powder", 398), row("0b", "Cocoa, prepared with water", 55, 206)],
      [row("0a", "Pasta, dry, enriched", 371), row("0b", "Pasta, cooked", 158, 140)],
      [row("0a", "Milk, dry, nonfat", 362), row("0b", "Milk powder", 360, 120)],
      [rice, row("0b", "Rice, white, cooked", 130, 158)],
      [row("0a", "Lentils, raw", 352), row("0b", "Lentils, cooked", 116, 198)],
    ]) expect(await log([first, other])).toEqual({ actions: [], clarifications: [`How much ${first.name}?`] });
  });

  it("never takes a cup of cheese or granola for one serving", async () => {
    for (const [name, kcal, portionGrams] of [["Cheese, cheddar", 403, 132], ["Granola, homemade", 489, 122]] as const) {
      const cup = hit("0a", name, kcal, 10, 20, 20, { prefStatus: null, portionGrams });
      const [action] = (await g(lm("meal-1", [{ name: "food" }]) as CoachActionInput, () => [cup])).actions;
      expect(action.kind === "log_meal" && action.items[0].grams).toBe(usualServing(cup));
    }
    const [pie] = (await g(lm("meal-1", [{ name: "pie" }]) as CoachActionInput, () => [hit("0b", "Pie, pecan", 407, 5, 55, 19, { portionGrams: 113 })])).actions;
    expect(pie.kind === "log_meal" && pie.items[0].grams).toBe(113);
  });

  it("asks when the portion of the food is more than one item can hold, or does not fit a concentrate", async () => {
    for (const [name, kcal, portionGrams] of [["Soup, broth", 10, 2400], ["Water, bottled", 0, 3785], ["Garlic powder", 331, 312], ["Coffee, instant, powder", 241, 300]] as const) {
      const hits = () => [hit("0a", name, kcal, 1, 1, 0, { prefStatus: null, portionGrams })];
      expect(await g(lm("meal-1", [{ name: "food" }]) as CoachActionInput, hits)).toEqual({ actions: [], clarifications: [`How much ${name}?`] });
    }
    const broth = hit("0a", "Soup, broth", 10, 1, 1, 0, { prefStatus: null }), pot = hit("0b", "Soup, broth, canned", 10, 1, 1, 0, { prefStatus: null, portionGrams: 2400 });
    expect(await g(lm("meal-1", [{ name: "food" }]) as CoachActionInput, () => [broth, pot])).toEqual({ actions: [], clarifications: ["How much Soup, broth?"] });
  });

  it("asks how much sugar, honey or syrup it was", async () => {
    for (const [name, kcal, portionGrams] of [["Sugars, granulated", 387, 200], ["Honey", 304, 339], ["Brown sugar", 380, null], ["Syrups, maple", 260, 315]] as const) {
      const hits = () => [hit("0a", name, kcal, 0, 100, 0, { prefStatus: null, portionGrams })];
      for (const input of [lm("meal-1", [{ name: "sweet" }]), sm("meal-1", [{ name: "sweet" }], {}, D)]) {
        expect(await g(input as CoachActionInput, hits)).toEqual({ actions: [], clarifications: [`How much ${name}?`] });
      }
      const [said] = (await g(lm("meal-1", [{ name: "sweet", grams: 8 }]) as CoachActionInput, hits)).actions;
      expect(said.kind === "log_meal" && said.items[0].grams).toBe(8);
    }
    const [ham] = (await g(lm("meal-1", [{ name: "ham" }]) as CoachActionInput, () => [hit("0b", "Ham, honey, sliced", 120, 17, 5, 3, { portionGrams: 55 })])).actions;
    expect(ham.kind === "log_meal" && ham.items[0].grams).toBe(55);
  });

  it("keeps the best match with its own marks when another food has the portion", async () => {
    const pesto = hit("0a", "Pesto, commercial", 400, 5, 6, 40, { prefStatus: null, allergenTags: ["tree_nut"] }), other = hit("0b", "Pesto, home style", 420, 5, 6, 42, { prefStatus: null, allergenTags: [], portionGrams: 60 });
    const salmon = hit("0a", "Salmon", 200, 20, 0, 13, { prefStatus: null }), smoked = hit("0b", "Salmon, smoked", 117, 18, 0, 4, { prefStatus: "avoid", portionGrams: 85 });
    const nuts = { ...TEST_PROFILE, avoid_allergens: ["tree_nut"] };
    const cases: [FoodHit[], ConstraintProfile, object][] = [
      [[pesto, other], nuts, { grams: 60, verdict: "blocked" }],
      [[{ ...salmon, prefStatus: "avoid" }, { ...smoked, prefStatus: null }], TEST_PROFILE, { grams: usualServing(salmon), verdict: "blocked" }],
      [[salmon, smoked], { ...TEST_PROFILE, avoid_food_ref_ids: [salmon.foodRefId!] }, { grams: usualServing(salmon), verdict: "blocked" }],
      [[salmon, smoked], TEST_PROFILE, { grams: usualServing(salmon), verdict: "unverified" }],
      [[{ ...salmon, prefStatus: "avoid", portionGrams: 300 }, smoked], TEST_PROFILE, { grams: 300, verdict: "blocked" }],
    ];
    for (const [hits, profile, item] of cases) {
      const [action] = (await g(lm("meal-1", [{ name: "food" }]) as CoachActionInput, () => hits, profile)).actions;
      expect("items" in action && action.items[0]).toMatchObject({ foodRefId: hits[0].foodRefId, ...item });
    }
  });

  it("plans the match with the portion, and records and checks that one", async () => {
    const plain = hit("0a", "Pesto", 400, 5, 6, 40, { prefStatus: null, allergenTags: [] });
    const nut = hit("0b", "Pesto, home style", 420, 5, 6, 42, { prefStatus: null, allergenTags: ["tree_nut"], portionGrams: 60 });
    const [action] = (await g(sm("meal-1", [{ name: "pesto" }], {}, D) as CoachActionInput, () => [plain, nut], { ...TEST_PROFILE, avoid_allergens: ["tree_nut"] })).actions;
    expect("items" in action && action.items[0]).toMatchObject({ foodRefId: nut.foodRefId, grams: 60, verdict: "blocked" });
    // Also when the first match has no protein figure, which the phone cannot save.
    const [whole] = (await g(sm("meal-1", [{ name: "pesto" }], {}, D) as CoachActionInput, () => [{ ...plain, proteinPer100g: null }, nut])).actions;
    expect("items" in whole && whole.items[0]).toMatchObject({ foodRefId: nut.foodRefId, proteinPer100g: 5, grams: 60 });
  });

  it("takes a portion of dry roasted nuts from a match of the same preparation", async () => {
    const [action] = (await g(lm("meal-1", [{ name: "nuts" }]) as CoachActionInput,
      () => [hit("0a", "Nuts, mixed nuts, dry roasted", 594, 17, 25, 51, { portionGrams: 137 }), hit("0b", "Nuts, mixed, dry roasted", 594, 17, 25, 51, { portionGrams: 28 })])).actions;
    expect("items" in action && action.items[0]).toMatchObject({ grams: 28 });
  });

  it("fills missing portions from household or usual servings, except misses and dry mixes", async () => {
    const p1 = await g(sm("meal-2", [{ name: "beef jerky" }], {}, D) as CoachActionInput, () => [jerky]);
    expect(p1.actions[0].kind === "set_slot_meal" && p1.actions[0].items[0].grams).toBe(28);
    const p2 = await g(sm("meal-2", [{ name: "beef jerky" }], {}, D) as CoachActionInput, () => [{ ...jerky, portionGrams: null }]);
    expect(p2.clarifications).toEqual([]);
    expect(p2.actions[0].kind === "set_slot_meal" && p2.actions[0].items[0].grams).toBe(30);
    const lunch = await g(sm("meal-2", [{ name: "chicken breast, roasted" }, { name: "rice, white, cooked" }],
      { from: "2026-10-20", title: "Grilled chicken & rice" }) as CoachActionInput, seedFind);
    expect(lunch.clarifications).toEqual([]);
    expect(lunch.actions[0]).toMatchObject({ kind: "set_slot_meal", slot: "meal-2",
      items: [{ name: "chicken breast, roasted", grams: 150 }, { name: "rice, white, cooked", grams: 150 }] });
    const oats = await g(sm("meal-1", [{ name: "oatmeal" }, { name: "blueberries" }], { from: "2026-10-19",
      through: "2026-11-01", weekdays: [1, 2, 3, 4, 5], title: "Oatmeal with blueberries" }) as CoachActionInput, seedFind);
    expect(oats.clarifications).toEqual([]);
    expect(oats.actions[0]).toMatchObject({ from: "2026-10-19", through: "2026-11-01", weekdays: [1, 2, 3, 4, 5] });
    if (oats.actions[0].kind === "set_slot_meal") expect(oats.actions[0].items.map((i) => i.grams)).toEqual([235, 120]);
    expect(await g(sm("meal-2", [{ name: "zzzz" }], { from: "2026-10-20", title: "Mystery" }) as CoachActionInput, seedFind))
      .toEqual({ actions: [], clarifications: ['I could not find "zzzz" — what should I log it as?'] });
    const mix = hit("05", "Cocoa mix, powder", 398, 0, 0, 0, { prefStatus: null });
    expect(await g(sm("meal-4", [{ name: "hot cocoa" }], { from: "2026-10-20", title: "Hot cocoa" }) as CoachActionInput, () => [mix]))
      .toEqual({ actions: [], clarifications: ["How much Cocoa mix, powder?"] });
    for (const [name, kcalPer100g, want] of [
      ["Chicken breast, roasted", 165, 150], ["Greek yogurt, plain", 97, 200], ["Eggs, cooked", 155, 100],
      ["Candy, gummy", 350, 110], ["Olive oil", 884, 10], ["Mystery", null, 150], ["Lard", 100_000, 5],
    ] as const) expect(usualServing({ name, kcalPer100g })).toBe(want);
    expect(usualServing({ name: "casserole", kcalPer100g: null, proteinPer100g: 10, carbsPer100g: 30, fatPer100g: 40 })).toBe(usualServing({ name: "casserole", kcalPer100g: 520 }));
  });

  it("handles shopping validation/wire/history and gates prompt blocks by shoppingEnabled", async () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `item ${i}`);
    for (const ok of [["eggs", "oat milk"], names(8)]) {
      expect(coachActionSchema.safeParse({ kind: "add_to_shopping_list", names: ok }).success).toBe(true);
    }
    for (const bad of [[], names(9), [""], ["x".repeat(161)]]) {
      expect(coachActionSchema.safeParse({ kind: "add_to_shopping_list", names: bad }).success).toBe(false);
    }
    const wire = coachActionWireSchemaFor(SHOP_DAY);
    expect(wire.safeParse({ kind: "add_to_shopping_list", stringArgs: [] }).success).toBe(false);
    for (const input of [{ stringArgs: ["eggs", "oat milk"] }, { names: ["eggs", "oat milk"] }]) {
      const p = wire.safeParse({ kind: "add_to_shopping_list", ...input });
      expect(p.success && p.data).toEqual({ kind: "add_to_shopping_list", names: ["eggs", "oat milk"] });
    }
    const res = await g({ kind: "add_to_shopping_list", names: ["eggs", "oat milk"] }, () => [], TEST_PROFILE, () => "g1");
    expect(res).toEqual({ clarifications: [], actions: [
      { kind: "add_to_shopping_list", names: ["eggs", "oat milk"], actionId: "g1", flagged: [] }] });
    expect(actionLine(res.actions[0])).toBe("[action: add_to_shopping_list eggs, oat milk]");

    const ctx = { constraints: { ...TEST_PROFILE, conditions: [], notes: null }, today: SHOP_DAY };
    const off = buildSystemPrompt(ctx);
    expect(off).not.toContain("add_to_shopping_list");
    expect(buildSystemPrompt({ ...ctx, shoppingEnabled: false })).not.toContain("add_to_shopping_list");
    const on = buildSystemPrompt({ ...ctx, shoppingEnabled: true });
    expect(on).toContain("add_to_shopping_list");
    expect(on).toContain("add eggs and oat milk to my shopping list");
    const added = [
      "  add_to_shopping_list { stringArgs: [...names] } — add items to the user's current shopping",
      "    list, one per name (\"eggs\", \"oat milk\"). Only offered when Shopping is set up for this",
      "    account. Never a grams amount, never a dish to cook — just the words they asked to buy.",
      '  User: "add eggs and oat milk to my shopping list"',
      '  Final: { "kind": "final", "text": "Added eggs and oat milk to your list.", '
        + '"actions": [{ "kind": "add_to_shopping_list", "stringArgs": ["eggs", "oat milk"] }] }',
      ...ACTION_PROMPTS.set_shopping_focus.prompt!.lines, ...ACTION_PROMPTS.set_shopping_focus.example!.lines({ today: ctx.today }),
      ...ACTION_PROMPTS.change_shopping_list.prompt!.lines, ...ACTION_PROMPTS.change_shopping_list.example!.lines({ today: ctx.today }),
      ...ACTION_PROMPTS.build_shopping_list.prompt!.lines, ...ACTION_PROMPTS.build_shopping_list.example!.lines({ today: ctx.today }),
      ...ACTION_PROMPTS.change_kitchen.prompt!.lines, ...ACTION_PROMPTS.change_kitchen.example!.lines({ today: ctx.today }),
    ];
    expect(on).toContain(SHOPPING_LOOKUP_PROMPT);
    expect(on.replace(`${SHOPPING_LOOKUP_PROMPT}\n`, "").split("\n").filter((l) => !added.includes(l)).join("\n")).toBe(off);
    const actPrompt = buildSystemPrompt({ constraints: { avoid_allergens: [], avoid_food_ref_ids: [],
      banned_categories: [], conditions: [], notes: null }, today: "2026-10-17" } as never);
    for (const s of ["make me 5 suggestions from my eats list", "Never ask what kind of meal first.",
      "can you change my breakfast?", "A plan change (set_slot_meal) never asks how much"]) expect(actPrompt).toContain(s);
    expect(actPrompt).toMatch(/call quick_replies with 2–4 directions/);
  });
});

describe("CoachActionCard copy, states & notes", () => {
  const jerky = { name: "beef jerky", grams: 40, foodRefId: REF("11"), catalogFoodRevisionId: 7,
    kcalPer100g: 410, proteinPer100g: 33, carbsPer100g: 30, fatPer100g: 16, verdict: "allowed" as const };
  const move = { actionId: "4", kind: "move_slot" as const, date: D, slot: "meal-3" as const, time: "19:30", flagged: [] };
  const base = { actionId: AID, flagged: [] };

  it("renders titles, macro strip, flagged copy, unknown fallback, state buttons, and notes", () => {
    for (const [action, title] of [
      [{ actionId: "1", ...lm("meal-1", [chicken]), flagged: [] }, "Logged meal 1"],
      [{ actionId: "2", kind: "add_slot_item", date: D, slot: "meal-2", item: chicken, flagged: [] }, "Added to meal 2"],
      [{ actionId: "3", kind: "set_slot_item", date: D, slot: "meal-1", ...chicken, flagged: [] }, "Changed chicken to 150 g"],
      [move, "Moved meal 3 to 19:30"],
      [{ actionId: "5", kind: "shift_schedule", date: D, minutes: 30, scope: "remaining", flagged: [] },
        "Moved remaining meals 30 min later"],
      [{ actionId: "6", kind: "log_water", ml: 480, flagged: [] }, "Logged 2 cups (16 oz) of water"],
      [{ kind: "log_water", ml: 250 }, "Logged 1 cup (8 oz) of water"],
      [{ actionId: "7", kind: "log_weight", kg: 58.1, flagged: [] }, "Weight 58.1 kg"],
      [{ actionId: "8", kind: "update_profile", birthYear: 1992, flagged: [] }, "Profile updated"],
      [{ kind: "update_profile" }, "Profile updated"],
      [{ actionId: "9", kind: "set_targets", dayType: "training", kcal: 2300, flagged: [] }, "Training day 2,300 kcal"],
      [{ actionId: "10", kind: "add_to_eats", ...chicken, name: "salmon", flagged: [] }, "Salmon → Favored"],
      [{ actionId: "11", kind: "remove_from_eats", ...chicken, name: "salmon", flagged: [] }, "Took Salmon off Favored"],
      [{ ...base, kind: "add_to_avoid", ...jerky, name: "watermelon" }, "Added watermelon to your avoid list"],
      [{ ...base, kind: "remove_from_avoid", ...jerky, name: "watermelon" }, "Took watermelon off your avoid list"],
      [{ ...base, ...sm("meal-2", [jerky], {}, D) }, "Changed meal 2"],
      [{ ...base, kind: "delete_entry", entryId: ENTRY, what: "eggs at 09:00" }, "Deleted eggs at 09:00"],
      [{ ...base, kind: "move_entry", entryId: ENTRY, at: "13:30", what: "eggs at 09:00" }, "Moved eggs at 09:00 to 13:30"],
      [{ ...base, kind: "save_recipe", name: "Chicken wrap", items: [jerky] }, 'Saved the recipe "Chicken wrap"'],
      [{ ...base, ...lm("snack", [jerky], { at: "15:30" }) }, "Logged a snack at 15:30"],
    ] as [CoachAction, string][]) expect(actionTitle(action)).toBe(title);

    const rice = { ...chicken, name: "rice", grams: 100, kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 };
    expect(actionMacroStrip({ actionId: "1", ...lm("meal-1", [chicken, rice]), flagged: [] } as CoachAction))
      .toBe("378 kcal · 49g PRO · 28g CAR · 6g FAT");
    expect([actionFlaggedCopy(["milk", "apple"]), actionFlaggedCopy([]), actionUndoLabel()])
      .toEqual(["Marked off-plan: milk, apple", null, "Undo"]);
    const unknown = { kind: "rearrange_pantry", slot: "meal-1", actionId: "a-9", flagged: [] } as unknown as CoachAction;
    expect(actionTitle(unknown)).toBe("Updated your plan");
    for (const st of ["applied", "pending"] as const) expect(cardHtml(unknown, st, false)).toContain("Updated your plan");
    for (const [st, canUndo, shown, also, hidden] of [
      ["applied", true, "Done", "Undo", "Applied"], ["applied", false, "Done", null, "Undo"],
      ["failed", false, "Retry", null, "Undo again"], ["failed", true, "Undo again", null, "Retry"],
    ] as const) {
      const html = cardHtml(move, st, canUndo, st === "failed" ? "That did not save." : undefined);
      expect(html).toContain(`>${shown}<`); if (also) expect(html).toContain(`>${also}<`);
      expect(html).not.toContain(`>${hidden}<`);
    }
    const pending = cardHtml({ actionId: "4", kind: "shift_schedule", date: D, minutes: 30,
      scope: "remaining", flagged: [] }, "pending", false);
    expect(pending).toContain("Moving remaining meals 30 min later");
    expect(pending).not.toContain("Moved remaining meals");

    const n = { notices: [], nutritionUnchecked: false };
    const reason = "Those had already changed in your settings, so Undo made no change.";
    expect(actionCardNotes({ ...n, status: "applied", already: false,
      notices: ["Left out Peanuts: on your Avoid list."], nutritionUnchecked: true }))
      .toEqual(["Left out Peanuts: on your Avoid list.", "Saved. Nutrition not fully checked."]);
    expect(actionCardNotes({ ...n, status: "undone", already: false, nutritionUnchecked: true })).toEqual([]);
    expect(actionCardNotes({ ...n, status: "undone", already: true })).toEqual([ALREADY_UNDONE_COPY]);
    for (const st of ["undone", "pending", "failed", "undoing"] as const) {
      expect(actionCardNotes({ ...n, status: st, already: false })).toEqual([]);
    }
    for (const already of [false, true]) expect(actionCardNotes({ ...n, status: "undone", already, reason })).toEqual([reason]);
  });
});
