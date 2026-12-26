/** What a product itself is, read from its name: "Gluten Free Pasta Sauce" is a sauce, and there is no pasta in it. */
import { BAKED, dishesWith } from "@/lib/shopping/dishes";

/** To cook with, or to eat with something else: only there "great on croissants" is a tip. Of a ready meal the shop tells what is in it. */
const STAPLES = "sauces?|dressings?|spreads?|dips?|hummus|salsas?|guacamole|mayo(?:nnaise)?|ketchup|mustard|relish|aioli|jams?|jelly|honey|syrups?|butters?|margarine|cheeses?|mozzarella|cheddar|parmesan|feta|ricotta|gouda|creams?|creamers?|milks?|yogh?urts?|kefir|queso|tzatziki|ranch|alfredo|pesto|tahini|seasonings?|spices?|rubs?|salt|pepper|herbs?|marinades?|glazes?|gravy|broths?|stocks?|bouillon|flours?|mix(?:es)?|blends?|yeast|baking\\s(?:powder|soda)|starch|sugar|sweeteners?|extracts?|oils?|vinegars?|aminos|tamari|teriyaki|miso|pastas?|spaghetti|penne|fusilli|rigatoni|macaroni|linguine|fettuccine|noodles?|gnocchi|rice|quinoa|oats|oatmeal|granola|cereals?|muesli|breads?|loaf|loaves|buns?|rolls?|bagels?|baguettes?|croissants?|brioche|sourdough|tortillas?|wraps|pitas?|naans?|crusts?|doughs?|batter|crackers?|chips|crisps|pretzels?|popcorn|nuts|seeds|croutons?|(?:bread\\s?)?crumbs|panko|powders?|replacers?|replacements?|substitutes?|alternatives?|shreds|slices|tofu|tempeh|sausages?|bacon|jerky|patt(?:y|ies)|beers?|sodas?|juices?|teas?|capsules|tablets|gummies";
const MEALS = "meals?|bowls?|salads?|soups?|chili|chowders?|stews?|curr(?:y|ies)|sandwich(?:es)?|wrap|burritos?|tacos?|burgers?|sliders?|pizzas?|lasagn[ae]|plates?|platters?|boards?|box(?:es)?|kits?|combos?|bundles?|baskets?|hampers?|trays?|feasts?|dinners?|lunch(?:es)?|breakfasts?|brunch|entr[eé]es?|casseroles?|bakes?|melts?|subs?|hoagies?|sushi|ramen|poke|pho|risotto|paella|stir[\\s-]?fr(?:y|ies)|mac(?:aroni)?\\s(?:and|&|n)\\scheese|nachos|wings|fries|chicken|beef|pork|turkey|salmon|shrimps?|fish|steaks?|meatballs?|meatloaf";
/** Sweets come with cream, caramel and cookies in them, so what goes with them counts as in them. */
const SWEETS = "sundaes?|cheesecakes?|cakes?|cupcakes?|brownies?|cookies?|pies?|tarts?|donuts?|doughnuts?|muffins?|pastr(?:y|ies)|truffles?|cand(?:y|ies)|puddings?|desserts?";
const LAST = new RegExp(`(?<![\\p{L}\\d])(?:(${STAPLES})|(${MEALS})|${SWEETS})(?![\\p{L}\\d])`, "giu");
/** The last word that says what it is: "Burger Buns" are buns, "Butter Chicken" is a chicken. */
const headOf = (title: string): RegExpExecArray | undefined => [title.split(/\s(?:with|w\/|in|on|for)\s|[(|]|\s[–-]\s/)[0], title].map((part) => [...part.matchAll(LAST)].at(-1)).find(Boolean);
export const isStaple = (title: string): boolean => !!headOf(title)?.[1];
export const isMeal = (title: string): boolean => !!headOf(title)?.[2];

/** Behind a bread these make another thing of it. */
export const OF_IT = "\\s(?:sauces?|dips?|spreads?|toppings?|dressings?|seasonings?|spices?|syrups?)(?!\\p{L})";
const BREADS = new RegExp(`(?<![\\p{L}\\d])(?:${BAKED}|${dishesWith("wheat")}|cones?|sandwich(?:es)?|rolls?|cupcakes?|do(?:ugh)?nuts?|macarons?|ladyfingers|brownies?|blondies?|pretzels?|pitas?|udon|panko)(?![\\p{L}\\d]|${OF_IT})`, "giu");
/** Other words for the same thing, so that "elbow pasta" in a "Gluten Free Mac and Cheese" is that of the name. */
const PASTAS = "pasta noodle spaghetti macaroni penne fusilli rigatoni linguine fettuccine lasagna", SAME: readonly (readonly [RegExp, string])[] = [
  [/\b(?:pasta|noodles?|spaghetti|macaroni|mac|penne|fusilli|rigatoni|linguine|fettuccine|lasagn[ae]|ramen|ravioli|tortellini)\b/i, PASTAS], [/\b(?:cup)?cakes?\b|\bbrownies?\b|\bblondies?\b/i, "cake cupcake brownie"], [/\bdo(?:ugh)?nuts?\b/i, "cake donut doughnut"], [/\b(?:macarons?|ladyfingers)\b/i, "cookie biscuit"], [/\b(?:shortbreads?|cookies?|biscuits?)\b/i, "cookie biscuit shortbread"], [/\b(?:pancakes?|waffles?)\b/i, "pancake waffle"],
  [/\b(?:breads?|loaf|loaves|bagels?|buns?|brioche|sourdough|baguettes?|english\smuffins?)\b/i, "toast bread"], [/\b(?:tortillas?|wraps?)\b/i, "tortilla wrap"], [/\b(?:panko|crumbs|breadcrumbs)\b/i, "bread"],
];
const single = (word: string) => word.toLowerCase().replace(/s$/, "");
/** Every bread that the name itself is about. The promise of the name is about these too. */
export function breadsOf(title: string): Set<string> {
  const its = (title.match(BREADS) ?? []).map((word) => word.toLowerCase()), same = its.length ? SAME.flatMap(([word, words]) => its.some((one) => word.test(one)) ? words.split(" ") : []) : [];
  return new Set([...its.flatMap((word) => [word, word.split(" ").at(-1)!]), ...same].map(single));
}
