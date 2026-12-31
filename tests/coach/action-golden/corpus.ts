/** Fixed inputs replayed through every per-kind action surface against `__golden__/`. */
import type { CoachAction } from "@/lib/coach/actions";

export const TODAY = "2026-09-18";
export const REF1 = "3f1b1a2c-0000-4000-8000-000000000011";
export const REF2 = "3f1b1a2c-0000-4000-8000-000000000012";
export const REF3 = "3f1b1a2c-0000-4000-8000-000000000013";
export const ENTRY = "3f1b1a2c-0000-4000-8000-0000000000e1";

const food = { foodRefId: REF1, catalogFoodRevisionId: 77, kcalPer100g: 165,
  proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, verdict: "allowed" as const };
const chicken = { ...food, name: "chicken", grams: 150 };
const cake = { ...food, foodRefId: REF2, name: "cake", grams: 80, kcalPer100g: 390,
  proteinPer100g: 5, carbsPer100g: 55, fatPer100g: 17, verdict: "blocked" as const };
const act = (actionId: string, body: Record<string, unknown>, flagged: string[] = []) =>
  ({ actionId, flagged, ...body }) as unknown as CoachAction;

export const STRETCH = { id: "3f1b1a2c-0000-4000-8000-000000000777", text: "Stretch", time: "08:00", date: null, days: [1, 3], zone: "UTC" };

