import type { PlannedPart } from "@/lib/shopping/week/foods";

export type MealIdea = {
  mealKey: string;
  date: string;
  slot: string;
  title: string;
  ingredients: string[];
  steps: string[];
  minutes: number;
};

const amount = (p: PlannedPart) => `${p.qty} ${p.unit} · ${p.name}`;
// The ingredients keep their full labels. Use the short name in directions.
const short = (p: PlannedPart) => p.name.split(",")[0].trim().toLowerCase();
const any = (re: RegExp) => (p: PlannedPart) => re.test(p.name);
const starch = any(/\b(?:rice|barley|potato(?:es)?|quinoa|noodles|pasta|couscous|farro|bulgur)\b/i);
const bread = any(/\b(?:bread|toast|bagel|muffin|tortillas?|wrap|pita|naan)\b/i);
const cream = any(/\b(?:yogurt|yoghurt|skyr|cottage cheese|ricotta)\b/i);
const sweet = any(/\b(?:fruit|apple|banana|grapes?|dates?|mango|raisins?|granola|oats|cereal|peach|orange|pear|melon|pineapple|kiwi)\b|berr(?:ies|y)\b/i);
const coldFinish = any(/\b(?:avocados?|salsa|hummus|guacamole|dressing|olives?|cheese|nuts?|seeds?|almonds?|walnuts?|cashews?)\b/i);
const vegetables = any(/\b(?:broccoli|peppers?|greens|tomatoes?|spinach|cucumber|zucchini|carrots?|asparagus|lettuce|cauliflower|kale)\b/i);
const oil = any(/\boil\b/i);
const savory = any(/\b(?:chicken|turkey|salmon|eggs?|pork|tuna|shrimp|prawns?|beef|steak|halibut|cod|tilapia|tofu|tempeh|lentils?|beans|chickpeas?|edamame|seitan)\b/i);

/** Account foods may have arbitrary names or use any language. For a meal with
 * verified roles use those to organize a plate without guessing how a food is cooked. */
function portionedPlate(rows: PlannedPart[], day: number) {
  const groups = (role: PlannedPart["role"]) => rows.filter(p => p.role === role).map(p => p.name).join(", ");
  const main = groups("protein"), side = groups("carb"), finish = groups("fat");
  if (!main || !side || rows.some(p => !p.role)) return null;
  const last = finish ? ["Measure the remaining portion separately and serve alongside: " + finish + "."] : [];
  if (day % 3 === 0) return { title: "Two-course plate", minutes: 5, steps: [
    "Divide the prepared " + side + " between a small side dish and your plate.",
    "Pair the main portion with " + main + ". Keep the side dish separate for a second course.",
    ...last,
  ] };
  if (day % 3 === 1) return { title: "Lunch box", minutes: 6, steps: [
    "Put the ready-to-eat " + main + " in the largest compartment.",
    "Pack the " + side + " separately to preserve its texture. Combine a little of each as you eat.",
    ...last,
  ] };
  return { title: "Split bowl", minutes: 5, steps: [
    "Arrange the prepared " + side + " along one side of a wide bowl.",
    "Place the " + main + " opposite it. Keep separate until serving.",
    ...last,
  ] };
}

