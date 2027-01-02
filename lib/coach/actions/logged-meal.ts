// The foods of a logged meal, for the actions that change them in place: which foods they mean, and why a meal cannot be changed.
import type { GroundKit, LoggedFoods } from "@/lib/coach/actions/spec";
import { foodNamed } from "@/lib/coach/food-names";

type Asked = { question: string };
type Food = LoggedFoods["foods"][number];

/** `change` is what the action does, as in "I cannot correct the amounts in Lunch". */
export async function loggedMeal(kit: GroundKit, entryId: string, what: string, change: string): Promise<LoggedFoods | Asked> {
  const meal = kit.ports.loggedFoods ? await kit.ports.loggedFoods(kit.userId, entryId).catch((e: unknown) => { console.warn("coach could not read the foods of an entry", e); return undefined; }) : undefined;
  if (meal === undefined) return { question: `I could not read the foods of ${what} just now, so I changed nothing. Please ask me again.` };
  if (!meal) return { question: `${what} is still being saved, so I changed nothing. Please ask me again in a moment.` };
  if (meal.fixed) return { question: `${meal.fixed === "logged_by" ? `${what} was logged from a photo, a label or by voice, so I cannot ${change} it.` : `I cannot ${change} ${what}, because the data of ${meal.fixed.food} is not complete.`} To change it, delete it and log it again.` };
  return meal;
}

/** The food of the meal for each name, or the question which one they mean. `grams` tells two of the same food apart. */
export function foodsMeant(meal: LoggedFoods, what: string, asked: readonly { name: string; grams?: number }[]): Food[] | Asked {
  const held = asked.map(({ name, grams }) => foodNamed(meal.foods, name, meal.title) ?? (grams ? foodNamed(meal.foods.filter((food) => Math.abs(food.grams - grams) < 1), name, "") : null)), unclear = held.findIndex((food, i) => !food || held.indexOf(food) !== i);
  return unclear < 0 ? held as Food[]
    : { question: `I could not tell which food is "${asked[unclear].name}". ${what} has ${meal.foods.map((f) => `${f.name} (${f.grams} g)`).join(", ")}. Which one do you mean?` };
}
