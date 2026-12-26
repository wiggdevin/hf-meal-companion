// Invented sample day. It belongs to no account. Meals add up to the day's target exactly.
export const target = { kcal: 2195, p: 150, c: 230, f: 75 };
export const meals = [
  { id: "breakfast", name: "Breakfast", title: "Oats and berries", time: "7:30 AM", kcal: 434, p: 24, c: 62, f: 10, done: true, cut: "oatmeal-cooked", photo: "oats-porridge" },
  { id: "snack", name: "Snack", title: "Yogurt and fruit", time: "10:30 AM", kcal: 278, p: 22, c: 34, f: 6, done: true, cut: "greek-yogurt-plain-nonfat", photo: "yogurt-fruit" },
  { id: "lunch", name: "Lunch", title: "Chicken rice bowl", time: "1:00 PM", kcal: 613, p: 52, c: 56, f: 20, next: true, photo: "rice-bowl" },
  { id: "snack2", name: "Snack", title: "Nuts and dried fruit", time: "4:00 PM", kcal: 306, p: 8, c: 28, f: 18, photo: "nuts-fruit-snack" },
  { id: "dinner", name: "Dinner", title: "Shrimp skewers and rice", time: "7:00 PM", kcal: 564, p: 44, c: 50, f: 21, photo: "shrimp" },
];
export const ingredients = [
  { name: "Chicken breast", amount: "5", unit: "oz", kcal: 234, p: 44, c: 0, f: 5 },
  { name: "White rice", amount: "1", unit: "cup", kcal: 205, p: 4, c: 45, f: 0 },
  { name: "Broccoli and peppers", amount: "1", unit: "cup", kcal: 55, p: 4, c: 11, f: 1 },
  { name: "Olive oil", amount: "1", unit: "tbsp", kcal: 119, p: 0, c: 0, f: 14 },
];
export const shop = [
  { aisle: "Produce", name: "Broccoli", qty: "2 crowns", price: 3.58, cut: "broccoli-cooked", got: true },
  { aisle: "Produce", name: "Blueberries", qty: "1 pint", price: 4.29, cut: "blueberries", got: true },
  { aisle: "Protein", name: "Salmon fillet", qty: "1½ lb", price: 17.97, cut: "salmon-wild-sockeye-cooked" },
  { aisle: "Protein", name: "Eggs", qty: "1 dozen", price: 4.49, cut: "egg-whole-large", got: true },
  { aisle: "Protein", name: "Greek yogurt", qty: "32 oz", price: 5.79, cut: "greek-yogurt-plain-nonfat" },
  { aisle: "Protein", name: "Chicken breast", qty: "2 lb", price: 11.98, cut: "chicken-breast-roasted" },
  { aisle: "Pantry", name: "White rice", qty: "2 lb", price: 3.49, cut: "white-rice-cooked" },
  { aisle: "Pantry", name: "Almonds", qty: "8 oz", price: 6.49, cut: "almonds" },
];
export const club = [
  ["Maya", 31.2], ["Theo", 28.0], ["You", 27.4], ["Priya", 22.6], ["Jonah", 19.1],
];
export const eaten = meals.filter((m) => m.done).reduce((t, m) => ({ kcal: t.kcal + m.kcal, p: t.p + m.p, c: t.c + m.c, f: t.f + m.f }), { kcal: 0, p: 0, c: 0, f: 0 });
export const left = { kcal: target.kcal - eaten.kcal, p: target.p - eaten.p, c: target.c - eaten.c, f: target.f - eaten.f };
export const got = shop.filter((s) => s.got).length;
export const trip = shop.reduce((t, s) => t + s.price, 0).toFixed(2);
for (const k of ["p", "c", "f"]) {
  if (meals.reduce((t, m) => t + m[k], 0) !== target[k] || ingredients.reduce((t, i) => t + i[k], 0) !== meals[2][k]) throw new Error(`sample ${k} does not add up`);
}
const sum = meals.reduce((t, m) => t + m.kcal, 0), ing = ingredients.reduce((t, i) => t + i.kcal, 0);
if (sum !== target.kcal || ing !== meals[2].kcal) throw new Error("sample data does not add up");