export const SAMPLE_ACTIONS: CoachAction[] = [
  act("a1", { kind: "log_meal", date: TODAY, slot: "meal-1", title: "Chicken", items: [chicken] }),
  act("a2", { kind: "log_meal", date: TODAY, slot: "snack", title: "Cake & chicken",
    items: [chicken, cake], note: "after the run", at: "15:30" }, ["cake"]),
  act("a3", { kind: "log_meal", date: TODAY, slot: "post-refuel", title: "Chicken", items: [chicken] }),
  act("a4", { kind: "add_slot_item", date: TODAY, slot: "meal-2", item: chicken }),
  act("a5", { kind: "remove_slot_item", date: TODAY, slot: "meal-3", ...food, name: "rice" }),
  act("a6", { kind: "set_slot_item", date: TODAY, slot: "meal-1", ...food, name: "chicken", grams: 200 }),
  act("a7", { kind: "move_slot", date: TODAY, slot: "hot-chocolate", time: "19:30" }),
  act("a8", { kind: "add_to_avoid", ...food, name: "Watermelon, raw", alsoFoodRefIds: [REF2, REF3] }),
  act("a9", { kind: "remove_from_avoid", ...food, name: "Watermelon, raw" }),
  act("a10", { kind: "set_slot_meal", date: TODAY, from: TODAY, through: "2026-09-20",
    dates: [TODAY, "2026-09-19", "2026-09-20"], title: "Tofu & rice", slot: "meal-4",
    items: [chicken, { ...chicken, name: "rice", grams: 160 }] }),
  act("a11", { kind: "delete_entry", entryId: ENTRY, what: "eggs at 09:00" }),
  act("a12", { kind: "move_entry", entryId: ENTRY, at: "13:30", what: "eggs at 09:00" }),
  act("a13", { kind: "save_recipe", name: "Chicken bowl", items: [chicken], refusals: ["No cake in a saved recipe."] }),
  act("a14", { kind: "shift_schedule", date: TODAY, minutes: 30, scope: "remaining" }),
  act("a15", { kind: "shift_schedule", date: TODAY, minutes: -45, scope: "all" }),
  act("a16", { kind: "log_water", date: TODAY, ml: 480 }), act("a17", { kind: "log_water", ml: 1500 }),
  act("a18", { kind: "log_weight", kg: 58.06 }), act("a19", { kind: "log_weight", date: TODAY, kg: 1234.5 }),
  act("a20", { kind: "update_profile", heightCm: 170, birthYear: 1992, sex: "female", trainingWeekdays: [1, 3] }),
  act("a21", { kind: "set_targets", dayType: "training", kcal: 2300 }),
  act("a22", { kind: "set_targets", dayType: "both", kcal: 2100, proteinG: 140 }),
  act("a23", { kind: "set_targets", dayType: "rest", kcal: null, proteinG: 150 }),
  act("a24", { kind: "add_to_eats", ...food, name: "salmon",
    roleAdvice: { foodRefId: REF1, suggestedRole: "protein_anchor", confidence: 0.9, requiresConfirmation: true } }),
  act("a25", { kind: "remove_from_eats", ...food, name: "salmon" }, ["salmon"]),
  act("a26", { kind: "add_to_shopping_list", names: ["eggs", "oat milk"] }),
  act("a27", { kind: "set_shopping_focus", on: true, days: 10 }), act("a28", { kind: "set_shopping_focus", on: false }),
  act("a29", { kind: "move_workout", moves: [{ from: "2026-09-21", to: "2026-09-22", workout: "Upper Body" }] }),
  act("a30", { kind: "move_workout", moves: [{ from: "2026-09-21", to: "2026-09-22", workout: "Upper Body" }], everyWeek: true }),
  act("a31", { kind: "move_workout", moves: [{ from: "2026-09-21", to: "2026-09-22", workout: "Upper Body" }, { from: "2026-09-23", to: "2026-09-24", workout: "Lower Body" }] }),
  act("a32", { kind: "move_workout", moves: [{ from: "2026-09-21", to: "2026-09-22", workout: "Upper Body" }, { from: "2026-09-23", to: "2026-09-24", workout: "Lower Body" }], everyWeek: true }),
  act("a33", { kind: "change_exercises", workout: "Upper Body", date: "2026-09-21", changes: [{ remove: "Push-up", add: "Pike push-up" }] }),
  act("a34", { kind: "change_exercises", workout: "Upper Body", changes: [{ add: "Forearm plank" }, { remove: "Superman pull" }] }),
  act("a35", { kind: "log_workout", modality: "endurance", title: "Run", start: "2026-09-18T14:30:00.000Z", end: "2026-09-18T15:00:00.000Z", tz: "America/New_York", distanceM: 5000, unit: "km", effort: 6, burned: 310 }),
  act("a36", { kind: "log_workout", modality: "strength", start: "2026-09-17T22:00:00.000Z", end: "2026-09-17T22:45:00.000Z", tz: "America/New_York" }),
  act("a37", { kind: "correct_amount", entryId: ENTRY, what: "Lunch at 12:30", foods: [{ name: "chicken breast", grams: 200, itemId: REF1, was: 150 }, { name: "Rice", grams: 75.5, itemId: REF2, was: 100 }] }),
  act("a38", { kind: "mark_eaten", date: TODAY, slot: "meal-2" }), act("a39", { kind: "mark_not_eaten", date: "2026-09-17", slot: "meal-5" }),
  act("a40", { kind: "log_meal", date: TODAY, slot: "meal-3", title: "Chicken", at: "12:30", items: [chicken], instead: true }),
  act("a41", { kind: "set_meal_times", times: [{ slot: "meal-2", time: "13:00" }, { slot: "meal-4", time: null }] }),
  act("a50", { kind: "note_meal", how: "add", note: "too salty", at: { date: TODAY, slot: "meal-2" }, what: "Meal 2 on Fri, Sep 18" }), act("a51", { kind: "note_meal", how: "remove", at: { entryId: ENTRY }, what: "eggs at 09:00" }),
  act("a42", { kind: "plan_meals", meals: [{ date: TODAY, slot: "meal-4", title: "Chicken", items: [chicken] }, { date: "2026-09-19", slot: "meal-4", title: "Chicken & cake", items: [chicken, cake] }] }, ["cake"]),
  act("a46", { kind: "change_shopping_list", periodId: REF1, lines: [{ lineId: REF2, name: "Whole milk", checked: true }, { lineId: REF3, name: "Bread", remove: true }, { lineId: REF1, name: "Rice", rename: "Brown rice", note: "2 bags" }] }),
  act("a47", { kind: "change_shopping_list", periodId: REF1, lines: [{ lineId: REF2, name: "Whole milk", checked: true }] }),
  act("a43", { kind: "set_reminder", text: "Take the chicken out", time: "17:00", date: TODAY }),
  act("a44", { kind: "set_reminder", text: "Stretch", time: "08:00", weekdays: [1, 2, 3, 4, 5] }),
  act("a45", { kind: "set_reminder", text: "Stretch", time: "09:00", weekdays: [0], was: STRETCH }), act("a46", { kind: "delete_reminder", reminders: [STRETCH] }),
  act("a47", { kind: "delete_reminder", reminders: [STRETCH, { ...STRETCH, text: "Take the chicken out", date: TODAY, days: null }] }),
  act("a48", { kind: "set_meal_count", count: 5 }),
];

