/** Grounding inputs and deterministic fake catalog ports for the action-registry golden test. */
import type { CoachActionInput, GroundActionPorts } from "@/lib/coach/actions";
import type { FoodHit } from "@/lib/coach/executors";
import { ENTRY, REF1, REF2, REF3, STRETCH, TODAY } from "@/tests/coach/action-golden/corpus";

const hit = (over: Partial<FoodHit>): FoodHit => ({
  foodRefId: REF1, name: "Chicken breast, cooked", brand: null, kcalPer100g: 165, prefStatus: null,
  catalogFoodRevisionId: 77, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, portionGrams: 120, ...over,
} as FoodHit);
const CATALOG: Record<string, FoodHit[]> = {
  chicken: [hit({})],
  cake: [hit({ foodRefId: REF2, name: "Cake, chocolate", kcalPer100g: 390, category: ["simple_sugars"] })],
  "protein shake": [hit({ foodRefId: REF3, name: "Protein powder, whey", portionGrams: 30, portionLabel: "1 scoop" } as never)],
  yogurt: [hit({ foodRefId: REF2, name: "Yogurt, plain", portionGrams: null }),
    hit({ foodRefId: REF3, name: "Yogurt, Greek", portionGrams: 150 })],
  plainrice: [hit({ foodRefId: REF2, name: "Rice, plain", portionGrams: null })],
  watermelon: [hit({ foodRefId: REF2, name: "Watermelon, raw", prefStatus: "avoid" })],
  salmon: [hit({ foodRefId: REF3, name: "Salmon, Atlantic", prefStatus: "eats" })],
  nullref: [hit({ foodRefId: null, name: "Unlinked" })],
};

export function groundPorts(over: Partial<GroundActionPorts> = {}): GroundActionPorts {
  let next = 0;
  return {
    searchFoods: async (_u, q, limit) => (CATALOG[q] ?? []).slice(0, limit),
    newActionId: () => `g${(next += 1)}`,
    knownEntries: async () => new Map([[ENTRY, "eggs at 09:00"]]),
    knownReminders: new Map([[STRETCH.id, { ...STRETCH, nextAt: null, lastAt: null, lastResult: null }]]),
    sameNameRefIds: async () => [REF1, REF2, REF3],
    loggedFoods: async () => ({ title: "Eggs", foods: [{ itemId: REF1, name: "Egg, whole, boiled", grams: 100 }, { itemId: REF2, name: "Toast", grams: 40 }] }),
    training: { plan: { days: [{ date: "2026-09-21", workout: "Upper Body" }], workouts: [{ name: "Upper Body", kind: "lift", minutes: 35, guide: null, exercises: ["Push-up", "Superman pull"] }] }, today: TODAY },
    clock: { now: new Date(`${TODAY}T16:00:00Z`), tz: "America/New_York" }, workoutsOn: async () => [],
    shopLines: async () => ({ periodId: REF1, lines: [{ id: REF2, name: "Whole milk", manual: true, checked: false }, { id: REF3, name: "Rice", manual: false, checked: false }] }),
    kitchen: async (_user, typed) => ({ rows: [{ id: REF2, name: "Whole milk" }], foods: typed.map((name) => ({ typed: [name], name, grams: 500 })), refused: [] }), ...over,
  };
}

const it = (name: string, grams?: number) => (grams === undefined ? { name } : { name, grams });
const lm = (slot: string, items: ReturnType<typeof it>[], before = {}, after = {}) =>
  ({ kind: "log_meal", date: TODAY, slot, ...before, items, ...after });
const sm = (from: string, title: string, items: ReturnType<typeof it>[], extra = {}) =>
  ({ kind: "set_slot_meal", from, ...extra, slot: "meal-1", title, items });

