import { describe, expect, it } from "vitest";
import { illustrativeMealImage, mealArtAspect } from "@/lib/today/meal-art";

const byName = (name: string) => illustrativeMealImage(name, []);
const byItems = (name: string, ...items: string[]) => illustrativeMealImage(name, items.map((n) => ({ name: n })));
const art = (slug: string | null) => (slug ? `/meal-art/${slug}.webp` : null);

describe("illustrativeMealImage", () => {
  it.each<[string, string[], string | null]>([
    ["scallops", ["Seared scallops"], "scallops"],
    ["chicken", ["Chicken breast, roasted"], "chicken"],
    ["chicken wins over rice bowl", ["Lemon chicken, rice and broccoli"], "chicken"],
    ["salmon", ["Salmon, Atlantic farmed, cooked", "Smoked salmon"], "salmon"],
    ["tuna", ["Ahi tuna", "Tuna, canned in water, light"], "tuna"],
    ["shrimp", ["Shrimp, cooked"], "shrimp"],
    ["white fish", ["Pan-seared cod", "Grilled halibut"], "white-fish"],
    ["turkey", ["Turkey breast, roasted"], "turkey"],
    ["pork", ["Pork tenderloin, roasted", "Bacon, cooked", "Prosciutto"], "pork"],
    ["beef / steak", ["Sirloin steak, broiled", "Sirloin steak with roast carrots and quinoa", "Ribeye steak, grilled"], "beef-steak"],
    ["ground beef", ["Ground beef 90/10, cooked", "Burger with fries"], "ground-beef"],
    ["tofu", ["Tofu, firm"], "tofu"],
    ["eggs (no rice)", ["Easy egg and spinach breakfast plates", "Veggie omelet"], "eggs"],
    ["oats / porridge", ["Oatmeal, cooked", "Banana yogurt overnight oats"], "oats-porridge"],
    ["pancakes", ["Pancake"], "pancakes"],
    ["avocado toast", ["Avocado toast on sourdough"], "toast-avocado"],
    ["sandwich / wrap", ["BLT sandwich", "Turkey wrap"], "sandwich-wrap"],
    ["tacos / burrito", ["Taco, beef", "Burrito, bean and cheese"], "tacos-burrito"],
    ["pasta", ["Whole wheat pasta, cooked", "Tomato and red pepper pasta"], "pasta"],
    ["rice bowl without chicken", ["Black bean and pepper rice bowls", "Fried rice"], null],
    ["stir-fry", ["Beef and broccoli stir-fry"], "stir-fry"],
    ["salad", ["Fruit salad"], "salad"],
    ["soup / stew", ["Lentil, carrot and tomato stew", "Vegetable soup"], "soup-stew"],
    ["curry", ["Chickpea curry"], "curry"],
    ["sushi / poke", ["Salmon poke bowl", "Tuna sushi"], "sushi-poke"],
    ["pizza", ["Pizza, pepperoni"], "pizza"],
    ["yogurt without berries", ["Frozen yogurt"], "yogurt-fruit"],
    ["protein bar", ["Protein bar"], "protein-bar-snack"],
    ["nuts / dried fruit", ["Mixed nuts", "Walnuts"], "nuts-fruit-snack"],
    ["cottage cheese", ["Cottage cheese, 2%"], "cottage-cheese"],
    ["potatoes / sweet potato", ["Sweet potato, baked", "Mashed potatoes"], "potatoes-sweet-potato"],
    ["unmatched meal", ["Chef's choice", "Dumplings"], null],
    ["empty / blank", ["", "   "], null],
    ["vegetable rice alone", ["Vegetable rice"], null],
  ])("%s", (_l, names, slug) => { for (const n of names) expect(byName(n), n).toBe(art(slug)); });
  it.each<[string, () => void]>([
    ["rice side keeps named protein", () => expect([byName("Ahi tuna, cooked with White rice, cooked"),
      byName("Salmon with brown rice")]).toEqual([art("tuna"), art("salmon")])],
    ["shake / smoothie / whey", () => expect([byName("Protein shake"), byName("Berry smoothie"),
      byItems("Snack", "Whey protein powder")]).toEqual([art("shake"), art("shake"), art("shake")])],
    ["eggs + rice", () => expect(byItems("Breakfast", "Eggs ×4", "White rice, cooked")).toBe(art("eggs-rice"))],
    ["yogurt + berries", () => expect(byItems("Snack", "Greek yogurt, plain nonfat", "Strawberries")).toBe(art("yogurt"))],
    ["canned albacore + rice", () => expect(byItems("Meal 4", "Canned albacore, drained", "White rice, cooked")).toBe(art("tuna"))],
    ["deer + rice -> null", () => expect(byItems("Meal 2", "Game meat, deer, cooked", "Jasmine rice, cooked")).toBeNull()],
    ["chicken + rice", () => expect(byItems("Meal 1", "Chicken breast, roasted", "White rice, cooked")).toBe(art("chicken"))],
    ["three different meals never share one photo", () => {
      const shown = [byItems("A", "Canned albacore, drained", "White rice"),
        byItems("B", "Game meat, deer", "White rice"), byItems("C", "Chicken breast", "White rice")].filter(Boolean);
      expect(shown).toEqual([...new Set(shown)]);
    }],
  ])("%s", (_l, fn) => fn());
});
describe("mealArtAspect", () => {
  it("keeps original stock photos' ratios", () => {
    for (const [slug, r] of [["scallops", 1100 / 1650], ["chicken", 1100 / 733],
      ["shake", 1100 / 733], ["yogurt", 600 / 900]] as const) expect(mealArtAspect(art(slug)!)).toBeCloseTo(r);
  });
  it("gives generated photos 1100x1467 portrait frame", () => {
    for (const slug of ["salmon", "balanced-plate"]) expect(mealArtAspect(art(slug)!)).toBeCloseTo(1100 / 1467);
  });
});
