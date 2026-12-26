// Invented sample data for one day. It belongs to no account. Recipes are the app's own 24 (recipes.json).
import { readFileSync } from "node:fs";
export const recipes = JSON.parse(readFileSync(new URL("./recipes.json", import.meta.url), "utf8"));
// Three recipes are clearer here than in the app: raw against cooked weight, and when an egg is done.
const say = { "easy-egg-spinach-breakfast-plates": [0, "Lower the raw eggs into simmering water and cook for 10 minutes, until the whites and yolks are firm. Cool them in cold water and peel."], "salmon-broccoli-lemon-quinoa-plates": [0, "Start with raw fillets, about a third heavier than the cooked weight in the list. Bake them on a lined tray at 400°F (200°C) for 12 to 15 minutes, until they flake and reach 145°F (63°C) in the thickest part."] };
for (const r of recipes) {
  if (say[r.id]) r.steps[say[r.id][0]] = say[r.id][1];
  for (const l of r.lines) if (/^(sirloin steak|cooked salmon)$/.test(l[0])) l[0] = l[0].replace("cooked ", "") + ", cooked weight";
  // Each time named in a step is a timer of its own: [what the step says, minutes]. "12 to 15 minutes" starts at 12.
  r.timers = r.steps.map((t) => [...t.matchAll(/(boiled for )?(\d+)(?: to (\d+))? minutes/g)].filter((m) => !m[1]).map((m) => [m[3] ? `${m[2]} to ${m[3]} min` : `${m[2]} min`, +m[2]]));
}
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
// What each dish holds, for allergies and food rules. Recipes read it from their own lines.
const holds = { oats: "milk peanut oats", yogurt: "milk treenut wheat honey", bowl: "chicken meat", nuts: "treenut peanut cashew", shrimp: "shellfish shrimp", poke: "fish tuna soy sesame", salad: "milk treenut", tofu: "soy sesame tofu", fish: "fish", pastad: "wheat milk", stew: "beef meat wheat", tacos: "beef meat milk", stirfry: "beef meat soy wheat", turkeyd: "turkey meat wheat" };
const reads = [[/milk|yogurt|parmesan/i, "milk"], [/egg/i, "egg"], [/salmon|tuna/i, "fish"], [/salmon/i, "salmon"], [/tuna/i, "tuna"], [/tofu/i, "soy tofu"], [/pasta|bread/i, "wheat"], [/beef|sirloin/i, "beef meat"], [/chicken/i, "chicken meat"], [/oats/i, "oats"]];
for (const [id, d] of Object.entries(dishes)) { const r = recipes.find((x) => x.id === id); d.has = r ? [...new Set(r.lines.flatMap(([n]) => reads.filter(([re]) => re.test(n)).flatMap(([, t]) => t.split(" "))))] : holds[id].split(" "); }
// What is on the plate: name, grams, kcal. The kcal add up to the dish.
const plate = {
  oats: "Rolled oats 60 227, Milk 200 100, Banana 60 53, Mixed berries 100 54", yogurt: "Greek yogurt 200 118, Mixed fruit 100 57, Granola 15 70, Honey 11 33",
  bowl: "Chicken breast 145 239, White rice 160 208, Broccoli 90 31, Red pepper 40 11, Olive oil 14 124", nuts: "Mixed nuts 35 212, Dried fruit 31 94",
  shrimp: "Shrimp 170 168, White rice 180 234, Olive oil 15 133, Peppers 94 29", poke: "Tuna 130 169, White rice 170 221, Avocado 50 80, Edamame 40 48, Soy and sesame 12 22",
  salad: "Avocado 100 160, White cheese 45 119, Walnuts 15 98, Olive oil 7 64, Leaves 80 14", tofu: "Firm tofu 150 216, White rice 170 221, Olive oil 5 44, Broccoli 90 32, Soy sauce 15 15",
  fish: "White fish 200 210, Olive oil 17 150, Spinach 150 35, Lemon 10 3", pastad: "Pasta 280 417, Olive oil 10 88, Parmesan 12 48, Tomatoes 180 29",
  stew: "Beef 130 282, Potatoes 180 157, Stock and flour 120 32, Carrots 60 25", tacos: "Beef 120 260, Corn tortillas 75 164, Cheese 25 100, Avocado 40 64, Salsa 60 24",
  stirfry: "Beef 130 282, Noodles 110 152, Olive oil 5 44, Peppers 100 31, Soy sauce 12 12", turkeyd: "Turkey breast 160 235, Potatoes 200 174, Gravy 60 62, Olive oil 5 44, Carrots 80 33",
};
export const parts = {
  ...Object.fromEntries(Object.entries(plate).map(([id, t]) => [id, t.split(", ").map((x) => { const [, n, g, k] = x.match(/^(.+) (\d+) (\d+)$/); return [n, +g, +k]; })])),
  ...Object.fromEntries(recipes.map((r) => [r.id, r.lines.filter((l) => l[3] || l[0] !== "water").map(([n, g, , k]) => [n[0].toUpperCase() + n.slice(1), g / r.servings, k / r.servings])])),
};
for (const [id, p] of Object.entries(parts)) { const sum = p.reduce((a, x) => a + x[2], 0); if (Math.abs(sum - dishes[id].kcal) > 4) throw new Error(`${id}: parts add to ${sum}, dish says ${dishes[id].kcal}`); }
// What steps in when a rule blocks a dish, in order. Each list ends with a dish that holds none of the listed allergens.
export const instead = {
  breakfast: ["oats", "yogurt", "easy-egg-quinoa-breakfast-bowls", "black-bean-pepper-rice-bowls"], snack: ["yogurt", "nuts", "egg-carrot-tomato-snack-boxes", "chicken-tomato-carrot-snack-plates", "lentil-carrot-tomato-stew"],
  main: ["bowl", "tofu", "fish", "shrimp", "turkeyd", "stew", "black-bean-pepper-rice-bowls", "chickpea-spinach-stew", "lentil-carrot-tomato-stew"],
};
export const target = { kcal: 2195, p: 150, c: 230, f: 75 };
// State keys that switch a food rule on. Areas add their own with `export const blocks`.
export const blocks = {};
export const slots = [["breakfast", "Breakfast", "7:30 AM"], ["snack1", "Morning snack", "10:15 AM"], ["lunch", "Lunch", "1:00 PM"], ["snack2", "Afternoon snack", "4:00 PM"], ["dinner", "Dinner", "7:00 PM"]];
// Saturday is today. Dinners for the week ahead.
export const week = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"];
export const state = {
  breakfast: "oats", snack1: "yogurt", lunch: "bowl", snack2: "nuts", dinner: "shrimp",
  "ate.breakfast": "1", "ate.snack1": "1",
  "w.Sun": "turkeyd", "w.Mon": "tofu", "w.Tue": "stirfry", "w.Wed": "fish", "w.Thu": "pastad", "w.Fri": "tacos",
  "goal.kcal": "2195", "goal.p": "150", "goal.c": "230", "goal.f": "75",
  "w.Sun.breakfast": "banana-yogurt-overnight-oats", "w.Sun.snack1": "yogurt", "w.Sun.lunch": "chicken-chickpea-spinach-salad", "w.Sun.snack2": "nuts",
  "w.Mon.breakfast": "oats", "w.Mon.snack1": "yogurt", "w.Mon.lunch": "poke", "w.Mon.snack2": "chicken-tomato-carrot-snack-plates",
  "w.Tue.breakfast": "banana-yogurt-overnight-oats", "w.Tue.snack1": "yogurt", "w.Tue.lunch": "quick-salmon-quinoa-lunch-bowls", "w.Tue.snack2": "nuts",
  "w.Wed.breakfast": "oats", "w.Wed.snack1": "yogurt", "w.Wed.lunch": "tuna-tomato-rice-bowls", "w.Wed.snack2": "nuts",
  "w.Thu.breakfast": "banana-yogurt-overnight-oats", "w.Thu.snack1": "yogurt", "w.Thu.lunch": "black-bean-pepper-rice-bowls", "w.Thu.snack2": "nuts",
  "w.Fri.breakfast": "oats", "w.Fri.snack1": "yogurt", "w.Fri.lunch": "tofu", "w.Fri.snack2": "nuts",  water: "4", store: "corner", budget: "75", miles: "12.6", "got.eggs": "1", "got.spinach": "1", "got.berries": "1",
};
// The shopping list. The first eight are on it at the start, three of them in the cart; prices are made up and add to 58.08.
// The rest join when a recipe or a person adds them (add.<key>). Fields: key, name, how much, price, cut-out or null, aisle.
export const cart = [
  ["salmon", "Salmon fillet", "1½ lb", 17.97, "salmon-wild-sockeye-cooked", "Fish and meat"], ["eggs", "Eggs", "1 dozen", 4.49, "egg-whole-large", "Dairy and eggs"],
  ["yogurt", "Greek yogurt", "32 oz", 5.79, "greek-yogurt-plain-nonfat", "Dairy and eggs"], ["chicken", "Chicken breast", "2 lb", 11.98, "chicken-breast-roasted", "Fish and meat"],
  ["spinach", "Spinach", "10 oz", 3.49, "spinach-cooked", "Produce"], ["berries", "Blueberries", "1 pint", 4.99, "blueberries", "Produce"],
  ["broccoli", "Broccoli", "2 heads", 3.38, "broccoli-cooked", "Produce"], ["rice", "White rice", "3 lb", 5.99, "white-rice-cooked", "Pantry"],
];
export const extras = [
  ["lemon", "Lemons", "2", 1.38, null, "Produce"], ["tomato", "Tomatoes", "1 lb", 2.49, null, "Produce"], ["carrots", "Carrots", "1 lb", 1.49, null, "Produce"], ["onion", "Onions", "1 lb", 1.29, null, "Produce"], ["pepper", "Red peppers", "2", 2.98, null, "Produce"], ["banana", "Bananas", "6", 1.74, "banana", "Produce"], ["avocado", "Avocados", "2", 2.58, "avocado", "Produce"],
  ["steak", "Sirloin steak", "1 lb", 10.99, null, "Fish and meat"], ["beef", "Lean ground beef", "1 lb", 7.49, "ground-beef-90-10-cooked", "Fish and meat"], ["shrimp", "Shrimp", "12 oz", 8.99, null, "Fish and meat"], ["cod", "White fish", "1 lb", 9.99, "cod-cooked", "Fish and meat"], ["turkey", "Turkey breast", "1 lb", 8.49, "turkey-breast-roasted", "Fish and meat"],
  ["milk", "2% milk", "½ gallon", 2.99, null, "Dairy and eggs"], ["parmesan", "Parmesan", "5 oz", 4.29, null, "Dairy and eggs"], ["tofu", "Firm tofu", "14 oz", 2.79, "tofu-firm", "Dairy and eggs"],
  ["crushed", "Crushed tomatoes", "28 oz", 2.29, null, "Pantry"], ["quinoa", "Quinoa", "16 oz", 4.99, "quinoa-cooked", "Pantry"], ["tuna", "Canned tuna", "2 cans", 3.58, "tuna-canned-in-water-light", "Pantry"], ["pasta", "Whole-wheat pasta", "16 oz", 1.99, null, "Pantry"], ["oats", "Rolled oats", "42 oz", 4.49, "oatmeal-cooked", "Pantry"], ["bread", "Whole-wheat bread", "1 loaf", 3.99, "whole-wheat-bread", "Pantry"], ["beans", "Black beans", "2 cans", 1.98, "black-beans-cooked", "Pantry"], ["chickpeas", "Chickpeas", "2 cans", 1.98, "chickpeas-cooked", "Pantry"], ["lentils", "Lentils", "1 lb", 2.19, "lentils-cooked", "Pantry"], ["oil", "Olive oil", "17 oz", 8.99, "olive-oil", "Pantry"], ["almonds", "Almonds", "8 oz", 5.49, "almonds", "Pantry"],
];
const itemFor = [[/salmon/, "salmon"], [/egg/, "eggs"], [/yogurt/, "yogurt"], [/chickpea/, "chickpeas"], [/chicken/, "chicken"], [/spinach/, "spinach"], [/broccoli/, "broccoli"], [/rice/, "rice"], [/lemon/, "lemon"], [/crushed/, "crushed"], [/tomato/, "tomato"], [/carrot/, "carrots"], [/onion/, "onion"], [/pepper/, "pepper"], [/banana/, "banana"], [/sirloin/, "steak"], [/beef/, "beef"], [/milk/, "milk"], [/parmesan/i, "parmesan"], [/tofu/, "tofu"], [/quinoa/, "quinoa"], [/tuna/, "tuna"], [/pasta/, "pasta"], [/oats/, "oats"], [/bread/, "bread"], [/bean/, "beans"], [/lentil/, "lentils"], [/oil/, "oil"]];
// The list item a recipe line needs, or null for water.
export const itemOf = (name) => itemFor.find(([re]) => re.test(name))?.[1] ?? null;
const sold = { almonds: "treenut", shrimp: "shellfish shrimp", cod: "fish", turkey: "turkey meat" };
export const items = [...cart, ...extras].map((x, i) => ({ key: x[0], price: x[3], base: i < cart.length, has: sold[x[0]] ? sold[x[0]].split(" ") : [...new Set(reads.filter(([re]) => re.test(x[1])).flatMap(([, t]) => t.split(" ")))] }));
// The same basket at three made-up stores: each price times this, rounded to the cent.
export const stores = { corner: ["Corner Market", 1], bay: ["Bay Grocery", 0.96], hill: ["Hill Street Foods", 1.08] };