export const GROUND_SAMPLES: CoachActionInput[] = [
  lm("meal-1", [it("chicken", 150)], { title: "Chicken" }),
  lm("snack", [it("chicken", 150), it("cake", 80)], {}, { at: "15:30", note: "after the run" }),
  lm("meal-1", [it("mystery", 50)]), lm("meal-1", [it("protein shake", 300)], { title: "Shake" }),
  lm("meal-1", [it("protein shake", 30)], { title: "Shake" }), lm("meal-1", [it("nullref", 30)], { title: "Linked" }),
  { kind: "add_slot_item", date: TODAY, slot: "meal-2", item: { name: "cake", grams: 80 } },
  { kind: "remove_slot_item", date: TODAY, slot: "meal-2", name: "chicken" },
  { kind: "remove_slot_item", date: TODAY, slot: "meal-2", name: "mystery" },
  { kind: "set_slot_item", date: TODAY, slot: "meal-2", name: "cake", grams: 40 },
  { kind: "move_slot", date: TODAY, slot: "meal-3", time: "19:30" },
  { kind: "add_to_avoid", name: "watermelon" }, { kind: "remove_from_avoid", name: "cake" },
  { kind: "add_to_eats", name: "cake" }, { kind: "remove_from_eats", name: "cake" }, { kind: "add_to_eats", name: "mystery" },
  sm(TODAY, "Yogurt bowl", [it("yogurt"), it("chicken")], { through: "2026-09-24", weekdays: [1, 3] }),
  { kind: "set_slot_meal", date: TODAY, slot: "meal-1", items: [it("chicken", 100)] },
  sm(TODAY, "Rice", [it("plainrice")]), sm(TODAY, "Long", [it("chicken", 100)], { through: "2026-11-30" }),
  sm(TODAY, "Back", [it("chicken", 100)], { through: "2026-09-10" }),
  sm(TODAY, "None", [it("chicken", 100)], { through: TODAY, weekdays: [0] }),
  { kind: "delete_entry", entryId: ENTRY }, { kind: "delete_entry", entryId: REF1 },
  { kind: "move_entry", entryId: ENTRY, at: "13:30" },
  { kind: "save_recipe", name: "Bowl", items: [it("chicken", 150), it("cake", 30)] },
  { kind: "save_recipe", name: "Bowl", items: [it("mystery", 150)] },
  { kind: "shift_schedule", date: TODAY, minutes: 30, scope: "remaining" },
  { kind: "log_water", ml: 480 }, { kind: "log_weight", date: TODAY, kg: 58.1 },
  { kind: "update_profile", birthYear: 1992, sex: "female" },
  { kind: "set_targets", dayType: "both", kcal: 2100, proteinG: null },
  { kind: "add_to_shopping_list", names: ["eggs", "oat milk"] },
  { kind: "set_shopping_focus", on: true, days: 10 }, { kind: "set_shopping_focus", on: false },
  { kind: "build_shopping_list" }, { kind: "build_shopping_list", days: 3, people: 2 }, { kind: "build_shopping_list", days: 30 }, { kind: "build_shopping_list", waits: true },
  { kind: "set_day_type", date: "2026-09-21", dayAs: "rest" }, { kind: "set_day_type", date: "2026-09-21", through: "2026-09-23", dayAs: "schedule" }, { kind: "set_day_type", dayAs: "rest" },
  { kind: "move_workout", moves: [{ from: "2026-09-21", to: "2026-09-22" }], everyWeek: true }, { kind: "move_workout", moves: [{ from: "2026-09-22", to: "2026-09-23" }] },
  { kind: "change_exercises", workout: "Upper Body", changes: [{ remove: "Push-up", add: "Pike push-up" }] }, { kind: "change_exercises", workout: "Upper Body", everyWeek: true, changes: [{ remove: "Leg press" }] },
  { kind: "change_runs", sport: "run", start: "2026-09-21", pace: 330, easier: ["2026-09-26"] }, { kind: "change_runs", sport: "ride", stop: true },
  { kind: "log_workout", name: "run", minutes: 30, distance: "3 mi", effort: 6 }, { kind: "log_workout", name: "Leg day", at: "7 am", minutes: 45, sport: "strength" }, { kind: "log_workout", name: "Leg day" },
  { kind: "correct_amount", entryId: ENTRY, items: [{ name: "eggs", grams: 120.04 }] }, { kind: "correct_amount", entryId: ENTRY, items: [{ name: "eggs" }] }, { kind: "correct_amount", entryId: ENTRY }, { kind: "correct_amount", entryId: REF1, items: [{ name: "eggs", grams: 10 }] },
  { kind: "mark_eaten", date: "2026-09-16", slot: "meal-2" }, { kind: "mark_eaten", date: "2026-09-19", slot: "meal-2" }, { kind: "mark_not_eaten", date: "2026-09-17", slot: "meal-5" },
  lm("meal-3", [it("chicken", 150)], { title: "Chicken" }, { instead: true }),
  { kind: "note_meal", how: "add", note: "too salty", entryId: ENTRY }, { kind: "note_meal", how: "add", note: "too salty", entryId: REF1 }, { kind: "note_meal", how: "remove", date: TODAY, slot: "meal-2" }, { kind: "note_meal", how: "add", date: TODAY, slot: "meal-2" }, { kind: "note_meal", how: "remove" },
  { kind: "set_meal_times", times: [{ slot: "meal-2", time: "13:00" }] },
  { kind: "plan_meals", meals: [{ date: TODAY, slot: "meal-4", title: "Chicken", items: [it("chicken", 150)] }, { date: "2026-09-19", slot: "meal-4", title: "Mystery", items: [it("mystery", 150)] }] },
  { kind: "change_shopping_list", wishes: [{ does: "tick", name: "milk" }, { does: "remove", name: "rice" }, { does: "tick", name: "butter" }], unread: ["got it"] },
  { kind: "change_kitchen", wishes: [{ does: "have", name: "500 g rice" }, { does: "gone", name: "milk" }, { does: "gone", name: "butter" }], unread: ["ate it"] },
  { kind: "set_reminder", text: "Stretch", time: "08:00", weekdays: [1, 3] },
  { kind: "set_reminder", text: "Stretch", time: "09:00", weekdays: [1, 3], entryId: STRETCH.id }, { kind: "delete_reminder", ids: [STRETCH.id, STRETCH.id, "3f1b1a2c-0000-4000-8000-000000000778"] },
  { kind: "set_meal_count", count: 5 }, { kind: "set_meal_count", count: 7 },
  { kind: "remove_logged_food", entryId: ENTRY, items: [{ name: "eggs" }] }, { kind: "remove_logged_food", entryId: ENTRY }, { kind: "remove_logged_food", entryId: REF1, items: [{ name: "eggs" }] },
] as CoachActionInput[];
