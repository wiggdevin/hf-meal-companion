import { describe, expect, it } from "vitest";
import { POLICY_CATEGORY_KEYS, policyCategoriesFor } from "./category-map";

const V = "Vegetables and Vegetable Products";
const L = "Legumes and Legume Products";
const F = "Fruits and Fruit Juices";
const rev = (description: string, category: string | null = null) => ({ description, category });
type Entry = string | readonly [string, string | null];
const RULES: readonly (readonly [string, string, boolean, string | null, readonly Entry[]])[] = [
  ["raw_cruciferous", "raw veg", true, V, ["Broccoli, raw", "Cauliflower, raw", "Cabbage, red, raw", "Brussels sprouts, raw",
    "Kale, raw", "Arugula, raw", "Bok choy, raw", "Radishes, raw", "Collards, raw", "Kohlrabi, raw", "Turnip greens, raw",
    "Watercress, raw"]],
  ["raw_cruciferous", "unspecified prep", true, V, ["Radish", "Broccoli salad", "Cabbage, green", "Broccoli slaw"]],
  ["raw_cruciferous", "cooked/steamed/roasted", false, V, ["Broccoli, cooked, boiled, drained, without salt",
    "Cabbage, steamed, raw weight basis", "Cauliflower, roasted, raw as purchased", "Brussels sprouts, frozen, boiled, drained"]],
  ["raw_cruciferous", "pickled/salted/fermented", false, V, ["Pickles, chowchow, with cauliflower onion mustard, sweet",
    "Cabbage, mustard, salted", "Cabbage, fermented", "Radishes, brined", "Cauliflower, pickled"]],
  ["raw_leafy_greens", "raw leafy green", true, V, ["Lettuce, cos or romaine, raw", "Lettuce, iceberg (includes crisphead), raw",
    "Spinach, raw", "Chard, swiss, raw", "Endive, raw", "Escarole, raw", "Mesclun, raw", "Salad greens, mixed, raw"]],
  ["raw_leafy_greens", "panel-reported missing", true, V, ["Spinach, baby", "Spinach, mature", "Arugula, raw", "Beet greens, raw",
    "Dandelion greens, raw", "Cress, raw", "Watercress, raw", "Spring mix", "Caesar salad, with romaine, no dressing"]],
  ["raw_leafy_greens", "cooked/creamed/composed", false, null, ["Spinach, cooked, boiled, drained, without salt",
    "Creamed spinach", "Spinach souffle", "Spinach artichoke dip", "Spinach, canned, drained", "Spinach and chicken pasta",
    "Lettuce wrap with beef"]],
  ["raw_leafy_greens", "pasta/dressing/seaweed", false, null, ["Spaghetti, spinach, dry", "Macaroni, spinach, dry",
    "Salad dressing, spinach", "Seaweed, sea lettuce, raw"]],
  ["raw_leafy_greens", "sandwiches with lettuce", false, null, ["SUBWAY, SUBWAY CLUB sub on white bread with lettuce and tomato",
    "SUBWAY, cold cut sub on white bread with lettuce and tomato", "Sandwich, turkey, on wheat bread with lettuce",
    "Cheeseburger, with lettuce and tomato"]],
  ["raw_leafy_greens", "denying a dressing", true, null, ["Caesar salad, with romaine, no dressing"]],
  ["onion_garlic", "allium as food", true, null, ["Onions, raw", "Garlic, raw", "Shallots, raw",
    "Leeks, (bulb and lower leaf-portion), raw", "Onions, spring or scallions, raw", "Chives, raw", "Onion rings",
    "Garlic bread", "Onion dip", "Soup, French onion, canned", "Garlic sauce", "Shallots, freeze-dried"]],
  ["onion_garlic", "flavour names", false, null, [["Snacks, corn-based, extruded, onion-flavor", "Snacks"],
    ["Snacks, potato chips, sour-cream-and-onion-flavor", "Snacks"],
    ["HORMEL ALWAYS TENDER, Pork Loin Filets, Lemon Garlic-Flavored", null], ["Onion flavored rings", "Snacks"],
    ["Potato chips, sour cream and onion flavored", "Snacks"], ["Potato chips, ruffled, sour cream and onion flavored", "Snacks"],
    ["Snacks, FRITOLAY, SUNCHIPS, multigrain, French onion flavor", "Snacks"]]],
  ["onion_garlic", "composed pickles", false, null, ["Pickles, chowchow, with cauliflower onion mustard, sweet",
    "Relish, onion", "Pickles, dill, with garlic"]],
  ["onion_garlic", "pickled allium itself", true, null, ["Pickled onions", "Pickled garlic", "Onions, pickled"]],
  ["onion_garlic", "powders/salts/granules", false, "Spices and Herbs", ["Onion powder", "Garlic powder", "Garlic salt",
    "Onion salt", "Garlic, granulated"]],
  ["beans", "pulses and bean dishes", true, L, ["Beans, black, mature seeds, cooked, boiled, without salt", "Lentils, raw",
    "Chickpeas (garbanzo beans), mature seeds, canned", "Peas, split, mature seeds, raw", "Beans, baked, canned, plain",
    ["Soup, bean with bacon, canned", "Soups, Sauces, and Gravies"], ["Vegetables, mixed, with lima beans, frozen", V]]],
  ["beans", "dried and split peas, named first", true, L, ["Peas, dried", "Pea, dried", "Peas, dry", "Peas, dried, cooked", "Peas (dried)",
    "Peas, green, split, mature seeds, raw", "Peas, yellow, split, raw", "Peas (split)", "Peas, green (dried)", "Peas, green, dried",
    "Peas, whole, dried", "Peas, dried whole", "Peas, mature seeds, dried", "Green peas, dried", "Yellow peas, dried", "Peas, dried 1 lb",
    "Green Peas Dried", "Peas - Split", "Peas, dried yellow", "Peas, dried and cooked", "Peas, green, split, raw", "Goya Green Peas Dry 16 oz", "Peas, green, dry split", "Peas, dried split", "Green peas, cooked from dried"]],
  ["beans", "dried and split peas, named last", true, L, ["Dried peas", "Dry peas", "Dried green peas", "Dried yellow peas, cooked",
    "Dried whole green peas", "Split green peas", "Green split peas", "Split peas, green, raw", "Dried peas, green", "Dried marrowfat peas",
    "Dried Organic Whole Green Peas", "Dried black peas", "Dried sweet peas", "Dried green peas protein 20g", "Split-pea soup"]],
  ["beans", "peas that are not a pulse", false, V, ["Rice with peas, dried parsley", "Rice with peas dried parsley", "Salad, peas, dried fruit",
    "Snow peas, dried", "Dried sugar snap peas", "Sugar peas, dried", "Sugarsnap peas, dried", "Butterfly pea, dried", "Dried green pea shoots",
    "Dried blue pea flowers", "Freeze-dried green peas", "Freeze dry green peas", "Peas, green, freeze-dried", "Peas, freeze dried", "Green peas, dry-roasted", "Peas, dry roasted", "Peas, dry, roasted",
    "Salad with green peas, split cherry tomatoes", "Dried green pea-shoots", "Dried green pea-protein powder", "Dried green pea - shoots", "Freeze  dried green peas", "Freeze\u2010dried green peas", "Peas, dry\u2010roasted"]],
  ["beans", "pea protein", false, L, ["Pea protein", "Yellow split pea protein", "Dried pea protein", "Pea protein, dry"]],
  ["beans", "green peas", false, V, ["Green peas, raw", "Green peas, cooked, from restaurant",
    "Green peas, fresh, cooked, no added fat", "Green peas, frozen, cooked, no added fat", "Peas, green, raw",
    "Peas, cooked, from restaurant"]],
  ["beans", "tofu/tempeh/hummus/refried", false, L, ["Tofu, raw, firm, prepared with calcium sulfate", "Hummus, commercial",
    "Tempeh", "Beans, refried, canned, traditional style"]],
  ["beans", "non-legume beans", false, "Sweets", ["Vanilla beans", "Coffee beans, roasted", "Cocoa beans, raw",
    "Jelly beans, assorted", "Bean sprouts, raw", "Soybean oil, salad or cooking"]],
  ["beans", "edamame and green soybeans", true, L, ["Edamame, frozen, prepared", "Soybeans, green, raw", "Green soybeans, cooked"]],
  ["beans", "immature seeds", false, V, ["Beans, pinto, immature seeds, frozen, cooked, boiled, drained, with salt",
    "Beans, pinto, immature seeds, frozen, unprepared", "Beans, lima, immature seeds, raw"]],
  ["beans", "pods", false, V, ["Peas, edible-podded, raw", "Snow peas, raw", "Sugar snap peas, raw", "Beans, snap, green, raw",
    "Green beans, cooked", "String beans, canned", "Haricots verts, frozen"]],
  ["simple_sugars", "sweeteners and spreads", true, "Sweets", ["Honey", "Syrups, maple", ["Sugars, granulated", "Sugars, Sweets"],
    ["Organic Agave Nectar", "simple_sugars"], "Apple jelly", "Apple jam", ["Beet sugar", "Sugars, Sweets"]]],
  ["simple_sugars", "singular confectionery", false, "Sweets", ["Candy, honey", "Candy bar, chocolate with nougat",
    "Jelly beans, assorted"]],
  ["simple_sugars", "FNDDS jam/syrup rows", true, "Jams, syrups, toppings", ["Agave liquid sweetener", "Jam or jelly, NFS", "Jam",
    "Jam or jelly, reduced sugar", "Jam or jelly, fruit juice sweetened", "Marmalade", "Molasses", "Corn syrup",
    "Pancake syrup", "Pancake syrup, light"]],
  ["simple_sugars", "confectionery false positives", false, "Sweets", ["Candies, honey-combed, with peanut butter",
    "Candies, NESTLE, BIT-O'-HONEY Candy Chews", "Candies, TOBLERONE, milk chocolate with honey and almond nougat",
    "Jams and preserves, no sugar (with sodium saccharin)", "Candies, gumdrops, starch jelly pieces"]],
  ["simple_sugars", "packed/containing sweetener", false, F, [
    "Beans, kidney, dark red, canned, sodium added, sugar added, drained",
    "Beans, kidney, light red, canned, sodium added, sugar added, drained",
    "Plums, dried (prunes), stewed, without added sugar", "Plums, dried (prunes), stewed, with added sugar",
    "Rhubarb, frozen, cooked, with sugar", "Raspberries, canned, red, heavy syrup pack, solids and liquids",
    "Apricots, canned, light syrup pack, solids and liquids", "Peaches, canned, heavy syrup pack, solids and liquids",
    "Pears, canned, extra heavy syrup pack, solids and liquids", "Fruit cocktail, canned, heavy syrup, drained",
    "Blueberries, canned, in syrup", "Jackfruit, canned, in syrup", "Tropical fruit salad, canned, heavy syrup",
    "Strawberries, canned, heavy syrup pack, solids and liquids"]],
  ["simple_sugars", "sweetsop fruit", false, F, ["Sugar-apples, (sweetsop), raw", "Sugar apple, raw", "Sweetsop"]],
  ["simple_sugars", "confirmed sweetener rows", true, "Sweets", ["Sugars, granulated",
    "Syrups, table blends, pancake, with butter", "Jams, preserves, marmalade, reduced sugar", "Syrup, Cane", "Fruit syrup",
    "Syrup, fruit flavored", "Syrups, grenadine", "Jellies, reduced sugar, home preserved", "Sweetener, syrup, agave"]],
  ["simple_sugars", "baked/drink/condiment/fruit", false, null, [["Cereals ready-to-eat, honey nut toasted oats", "Breakfast Cereals"],
    ["Honey buns, packaged", "Baked Products"], ["Doughnuts, yeast-leavened, with jelly filling", "Baked Products"],
    ["Salad dressing, honey mustard", "Fats and Oils"], ["Peanut butter, honey roasted", L], ["Melons, honeydew, raw", F],
    ["Nectarines, raw", F], ["Lemonade, sugar sweetened", "Beverages"], ["Sugar snap peas, raw", V]]],
  ["simple_sugars", "roasted/glazed/coated", false, "Sweets", ["Nuts, almonds, honey roasted, unblanched", "Carrots, glazed",
    "Yams, candied", "Almonds, honey coated"]],
  ["simple_sugars", "sugar-free products", false, "Sweets", ["Sugar-free pancake syrup", "Jelly Belly sugar free jelly beans"]],
];
const check = (key: string, items: readonly Entry[], cat: string | null, want: boolean) => {
  for (const item of items) {
    const out = policyCategoriesFor(typeof item === "string" ? rev(item, cat) : rev(item[0], item[1]));
    if (want) expect(out).toContain(key);
    else expect(out).not.toContain(key);
  }
};
describe("category map", () => {
  it("exposes the five Avoids keys", () => {
    expect(POLICY_CATEGORY_KEYS).toEqual(["raw_cruciferous", "raw_leafy_greens", "onion_garlic", "beans", "simple_sugars"]);
  });
  it.each(RULES)("%s: %s", (key, _n, want, cat, items) => check(key, items, cat, want));
  it("never matches preserved or composed raw_cruciferous rows", () => {
    for (const d of ["Broccoli, frozen, chopped, unprepared", "Broccoli cheese soup", "Kale chips", "Cabbage, canned",
      "Cauliflower, dehydrated", "Beef and broccoli", "Chicken and broccoli stir fry", "Cabbage rolls with beef and rice"]) {
      expect(policyCategoriesFor(rev(d))).toEqual([]);
    }
  });
  it("matches agave only as sweetener, never the Southwest vegetable", () => {
    check("simple_sugars", ["Agave, raw (Southwest)", "Agave, cooked (Southwest)", "Agave, dried (Southwest)"], V, false);
    check("simple_sugars", ["Agave liquid sweetener", "Agave nectar", "Agave syrup"], "Sugars and sweets", true);
  });
  it.each([
    ["empty for unmatched foods", [rev("Chicken, breast, roasted", "Poultry Products"), rev("White rice, cooked")], []],
    ["rule table order, deduped", [rev("Salad greens with broccoli and onions", V)],
      ["raw_cruciferous", "raw_leafy_greens", "onion_garlic"]],
    ["negative for pickled products", [rev("Pickles, chowchow, with cauliflower onion mustard, sweet", V),
      rev("Relish, sweet pickle, with beans", "Sweets")], []],
    ["case-insensitive", [rev("ONIONS, RAW", "VEGETABLES AND VEGETABLE PRODUCTS")], ["onion_garlic"]],
  ])("policyCategoriesFor: %s", (_n, inputs, want) => {
    for (const r of inputs) expect(policyCategoriesFor(r)).toEqual(want);
  });
});