/** Serve only the existing, checked portions of one meal. Never suggest a swap, garnish or added ingredient. */
function recipe(rows: PlannedPart[], day: number): Pick<MealIdea, "title" | "steps" | "minutes"> | null {
  const base = rows.find(cream), main = rows.find(savory);
  if (base && !main && rows.some((p) => p !== base && sweet(p)) &&
      rows.every((p) => p === base || sweet(p) || /\b(?:nuts?|seeds?|almonds?|walnuts?|cashews?)\b/i.test(p.name))) {
    const topping = rows.filter((p) => p !== base).map(short).join(", ");
    return day % 2 ? { title: "Layered breakfast cup", minutes: 5, steps: [
      `Spoon half the ${short(base)} into a tall glass.`,
      `Layer in half the toppings: ${topping}. Repeat both layers and serve.`,
    ] } : { title: "Chilled breakfast bowl", minutes: 5, steps: [
      `Stir the ${short(base)} until smooth and spread it in a shallow bowl.`,
      `Chop any large pieces, then arrange the toppings in strips across the bowl: ${topping}.`,
    ] };
  }
  if (!main || base || rows.some(sweet)) return null;
  const slice = rows.find(bread), grain = rows.find(starch);
  if (main === grain || main === slice) return null;
  if (rows.some((p) => p !== main && p !== slice && p !== grain && ![oil, coldFinish, vegetables].some((test) => test(p)))) return null;
  const extras = rows.filter((p) => p !== main && p !== slice && p !== grain && !oil(p));
  const finish = extras.length ? ` Finish with ${extras.map(short).join(", ")}.` : "";
  const fat = rows.filter(oil).map(short).join(", ");
  if (slice && !grain && /\b(?:tortillas?|wrap|pita|naan)\b/i.test(slice.name)) return {
    title: day % 2 ? "Folded flatbread" : "Crisped flatbread wedges", minutes: 8, steps: [
      `Warm the ${short(slice)} in a dry skillet until pliable. Cut the cooked ${short(main)} into small pieces.`,
      day % 2 ? `Place the ${short(main)} along the center.${finish} Fold in the edges and roll tightly.`
        : `Cut the bread into wedges and crisp both sides. Divide the ${short(main)} over the wedges.${finish}`,
      ...(fat ? [`Use the measured ${fat} as a dip.`] : []),
    ],
  };
  if (slice && !grain) return { title: "Toasted open sandwich", minutes: 8, steps: [
    `Warm the ${short(slice)} in a skillet until the edges crisp.`,
    `Slice or crumble the cooked ${short(main)} over the top.${finish}${fat ? ` Drizzle with the measured ${fat}.` : ""}`,
  ] };
  if (!grain && !slice && extras.some(vegetables)) {
    const greens = extras.filter(vegetables).map(short).join(", ");
    const other = extras.filter((p) => !vegetables(p)).map(short).join(", ");
    return { title: "Chopped " + short(main) + " salad", minutes: 7, steps: [
      `Cut the ready-to-eat ${greens} into bite-sized pieces and spread across a plate.`,
      `Break up the cooked ${short(main)} and scatter on top.${other ? " Add the " + other + "." : ""}`,
      fat ? `Drizzle with the measured ${fat} and toss.` : "Toss gently and serve.",
    ] };
  }
  if (!grain || slice) return null;
  const prep = /\b(?:lentils?|beans|chickpeas?|edamame)\b/i.test(main.name)
    ? `Break up any clumps in the cooked ${short(main)}.` : `Cut or flake the cooked ${short(main)} into small pieces.`;
  if (day % 3 === 2) return { title: "Skillet hash with " + short(main) + " and " + short(grain), minutes: 10, steps: [
    `${prep} Roughly chop the cooked ${short(grain)} if the pieces are large.`,
    `Heat a wide nonstick pan on medium${fat ? " with the measured " + fat : ""}. Toss the ${short(main)} with the ${short(grain)} in the pan.`,
    `Spread into one layer and leave for a minute. Stir and repeat until hot throughout.${finish}`,
  ] };
  if (day % 3 === 1) return { title: "Crispy skillet bowl", minutes: 12, steps: [
    `${prep} Heat a nonstick pan on medium${fat ? ` with the measured ${fat}` : ""}.`,
    `Press the cooked ${short(grain)} into a thin layer. Let the edges crisp, then turn in sections.`,
    `Fold in the ${short(main)} and heat through.${finish}`,
  ] };
  const avocado = extras.find(any(/\bavocados?\b/i));
  const finishing = avocado && extras.length === 1
    ? ` Mash the ${short(avocado)} with a fork and spoon it over the top.` : finish;
  return { title: `Warm ${short(grain)} bowl`, minutes: 8, steps: [
    `${prep} Warm the ${short(grain)} and ${short(main)} separately.`,
    `Fluff or break up the ${short(grain)}${fat ? ` and toss with the measured ${fat}` : ""}. Arrange the ${short(main)} on top.${finishing}`,
  ] };
}

export function quickMeals(cleared: readonly PlannedPart[]): MealIdea[] {
  const grouped = new Map<string, PlannedPart[]>();
  for (const p of cleared) {
    const rows = grouped.get(p.mealKey) ?? [];
    rows.push(p); grouped.set(p.mealKey, rows);
  }
  return [...grouped.values()].flatMap((rows) => {
    const { of, mealKey } = rows[0];
    if (!of || rows.length < 2 || rows.some((p) => p.mark !== null || p.dropped || !p.of || p.of.localDate !== of.localDate
      || p.of.slotId !== of.slotId || p.of.recipeId !== null || p.of.recipeRevisionId !== null
      || !p.unit || !Number.isFinite(p.qty) || p.qty <= 0 || /\b(?:dry|uncooked|powder|frozen|flour|vinegar|soup|stock|broth|sauce|extract|juice|milk|syrup|chips|cakes?|mix|seasoning)\b/i.test(p.name)
      || (/\braw\b/i.test(p.name) && (savory(p) || starch(p) || p.role === "protein")))) return [];
    const day = Date.parse(of.localDate + "T00:00:00Z") / 86_400_000;
    const index = day + Number(of.slotId.match(/\d+$/)?.[0] ?? 0);
    const named = rows.every(p => [savory, starch, coldFinish, vegetables, sweet, cream, oil, bread].some(test => test(p)));
    const dish = (named && recipe(rows, index)) || portionedPlate(rows, index);
    if (!dish) return [];
    return [{ mealKey, date: of.localDate, slot: of.slotId.replace(/^meal-/, "Meal "), ingredients: rows.map(amount), ...dish }];
  });
}