/** An action kind a newer server may send an older phone (design §8.5). */
export const UNKNOWN_ACTION = act("a99", { kind: "log_mood", mood: "fine" });

const empty = { date: "", from: "", through: "", weekdays: [], title: "", slot: "meal-1", items: [],
  item: { name: "", grams: 0 }, name: "", grams: 0, entryId: "", numericArgs: [], stringArgs: [] };
const w = (kind: string, over: Record<string, unknown> = {}) => ({ ...empty, kind, ...over });
const eggs50 = [{ name: "eggs", grams: 50 }];
const nItems = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `f${i}`, grams: 10 }));

export const WIRE_SAMPLES: Record<string, unknown>[] = [
  w("log_meal", { title: "Egg", stringArgs: ["09:00"], items: eggs50 }),
  w("log_meal", { title: "Egg", stringArgs: ["", "just a note"], items: [...eggs50, { name: "", grams: 0 }] }),
  w("log_meal", { items: eggs50, slot: "snack" }),
  w("log_meal", { title: "Egg", items: [{ name: "eggs", grams: 0 }] }),
  w("log_meal", { title: "Egg", date: "2026-09-20", stringArgs: ["25:00"], items: eggs50 }),
  { kind: "log_meal", title: "Egg", at: "08:15", note: "named", items: eggs50, slot: "meal-1" },
  w("add_slot_item", { item: { name: "rice", grams: 160 }, slot: "meal-2" }),
  w("add_slot_item", { item: { name: "rice", grams: 0 }, slot: "meal-2" }),
  w("remove_slot_item", { name: "rice", slot: "meal-3" }),
  w("set_slot_item", { name: "rice", grams: 120, slot: "meal-3" }),
  w("move_slot", { slot: "meal-3", stringArgs: ["13:30"] }), { kind: "move_slot", slot: "meal-3", time: "13:45" },
  w("move_slot", { slot: "snack", stringArgs: ["13:30"] }),
  w("add_to_avoid", { name: "watermelon" }), w("remove_from_avoid", { name: "watermelon" }),
  w("set_slot_meal", { from: TODAY, through: "2026-10-01", weekdays: [1, 2, 3, 4, 5], title: "Oatmeal",
    slot: "meal-1", items: [{ name: "oatmeal", grams: 0 }, { name: "blueberries", grams: 80 }] }),
  w("set_slot_meal", { from: TODAY, slot: "meal-1", items: [{ name: "oatmeal", grams: 0 }] }),
  w("set_slot_meal", { date: "2026-09-21", title: "Eggs", slot: "meal-1", items: [{ name: "eggs", grams: 200 }] }),
  w("delete_entry", { entryId: ENTRY }), w("delete_entry", { entryId: "the eggs one" }),
  w("move_entry", { entryId: ENTRY, stringArgs: ["13:30"] }),
  w("save_recipe", { name: "Chicken bowl", items: [{ name: "chicken", grams: 150 }] }),
  w("shift_schedule", { numericArgs: [30], stringArgs: ["remaining"] }),
  w("shift_schedule", { numericArgs: [-45], stringArgs: ["all"] }),
  w("shift_schedule", { numericArgs: [0], stringArgs: ["all"] }),
  w("shift_schedule", { numericArgs: [30], stringArgs: ["one_slot"] }),
  w("log_water", { numericArgs: [480] }), { kind: "log_water", ml: 250 },
  w("log_water", { numericArgs: [0] }), w("log_water", { numericArgs: [480.5] }),
  w("log_weight", { numericArgs: [58.1] }), w("log_weight", { date: "2026-09-17", numericArgs: [19] }),
  w("update_profile", { numericArgs: [0, 0, 1992] }),
  w("update_profile", { numericArgs: [170, 60, 0, 22, 1, 3, 5], stringArgs: ["female", "moderate", ""] }),
  w("update_profile", { stringArgs: ["", "", "lose_fat"] }), w("update_profile"),
  w("update_profile", { stringArgs: ["other"] }),
  w("set_targets", { numericArgs: [2300, 0], stringArgs: ["training"] }),
  w("set_targets", { numericArgs: [0, 140], stringArgs: ["both"] }),
  { kind: "set_targets", dayType: "rest", kcal: null, proteinG: 150 },
  w("set_targets", { numericArgs: [900], stringArgs: ["rest"] }),
  w("add_to_eats", { name: "salmon", stringArgs: [REF1] }),
  w("remove_from_eats", { name: "salmon", stringArgs: ["not-a-uuid"] }), w("remove_from_eats", { name: "salmon" }),
  w("add_to_shopping_list", { stringArgs: ["eggs", "oat milk"] }), w("add_to_shopping_list", { stringArgs: [] }),
  w("set_shopping_focus", { stringArgs: ["on"], numericArgs: [10] }),
  w("set_shopping_focus", { stringArgs: ["off"] }), w("set_shopping_focus"),
  w("move_workout", { stringArgs: ["once", "2026-09-21 to 2026-09-22"] }), w("move_workout", { stringArgs: ["weekly", "2026-09-21 to 2026-09-22", "2026-09-23 -> 2026-09-24"] }),
  w("move_workout", { stringArgs: ["2026-09-21 to 2026-09-22"] }), w("move_workout", { stringArgs: ["sometimes", "2026-09-21 to 2026-09-22"] }),
  w("move_workout", { stringArgs: ["once"] }), w("move_workout", { stringArgs: ["once", "Monday to Tuesday"] }), w("move_workout", { from: "2026-09-21", stringArgs: ["once", "2026-09-22"] }),
  w("change_exercises", { name: "Upper Body", date: "2026-09-21", stringArgs: ["Push-up -> Pike push-up"] }), w("change_exercises", { name: "Upper Body", stringArgs: ["weekly", "+ Forearm plank", "- Superman pull"] }),
  w("change_exercises", { stringArgs: ["- Superman pull"] }), w("change_exercises", { name: "Upper Body" }), w("change_exercises", { name: "Upper Body", date: "Monday", stringArgs: ["+ Forearm plank"] }),
  w("log_workout", { name: "Run", numericArgs: [30, 0, 0], stringArgs: ["", "cardio", "5 km"] }), w("log_workout", { name: "Leg day", date: "2026-09-17", numericArgs: [45, 7, 300], stringArgs: ["18:00", "strength", ""] }),
  w("note_meal", { date: TODAY, slot: "meal-2", stringArgs: ["add", "too salty"] }), w("note_meal", { entryId: ENTRY, date: TODAY, slot: "meal-2", stringArgs: ["Remove"] }), w("note_meal", { slot: "meal-2", stringArgs: ["replace", "less salt"] }),
  w("note_meal", { entryId: ENTRY, stringArgs: ["too salty"] }), w("note_meal", { slot: "snack", stringArgs: ["add", "too salty"] }),
  w("log_workout", { numericArgs: [30] }), w("log_workout", { name: "Run" }), w("log_workout", { name: "Run", numericArgs: [30, 12, 0] }), w("log_workout", { name: "Run", date: "yesterday", numericArgs: [30, 0, 0] }),
  w("correct_amount", { entryId: ENTRY, items: [{ name: "chicken", grams: 200 }] }), w("correct_amount", { entryId: ENTRY, items: [{ name: "rice", grams: 0 }] }), w("correct_amount", { entryId: ENTRY }), w("correct_amount", { items: eggs50 }),
  w("mark_eaten", { date: TODAY, slot: "meal-2" }), w("mark_eaten", { slot: "meal-2" }), w("mark_not_eaten", { date: TODAY }), w("mark_not_eaten", { date: TODAY, slot: "snack" }),
  w("log_meal", { date: TODAY, slot: "meal-3", title: "Eggs", items: eggs50, stringArgs: ["", "", "instead"] }), w("log_meal", { date: TODAY, slot: "meal-3", title: "Eggs", items: eggs50, stringArgs: ["12:30"], numericArgs: [1] }),
  w("set_meal_times", { stringArgs: ["meal-2 13:00", "Meal 4 auto"] }), w("set_meal_times", { stringArgs: ["meal-3 7:30 pm"] }), w("set_meal_times", { stringArgs: ["dinner 19:00"] }), w("set_meal_times"),
  w("plan_meals", { stringArgs: ["2026-09-18 meal-4 | Chicken rice bowl | chicken breast 180; white rice 200", "2026-09-19 meal-2 | Eggs | eggs 100 g meal-4 | Salmon | salmon 160"] }),
  w("plan_meals", { stringArgs: ["2026-09-18 dinner | Chicken | chicken 180", "2026-09-19 meal-4 | Eggs | 2 eggs"] }), w("plan_meals"),
  w("set_reminder", { date: "2026-09-12", stringArgs: [" Take the  chicken out ", "17:00"] }), w("set_reminder", { stringArgs: ["Stretch", "8:00"] }),
  w("set_reminder", { date: "2026-09-12", weekdays: [0], stringArgs: ["Stretch", "08:00"] }), w("set_reminder", { stringArgs: ["Stretch"] }),
  w("set_reminder", { entryId: STRETCH.id, weekdays: [2], stringArgs: ["Stretch", "08:00"] }), w("delete_reminder", { stringArgs: [STRETCH.id] }), w("delete_reminder", { stringArgs: ["1"] }), w("delete_reminder"),
  w("set_meal_count", { numericArgs: [5] }), w("set_meal_count", { date: TODAY, slot: "meal-1", numericArgs: [9] }), w("set_meal_count", { numericArgs: [2.5] }), w("set_meal_count"),
  w("set_reminder", { stringArgs: ["x".repeat(141), "08:00"] }), w("set_reminder", { stringArgs: ["Stretch", "5 pm"] }), w("set_reminder", { stringArgs: ["Stretch", "8"] }),
  w("change_shopping_list", { stringArgs: ["tick: milk", "remove: bread", "rename: rice > brown rice", "note: eggs >"] }), w("change_shopping_list", { stringArgs: ["got the milk", "tick: eggs"] }), w("change_shopping_list"),
  { kind: "log_mood", mood: "fine" }, { kind: "log_water", ml: 250, numericArgs: [480] },
];

