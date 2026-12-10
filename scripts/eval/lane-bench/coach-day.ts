/**
 * The coach_tools lane's synthetic day (2026-12-09): one D0 account day with no real person's data,
 * rendered through the production `renderCoachContext`, so the model reads the same YOUR DAY block
 * shape a live turn sends. Targets and meals are invented round numbers.
 */
import type { CoachContext } from "@/lib/server/coach-context";

const macros = (kcal: number, protein: number, carbs: number, fat: number) => ({ kcal, protein, carbs, fat });
const line = (m: ReturnType<typeof macros>) => `${m.kcal} kcal ${m.protein}P ${m.carbs}C ${m.fat}F`;

const meal1 = macros(430, 32, 45, 12);
const meal2 = macros(541, 52, 56, 13);
const meal3 = macros(610, 45, 60, 20);

export const BENCH_DATE = "2026-12-09";

export const BENCH_COACH_DAY: CoachContext = {
  now: `${BENCH_DATE}T11:00:00.000Z`, tz: "UTC", date: BENCH_DATE,
  day: {
    date: BENCH_DATE, dayType: "rest",
    targets: macros(2000, 140, 200, 70),
    consumed: meal1,
    remaining: macros(1570, 108, 155, 58),
    consumedPartial: false,
    stillToEat: "1570 kcal left, 108 g protein, 155 g carbs, 58 g fat",
    slots: [
      { slot: "meal-1", label: "Meal 1", title: "Oats, eggs and berries", time: "08:00", state: "eaten",
        items: ["60 g Oats", "2 Eggs", "80 g Blueberries"], macros: line(meal1), totals: meal1 },
      { slot: "meal-2", label: "Meal 2", title: "Chicken, brown rice and broccoli", time: "12:30",
        state: "pending", items: ["150 g Chicken breast - 248 kcal 46P 0C 5F",
          "1 cup Brown rice - 216 kcal 5P 45C 2F", "150 g Broccoli - 51 kcal 4P 10C 1F"],
        macros: line(meal2), totals: meal2 },
      { slot: "meal-3", label: "Meal 3", title: "Salmon, potatoes and green beans", time: "18:30",
        state: "pending", items: ["150 g Salmon - 312 kcal 31P 0C 20F",
          "250 g Potatoes - 193 kcal 5P 44C 0F", "150 g Green beans - 47 kcal 3P 11C 0F"],
        macros: line(meal3), totals: meal3 },
    ],
    entries: [{ entryId: "e1", at: "08:10", slot: "meal-1", name: "Oats, eggs and berries",
      items: ["60 g Oats", "2 Eggs", "80 g Blueberries"], macros: line(meal1) }],
  },
  lists: { eats: ["Chicken breast", "Brown rice", "Salmon", "Eggs", "Oats"], avoid: ["Peanuts"],
    eatsMore: 0, avoidMore: 0 },
  recipes: [], recipesMore: 0,
};
