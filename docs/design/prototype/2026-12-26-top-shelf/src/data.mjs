// Invented sample data for one day. It belongs to no account. Recipes are the app's own 24 (recipes.json).
import { readFileSync } from "node:fs";
export const recipes = JSON.parse(readFileSync(new URL("./recipes.json", import.meta.url), "utf8"));
// Real cut-outs that stand for an ingredient. A recipe shows what goes in it; only a true dish photo may stand for the dish.
const cutFor = [[/ground beef/, "ground-beef-90-10-cooked"], [/lentil/, "lentils-cooked"], [/chickpea/, "chickpeas-cooked"], [/black bean/, "black-beans-cooked"], [/chicken/, "chicken-breast-roasted"], [/tuna/, "tuna-canned-in-water-light"], [/salmon/, "salmon-wild-sockeye-cooked"], [/tofu/, "tofu-firm"], [/egg/, "egg-whole-large"], [/oats/, "oatmeal-cooked"], [/yogurt/, "greek-yogurt-plain-nonfat"], [/banana/, "banana"], [/bread/, "whole-wheat-bread"], [/rice/, "white-rice-cooked"], [/quinoa/, "quinoa-cooked"], [/broccoli/, "broccoli-cooked"], [/spinach/, "spinach-cooked"], [/olive oil/, "olive-oil"]];
export const cutOf = (name) => cutFor.find(([re]) => re.test(name))?.[1] ?? null;
const photoFor = { "tomato-pepper-pasta": "pasta", "sirloin-roast-carrot-quinoa-plates": "beef-steak", "sirloin-tomato-broccoli-skillet": "beef-steak", "quick-sirloin-quinoa-lunch-bowls": "beef-steak" };
for (const r of recipes) {
  r.photo = photoFor[r.id] ?? null;
  const cuts = r.lines.map(([n]) => cutOf(n)).filter(Boolean);
  r.cuts = cuts.length > 1 ? cuts.filter((c) => c !== "olive-oil").slice(0, 3) : cuts;
  r.time = r.total > 240 ? `${r.active} min, then overnight` : `${r.total} min`;
}
const dish = (name, kcal, p, c, f, photo, time) => ({ name, kcal, p, c, f, photo, cuts: [], time });
// Every dish the day can hold, by id. Recipes join under their own id, per serving.
export const dishes = {
  oats: dish("Oats and berries", 434, 24, 62, 10, "oats-porridge"),
  yogurt: dish("Yogurt and fruit", 278, 22, 34, 6, "yogurt-fruit"),
  bowl: dish("Chicken rice bowl", 613, 52, 56, 20, "rice-bowl"),
  nuts: dish("Nuts and dried fruit", 306, 8, 28, 18, "nuts-fruit-snack"),
  shrimp: dish("Shrimp skewers and rice", 564, 44, 50, 21, "shrimp"),
  poke: dish("Tuna poke bowl", 540, 41, 58, 16, "sushi-poke"),
  salad: dish("Avocado and leaf salad", 455, 14, 32, 30, "salad"),
  tofu: dish("Crispy tofu and rice", 528, 27, 63, 18, "tofu"),
  fish: dish("White fish and spinach", 398, 46, 9, 19, "white-fish"),
  pastad: dish("Tomato pasta", 582, 21, 88, 16, "pasta"),
  stew: dish("Beef stew", 496, 38, 41, 20, "soup-stew"),
  tacos: dish("Beef tacos", 612, 36, 54, 28, "tacos-burrito"),
  stirfry: dish("Beef stir-fry", 521, 40, 38, 23, "stir-fry"),
  turkeyd: dish("Turkey and roast vegetables", 548, 51, 44, 18, "turkey"),
  ...Object.fromEntries(recipes.map((r) => [r.id, { name: r.name, kcal: r.per.kcal, p: r.per.protein, c: r.per.carbs, f: r.per.fat, photo: r.photo, cuts: r.cuts, time: r.time }])),
};
export const target = { kcal: 2195, p: 150, c: 230, f: 75 };
export const slots = [["breakfast", "Breakfast", "7:30 AM"], ["snack1", "Morning snack", "10:15 AM"], ["lunch", "Lunch", "1:00 PM"], ["snack2", "Afternoon snack", "4:00 PM"], ["dinner", "Dinner", "7:00 PM"]];
// Saturday is today. Dinners for the week ahead.
export const week = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"];
export const state = {
  breakfast: "oats", snack1: "yogurt", lunch: "bowl", snack2: "nuts", dinner: "shrimp",
  "ate.breakfast": "1", "ate.snack1": "1",
  "w.Sun": "turkeyd", "w.Mon": "tofu", "w.Tue": "stirfry", "w.Wed": "fish", "w.Thu": "pastad", "w.Fri": "tacos",
  water: "4", "got.eggs": "1", "got.spinach": "1", "got.berries": "1",
};
// Trip of 8 items, 3 in the cart. Prices are made up and add to 58.08.
export const cart = [
  ["salmon", "Salmon fillet", "1½ lb", 17.97, "salmon-wild-sockeye-cooked", "Protein"], ["eggs", "Eggs", "1 dozen", 4.49, "egg-whole-large", "Protein"],
  ["yogurt", "Greek yogurt", "32 oz", 5.79, "greek-yogurt-plain-nonfat", "Protein"], ["chicken", "Chicken breast", "2 lb", 11.98, "chicken-breast-roasted", "Protein"],
  ["spinach", "Spinach", "10 oz", 3.49, "spinach-cooked", "Produce"], ["berries", "Blueberries", "1 pint", 4.99, "blueberries", "Produce"],
  ["broccoli", "Broccoli", "2 heads", 3.38, "broccoli-cooked", "Produce"], ["rice", "White rice", "3 lb", 5.99, "white-rice-cooked", "Pantry"],
];
