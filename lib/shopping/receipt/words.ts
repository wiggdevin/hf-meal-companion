/** The words that can be in the name of a food. What the app keeps of a receipt is made of these words only, so a person's name, a card, a medicine or a brand has no way in. Pure. */
import { FOOD_DB } from "@/lib/food-db";
import { baseFoodName, foldPlural } from "@/lib/foods/base-name";
import { AVERAGE_FOODS } from "@/lib/shopping/average/foods";

/** Foods that a shop sells and the two tables do not name. */
const FOODS = `aminos cereal jam jelly preserves marmalade gravy stuffing crouton relish tortellini ravioli gnocchi orzo vermicelli pasta seltzer soda creamer half smoothie kefir skyr sherbet sorbet gelato
popsicle wafer caramel toffee fudge licorice mac seitan nectar horchata agave stevia sweetener molasses yeast extract cocoa shortening oregano paprika cumin turmeric thyme rosemary sage nutmeg clove allspice
cardamom coriander curry seasoning spice herb cayenne masala parsley chive shallot scallion endive escarole radicchio yuca poblano serrano habanero pepperoncini caper persimmon tangerine mandarin tangelo quince
currant rhubarb melon cremini enoki snapper grouper perch pollock flounder sole surimi pastrami pancetta mortadella bologna liverwurst andouille kielbasa frank meatball patty burger rib shank oxtail tripe
gizzard hock gruyere havarti muenster colby gorgonzola asiago romano pecorino manchego burrata mascarpone cotija halloumi curd ciabatta focaccia baguette brioche challah pumpernickel loaf scone danish strudel
pastry doughnut eclair cobbler cupcake turnover cracker nut fruit vegetable herbs broth stock bouillon salt pepper lemonade cider punch dip spread mustard mayo wrap roll noodle mousse custard whip
honey cinnamon pita sushi fillet lunchmeat hash masa harina breadcrumbs crumbs vanilla saffron anise fenugreek sumac harissa gochujang wasabi horseradish mirin sambal adobo tostada tamale empanada pupusa arepa gyoza
potsticker wonton samosa pakora idli dosa paratha puri papadum chutney raita lassi panko crepe blintz latke matzo matzah lox halva ganoush tabouleh dolma spanakopita dough crust calzone cannoli tiramisu biscotti
macaron macaroon marzipan truffle nougat muesli bran germ flaxseed semolina cornmeal cornstarch starch tapioca polenta freekeh sorghum cornflakes toast tenders stick stalk leaf leaves sausage link jus stew kebab gyro
shawarma ceviche oatmilk buttermilk eggnog cocktail matcha chai puree concentrate applesauce slaw succotash collards kimchee microgreens floret hominy zest`;
/** They say which one it is, and are no food by themselves. */
const SORTS = `organic ripe jumbo mini thick thin lite zero lowfat gluten lactose cage range pasture grass fed caught uncured natural virgin fortified vitamin d a2 plant based vegan vegetarian meatless impossible beyond
dairy sodium family size bag bunch piece pieces cooked steamed marinated seasoned rotisserie ripened aged block crumbled grated cubed chunk chunky smooth creamy crunchy spicy hot mild sweetened lightly fine coarse
old fashioned steel quick rolled instant decaf ground loose vine cherry grain seeded bone in on the and or with of in for style mexican thai greek french swedish belgian vietnamese korean japanese
baking cooking maple sparkling whipping veggie bay lunch baba worcestershire tartar hoisin chipotle ancho pasilla guajillo puff phyllo filo steak hash brown roasting frying pulp strained condensed evaporated
powdered confectioners pickled candied toasted unbleached stone thai persian english campari heirloom beefsteak yukon russet fingerling savoy snap mustard broccolini smoothie multicolor rainbow mixed assorted party`;

const plain = (word: string) => word.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/['’](?:s\b|$)/g, "");
const wordsOf = (text: string) => plain(text).match(/[a-z]+\d?/g) ?? [];
const forms = (word: string) => [word, foldPlural(word), word.replace(/es$/, "")];
let known: { words: ReadonlySet<string>; foods: ReadonlySet<string> } | null = null;
function table() {
  if (known) return known;
  const names = [...FOOD_DB.map((food) => food.name), ...AVERAGE_FOODS.flatMap((food) => food.labels)];
  // "Greek yogurt, plain" is a yogurt: the last word before the comma or the bracket is the food.
  const foods = [...names.flatMap((name) => wordsOf(baseFoodName(name.split("(")[0])).slice(-1)), ...wordsOf(FOODS)];
  return (known = { foods: new Set(foods.filter((word) => word.length > 1 && !SURNAMES.has(word)).flatMap(forms)), words: new Set([...names.flatMap(wordsOf), ...wordsOf(SORTS), ...foods].flatMap(forms)) });
}
const within = (set: ReadonlySet<string>, word: string) => forms(plain(word)).some((form) => set.has(form));
/** Of a food's name in the tables ("Hash browns", "Granny Smith"), and of many people's: no food by themselves. */
const SURNAMES: ReadonlySet<string> = new Set(["brown", "browns", "smith", "york", "general", "granny"]);
/** "2%" and "93/7". */
const GRADE = /^(?:\d{1,2}(?:\.\d)?%|\d{2}\/\d{1,2})$/;
const WORD = /[\p{L}\p{M}\p{N}'’]+(?:[./]\d+)?%?/gu;

/** The name in words of food only: "Chobani Greek yogurt" is "Greek yogurt". Null when it is no food that these words know. "Coconut aminos" are no coconut and Cherry Jones is no cherry, so an unknown last word makes the whole name unknown. */
export function inFoodWords(name: string): string | null {
  const { words, foods } = table(), first = (name.split(/[,;(]/)[0].match(WORD) ?? []).filter((word) => /\p{L}/u.test(word));
  if (!first.length || plain(first[first.length - 1]) === "smith" || !within(words, first[first.length - 1]) || !first.some((word) => within(foods, word))) return null;
  const kept = name.replace(WORD, (word) => (GRADE.test(word) || within(words, word) ? word : " ")).replace(/[^\p{L}\p{M}\p{N}'’%/&,()\s-]+/gu, " ")
    .replace(/\(\s*\)/g, " ").replace(/\s+([,)])/g, "$1").replace(/\s+/g, " ").replace(/^(?:(?:and|or|with|of|in|for|on|the)\b|[^\p{L}\p{N}])+/iu, "").replace(/(?:\s(?:and|or|with|of|in|for|on|the)|[^\p{L}\p{M}\p{N}%)])+$/iu, "");
  return kept ? kept[0].toUpperCase() + kept.slice(1) : null;
}