export const STRICT_SAMPLES: Record<string, unknown>[] = [
  { kind: "log_meal", date: TODAY, slot: "meal-1", items: eggs50 },
  { kind: "log_meal", date: TODAY, slot: "meal-1", title: "  Spaghetti   bolognese ", items: [{ name: "pasta", grams: 50 }] },
  { kind: "log_meal", date: TODAY, slot: "meal-1", title: "x".repeat(41), items: [{ name: "pasta", grams: 50 }] },
  { kind: "log_meal", date: TODAY, slot: "meal-1", items: [{ name: "eggs", grams: 0 }] },
  { kind: "log_meal", date: "18/09/2026", slot: "meal-1", items: [{ name: "eggs", grams: 5 }] },
  { kind: "set_slot_meal", date: TODAY, slot: "meal-1", items: [{ name: "eggs" }] },
  { kind: "set_slot_meal", from: TODAY, through: "2026-09-25", weekdays: [7], slot: "meal-1", items: [{ name: "eggs" }] },
  { kind: "set_slot_item", date: TODAY, slot: "snack", name: "rice", grams: 10 },
  { kind: "update_profile", goalRateBpWeek: -50 }, { kind: "update_profile", birthYear: 1850 }, { kind: "update_profile" },
  { kind: "set_targets", dayType: "both" }, { kind: "set_targets", dayType: "both", kcal: null },
  { kind: "shift_schedule", date: TODAY, minutes: 0, scope: "all" },
  { kind: "save_recipe", name: "Big", items: nItems(12) }, { kind: "save_recipe", name: "Too big", items: nItems(13) },
  { kind: "add_to_eats", name: "salmon", foodRefId: REF1 }, { kind: "move_entry", entryId: ENTRY, at: "9:00" },
  { kind: "add_to_shopping_list", names: ["eggs", "oat milk"] }, { kind: "add_to_shopping_list", names: [] },
  { kind: "add_to_shopping_list", names: Array.from({ length: 21 }, (_, i) => `item${i}`) },
  { kind: "set_shopping_focus", on: true, days: 32 }, { kind: "set_shopping_focus", on: true },
  { kind: "move_workout", moves: [{ from: TODAY, to: "2026-09-22" }] }, { kind: "move_workout", moves: [] }, { kind: "move_workout", from: TODAY, to: "2026-09-22" },
  { kind: "change_exercises", workout: "Upper Body", changes: [{ remove: "Push-up", add: "Pike push-up" }] }, { kind: "change_exercises", changes: [{}] }, { kind: "change_exercises", workout: "Upper Body", changes: [] },
  { kind: "log_workout", name: "Run", minutes: 30, distance: "5 km" }, { kind: "log_workout", minutes: 1441 }, { kind: "log_workout", minutes: 30, effort: 11 },
  { kind: "correct_amount", entryId: ENTRY, items: eggs50 }, { kind: "correct_amount", entryId: "lunch", items: eggs50 }, { kind: "correct_amount", entryId: ENTRY, items: [{ name: "eggs", grams: 2001 }] },
  { kind: "mark_eaten", date: TODAY, slot: "meal-2" }, { kind: "mark_eaten", date: TODAY, slot: "lunch" }, { kind: "mark_not_eaten", slot: "meal-2" },
  { kind: "set_meal_times", times: [{ slot: "meal-2", time: "13:00" }] }, { kind: "set_meal_times", times: [{ slot: "meal-2", time: "13:00" }, { slot: "meal-2", time: null }] }, { kind: "set_meal_times", times: [] },
  { kind: "plan_meals", meals: [{ date: TODAY, slot: "meal-4", title: "Eggs", items: eggs50 }] }, { kind: "plan_meals", meals: [] }, { kind: "plan_meals", meals: [{ date: TODAY, slot: "meal-4", items: eggs50 }] },
  { kind: "set_meal_count", count: 5 }, { kind: "set_meal_count", count: 0 },
  { kind: "change_shopping_list", wishes: [{ does: "tick", name: "milk" }] }, { kind: "change_shopping_list", wishes: [] }, { kind: "change_shopping_list", wishes: [{ does: "buy", name: "milk" }] },
  { kind: "set_reminder", text: "Stretch", time: "08:00", weekdays: [7] }, { kind: "set_reminder", text: "Stretch", time: "08:00", date: TODAY },
];

export const REPLAY_SAMPLES: Record<string, unknown>[] = [
  ...SAMPLE_ACTIONS.filter((a) => a.kind !== "update_profile" || !("bodyFatSource" in a)),
  { actionId: "r1", flagged: [], kind: "log_meal", date: TODAY, slot: "meal-1", items: [chicken] },
  { actionId: "r2", flagged: [], kind: "set_slot_meal", date: TODAY, slot: "meal-1", items: [chicken] },
  { actionId: "r3", flagged: [], kind: "update_profile", goalRateBpWeek: -25 },
  { actionId: "r4", flagged: [], kind: "update_profile", bodyFatSource: "scan" },
  UNKNOWN_ACTION as unknown as Record<string, unknown>,
];
