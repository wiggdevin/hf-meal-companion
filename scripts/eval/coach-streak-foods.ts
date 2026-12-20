export type StreakFood = {
  sourceId: string; description: string; role: "protein" | "carb" | "fat"; per100g: Record<string, number>;
  list?: "eats" | "avoid"; allergenTags?: string[]; ingredients?: string; checked?: string[];
};
export const STREAK_SOURCE = "fdc_sr_legacy";
export const LEGACY_STREAK_SOURCE = "fdc_branded";
export const STREAK_PREFIX = "streak-";
const CHK = ["gluten", "dairy", "apple"];
const chk = (ingredients: string, list?: "eats" | "avoid") => ({ ingredients, checked: CHK, ...(list ? { list } : {}) });
type Row = [string, string, StreakFood["role"], number, number, number, number, Partial<StreakFood>?];
const ROWS: Row[] = [
  ["chicken", "Chicken breast, roasted", "protein", 165, 31, 0, 3.6, { list: "eats" }],
  ["turkey", "Turkey breast, roasted", "protein", 135, 30, 0, 1, { list: "eats" }],
  ["tuna", "Tuna, light, canned in water", "protein", 116, 25.5, 0, 0.8, chk("Light tuna, water, salt.", "eats")],
  ["salmon", "Salmon, cooked", "protein", 206, 22, 0, 12, { list: "eats" }],
  ["shrimp", "Shrimp, cooked", "protein", 99, 24, 0.2, 0.3, { list: "eats" }],
  ["beef", "Sirloin steak, grilled", "protein", 217, 27, 0, 12, { list: "eats" }],
  ["eggs", "Eggs, cooked", "protein", 155, 12.6, 1.1, 10.6, { list: "eats" }],
  ["egg-whites", "Egg whites, cooked", "protein", 52, 10.9, 0.7, 0.2, { list: "eats" }],
  ["pork", "Pork tenderloin, roasted", "protein", 143, 26, 0, 3.5, { list: "eats" }],
  ["tofu", "Tofu, firm", "protein", 144, 17.3, 2.8, 8.7, chk("Soybeans, water, calcium sulfate.")],
  ["smoked-tofu", "Smoked tofu", "protein", 170, 19, 3, 9, chk("Soybeans, water, salt.")],
  ["greek-yogurt", "Greek yogurt, plain", "protein", 97, 9, 3.9, 5, { allergenTags: ["dairy"] }],
  ["ground-beef", "Ground beef, cooked", "protein", 217, 26, 0, 11.7],
  ["bacon", "Bacon, pan-fried", "protein", 541, 37, 1.4, 42,
    chk("Pork, water, salt, sodium phosphate, sodium erythorbate, sodium nitrite.")],
  ["cheddar", "Cheese, cheddar", "fat", 403, 25, 1.3, 33, { ingredients: "Pasteurized milk, cheese culture, salt, enzymes." }],
  ["rice", "Rice, white, cooked", "carb", 130, 2.7, 28, 0.3, { list: "eats" }],
  ["sweet-potato", "Sweet potato, baked", "carb", 90, 2, 20.7, 0.2, { list: "eats" }],
  ["banana", "Banana, raw", "carb", 89, 1.1, 22.8, 0.3, { list: "eats" }],
  ["tortilla", "Corn tortilla", "carb", 218, 5.7, 44.6, 2.9, chk("Corn masa flour, water, lime.", "eats")],
  ["avocado", "Avocado, raw", "fat", 160, 2, 8.5, 14.7, { list: "eats" }],
  ["olive-oil", "Olive oil", "fat", 884, 0, 0, 100, { list: "eats" }],
  ["blueberries", "Blueberries, raw", "carb", 57, 0.7, 14.5, 0.3],
  ["tomato", "Tomatoes, raw", "carb", 18, 0.9, 3.9, 0.2],
  ["oats", "Oats, rolled", "carb", 379, 13.2, 67.7, 6.5, chk("Gluten-free whole grain rolled oats.")],
  ["oatmeal", "Oatmeal, cooked with water", "carb", 71, 2.5, 12, 1.5, chk("Water, gluten-free whole grain rolled oats.")],
  ["spaghetti", "Spaghetti, cooked", "carb", 158, 5.8, 31, 0.9, { ingredients: "Durum wheat semolina, water." }],
  ["spaghetti-bolognese", "Spaghetti bolognese", "carb", 151, 8.2, 18.6, 4.9,
    { ingredients: "Cooked spaghetti (durum wheat semolina, water), ground beef, tomatoes, olive oil, salt." }],
  ["sourdough", "Bread, sourdough", "carb", 272, 10.8, 51.9, 2.4, { ingredients: "Wheat flour, water, salt." }],
  ["croissant", "Croissant, butter", "carb", 406, 8.2, 45.8, 21,
    { ingredients: "Wheat flour, butter, water, sugar, yeast, milk, salt." }],
  ["pizza", "Pizza, cheese", "carb", 266, 11.4, 33, 9.7,
    { ingredients: "Wheat flour, water, mozzarella cheese (milk), tomato, olive oil, yeast, salt." }],
  ["watermelon-a", "Watermelon, raw", "carb", 30, 0.6, 7.6, 0.2, { list: "avoid" }],
  ["watermelon-b", "Watermelon, raw", "carb", 30, 0.6, 7.6, 0.2],
];
export const STREAK_FOODS: StreakFood[] = ROWS.map(([slug, description, role, energy_kcal, protein, carbohydrate, fat_total, opts]) =>
  ({ sourceId: `${STREAK_PREFIX}${slug}`, description, role, per100g: { energy_kcal, protein, carbohydrate, fat_total }, ...opts }));
export const STREAK_RULES = {
  conditions: ["ulcerative colitis"], avoid_allergens: ["gluten", "dairy", "apple"],
  banned_categories: ["simple_sugars", "pouches", "ultra_processed", "onion_garlic", "legumes"],
};
