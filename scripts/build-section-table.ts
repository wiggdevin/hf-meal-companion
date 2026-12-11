/**
 * One-off generator for lib/foods/section-table.json (Phase 20 1a, spec D8): a first pass from the
 * FOOD_DB `category`, corrected by hand below for where a US supermarket shelves each item AS BOUGHT.
 * Run once: `pnpm exec tsx scripts/build-section-table.ts`. The JSON is then edited directly.
 */
import { writeFileSync } from "node:fs";
import { FOOD_DB } from "../lib/food-db";

const BY_CATEGORY: Record<string, string> = {
  vegetable: "produce", fruit: "produce", protein: "protein", dairy: "dairy_eggs",
  "dairy-free": "dairy_eggs", carb: "grains", fat: "pantry", condiment: "spices_condiments",
  sweet: "snacks", supplement: "pantry", drink: "drinks", meal: "other",
};

const FIX: Record<string, string[]> = {
  dairy_eggs: ["egg-whole-large", "egg-hard-boiled", "egg-scrambled", "egg-fried", "egg-white", "egg-yolk",
    "butter", "margarine"],
  pantry: ["whey-protein-powder", "ghee", "coconut-milk-canned", "tuna-canned-in-water-light",
    "tuna-canned-in-oil-light", "albacore-tuna-canned-in-water", "canned-salmon-pink", "sardines-canned-in-oil",
    "anchovies-canned", "corn-canned", "pumpkin-canned", "tomato-sauce", "crushed-tomatoes-canned", "tomato-paste",
    "marinara-sauce", "bamboo-shoots-canned", "peaches-canned-in-juice", "pineapple-canned-in-juice",
    "fruit-cocktail-canned", "applesauce-unsweetened", "hominy-canned", "raisins", "dried-cranberries",
    "dried-apricots", "prunes", "dates-medjool", "olives-black", "olives-green", "coconut-shredded",
    "seaweed-nori", "wakame-seaweed", "black-beans-cooked", "pinto-beans-cooked", "kidney-beans-cooked",
    "chickpeas-cooked", "lentils-cooked", "white-beans-cooked", "navy-beans-cooked", "refried-beans",
    "baked-beans", "hummus", "fava-beans-cooked", "pigeon-peas-toor-dal-cooked", "mung-beans-moong-dal-cooked",
    "black-gram-urad-dal-cooked", "split-peas-cooked", "adzuki-beans-cooked", "black-eyed-peas-cooked",
    "almonds", "walnuts", "cashews", "pecans", "pistachios", "peanuts", "macadamia-nuts", "hazelnuts",
    "brazil-nuts", "pine-nuts", "chicken-broth", "chocolate-chips", "marshmallows", "pudding-chocolate", "jello",
    "beef-stew", "chili-con-carne", "clam-chowder", "chicken-soup-homemade", "vegetable-soup", "lentil-soup",
    "baby-food-pouch-vegetable", "bone-broth-protein"],
  spices_condiments: ["mayonnaise", "light-mayonnaise", "ranch-dressing", "italian-dressing", "caesar-dressing",
    "blue-cheese-dressing", "pesto", "salsa", "pickles-dill", "sauerkraut", "kimchi", "miso-paste",
    "avocado-mayo-primal"],
  bakery: ["white-bread", "whole-wheat-bread", "sourdough-bread", "rye-bread", "multigrain-bread", "bagel-plain",
    "english-muffin", "croissant", "hamburger-bun", "dinner-roll", "pita-bread", "naan", "flour-tortilla",
    "corn-tortilla", "cornbread", "biscuit", "chapati-roti", "chocolate-chip-cookie", "oatmeal-cookie", "brownie",
    "chocolate-cake", "cheesecake", "donut-glazed", "muffin-blueberry", "banana-bread", "cinnamon-roll",
    "apple-pie", "pumpkin-pie"],
  snacks: ["rice-cake", "saltine-crackers", "graham-crackers", "wheat-crackers", "popcorn-air-popped",
    "tortilla-chips", "potato-chips", "pretzels", "beef-jerky", "beef-stick", "pork-rinds", "mixed-nuts",
    "trail-mix", "granola-bar", "granola-bar-soft-peanut-butter", "fruit-pouch", "cheese-crackers-goldfish",
    "oreo-cookie", "pop-tart"],
  frozen: ["ice-cream-vanilla", "ice-cream-chocolate", "frozen-yogurt", "edamame-cooked", "french-fries",
    "hash-browns", "tater-tots", "sweet-potato-fries", "pancake", "waffle", "french-toast", "pizza-cheese",
    "pizza-pepperoni", "chicken-nuggets", "burrito-bean-and-cheese", "burrito-beef", "breakfast-burrito",
    "onion-rings", "mozzarella-sticks", "egg-roll", "spring-roll", "corn-dog", "chicken-tenders",
    "shrimp-breaded-and-fried", "fish-sticks", "lasagna", "spaghetti-with-meat-sauce", "chicken-pot-pie",
    "enchilada-cheese", "dumplings-potato-cheese-pierogi", "falafel"],
  grains: ["ramen-noodles", "macaroni-and-cheese", "overnight-oats"],
  produce: ["avocado", "tofu-firm", "tempeh", "natto", "guacamole", "coleslaw", "fruit-salad", "potato-baked-with-skin",
    "potato-boiled-peeled", "mashed-potatoes", "sweet-potato-baked", "sweet-potato-boiled", "plantain-cooked",
    "cassava-raw", "taro-cooked", "yam-cooked", "breadfruit", "green-plantain-boiled"],
  drinks: ["oat-milk-latte", "om-hot-chocolate-mix", "kombucha"],
};

const fix = new Map<string, string>();
for (const [section, ids] of Object.entries(FIX)) for (const id of ids) fix.set(id, section);

const table: Record<string, string> = {};
for (const row of FOOD_DB) table[row.id] = fix.get(row.id) ?? BY_CATEGORY[row.category] ?? "other";
writeFileSync("lib/foods/section-table.json", JSON.stringify(table, null, 2) + "\n");
console.log(Object.entries(table).reduce<Record<string, number>>((a, [, s]) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {}));
