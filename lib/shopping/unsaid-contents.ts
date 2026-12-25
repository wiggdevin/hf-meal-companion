/** What a shop leaves open. It sends no label, so "Croissants" does not say that there is wheat, milk and egg in it, and no list of dishes is ever complete.
 *  So for somebody who may not eat one of these foods it is the other way round: the shop has to say that the product is free of it. Not asked of a plain single food, a supplement that never has it, and a thing that nobody eats. */
import { classifyWholeFood } from "@/lib/policy/whole-foods";

/** `food` is the word the food rules judge, `called` the one a person reads, `says` what in "gluten free, vegan" speaks of it, and `key` its name in the classes of plain foods. */
export const LEFT_OPEN = [
  { food: "wheat", called: "gluten", key: "gluten", says: /\bgluten|\bGF\b|\bgrain[\s-]?(?:free|less)\b/i },
  { food: "milk", called: "milk", key: "dairy", says: /\bdairy|\bmilk|\bvegan\b/i },
  { food: "egg", called: "egg", key: "egg", says: /\beggs?\b|\bvegan\b/i },
  { food: "fish", called: "fish", key: "fish", says: /\bfish\b|\bvegan\b/i },
  { food: "shrimp", called: "shellfish", key: "shellfish", says: /\bshellfish\b|\bvegan\b/i },
  { food: "almond", called: "nuts", key: "tree-nut", says: /\bnuts?\b/i },
  { food: "peanut", called: "peanuts", key: "peanut", says: /\bpeanuts?\b|(?<!\btree\s)\bnuts?\b/i },
  { food: "soy", called: "soy", key: "soy", says: /\bsoya?\b/i },
  { food: "sesame", called: "sesame", key: "sesame", says: /\bsesame\b/i },
] as const;
export type OpenFood = (typeof LEFT_OPEN)[number]["food"];
const ALL = LEFT_OPEN.map(({ food }) => food);

const any = (words: string, flags = "i") => new RegExp(`\\b(?:${words})\\b`, flags);
/** What makes a thing something to eat, also as a flavour: "Cookies & Cream", "Protein Bites", "Pancake Mix". */
const EATEN = any("(?:corn|short|flat|ginger|banana)?breads?|toast|buns?|rolls?|bagels?|pretzels?|crackers?|crisps|chips|popcorn|puffs|pasta|noodles?|spaghetti|macaroni|ramen|pizzas?|lasagn[ae]|dumplings?|tortillas?|burritos?|tacos?|waffles?|(?:cup|pan|cheese|hot)?cakes?|crepes?|muffins?|brownies?|cookies?|biscuits?|wafers?|do(?:ugh)?nuts?|croissants?|pastr(?:y|ies)|pies?|tarts?|quiches?|"
  + "flour|dough|batter|mix|mixes|baking\\skits?|granola|muesli|cereals?|oats?|oatmeal|porridge|bars?|bites|chews|chewables?|gumm(?:y|ies)|cand(?:y|ies)|sweets|chocolates?|cocoa|caramels?|fudge|toffees?|marshmallows?|puddings?|desserts?|ice cream|gelato|yogh?urts?|cheeses?|milk|milkshakes?|creamers?|cream|butter|spreads?|sauces?|dressings?|dips?|pesto|hummus|mayo(?:nnaise)?|ketchup|soups?|broth|stock|seasonings?|spices?|syrups?|jams?|honey|"
  + "drinks?|beverages?|juices?|smoothies|teas?|wine|beers?|whey|protein|powders?|supplements?|vitamins?|creatine|snacks?|foods?|meals?|sandwich(?:es)?|salads?|sausages?|burgers?|nuggets|jerky|meat|beef|pork|ham|bacon|lamb|ribs|turkey|chicken|fish|salmon|tuna|eggs?|fruits?|raisins|dates|nuts?|peanuts?|almonds?|seeds?|beans?|rice|salt|sugar|gels?|capsules|tablets|softgels|treats?");
/** What is used with food, and its name comes last: "Pizza Cutter", "Bread Knife", "Protein Shaker". A tin, a box, a bag, a pot or a bowl can be full: "Cookie Tin". */
const TOOLS = "cutters?|kni(?:fe|ves)|makers?|machines?|slicers?|peelers?|graters?|frothers?|kettles?|cookers?|(?:hand|stand|electric)\\smixers?|blenders?|shakers?|containers?|thermometers?|timers?|scales?|air\\sfryers?|skillets?|cookbooks?|(?:cooking|recipe|cook)\\sbooks?|(?:cake|cooling|spice|drying)\\s(?:racks?|stands?)|m(?:ou|o)lds?|waffle\\sirons?|(?:pizza|baking)\\s(?:steels?|stones?|peels?|mats?|sheets?)|rolling\\spins?|(?:toaster|pizza|dutch|electric)\\sovens?|(?:baking|frying|cake|muffin|loaf|grill|roasting|sauce|bread|pie|brownie|crepe)\\spans?|cutting\\sboards?|pull-?up\\sbars?|(?:baking|storage|empty|reusable|silicone|lunch|bento)\\s(?:tins?|trays?|box(?:es)?|bags?|bowls?|jars?|baskets?)";
const GEAR = any(`(?:${TOOLS}|shoes?|sneakers|trainers|boots|sandals|insoles?|socks|t-?shirts?|tees?|tank\\stops?|shorts|leggings|tights|joggers|bras?|hood(?:y|ies?)|jackets?|gloves|beanies?|belts?|straps?|(?:knee|elbow|arm|calf|leg|compression)\\ssleeves?|(?:wrist|knee|hand|ankle|thumb)\\swraps?|(?:resistance|exercise|elastic|workout|yoga|loop|booty)\\s(?:loop\\s)?bands?|dumb-?bells?|kettle-?bells?|barbells?|(?:ankle|wrist)\\sweights?|weight\\s(?:plates|vests?|bench(?:es)?)|(?:squat|power|weight)\\sracks?|(?:foam|ab|massage|muscle)\\srollers?|(?:jump|skipping|battle)\\sropes?|(?:yoga|exercise|gym|floor)\\s(?:mats?|blocks?)|(?:yoga|exercise|medicine|slam|massage|stability|tennis|foot|basket|golf)\\s?balls?|(?:water|drinking|sports?)\\sbottles?|flasks?|tumblers?|smart\\s?watch(?:es)?|(?:fitness|sleep|activity)\\strackers?|heart\\srate\\smonitors?|headphones|earbuds|backpacks?|duffels?|gym\\sbags?|towels?|treadmills?|(?:exercise|road|mountain)?\\s?bikes?|helmets?|goggles|massagers?|massage\\sguns?|planners?|kinesiology\\stape)(?!['’])`);
const NUMBER = "\\d+(?:g|gr|kg|mg|mcg|µg|iu|ml|cl|dl|l|oz|lbs?|ct|pcs?|pk|caps|in|cm|mm|m|ft)?", UNIT = "grams?|kilos?|g|gr|kg|mg|mcg|µg|iu|ml|cl|dl|lit(?:er|re)s?|fl|oz|ounces?|lbs?|pounds?|ct|count|pcs?|pieces?|pk|servings?|inch(?:es)?|in|cm|mm|ft";
/** Words that say nothing about what it is. */
const LITTLE = `(?:${NUMBER}|${UNIT}|of|organic|natural|all-natural|premium|pure|bulk|fresh|raw|whole|large|medium|small|mini|family|value|size|packs?|bags?|box(?:es)?|jars?|bottles?|tins?|cans?|tubs?|pouch(?:es)?|cases?|sets?|default|title|non-gmo|unsalted|salted|unsweetened|extra|quality|grade|the|new|black|white|blue|red|green|gr[ae]y|pink|one|men|women|unisex|x|xx?[sl]|[sml])(?![\\p{L}\\d'’])`;
const EMPTY = new RegExp(`^(?:[\\s,.()/|–—&+"%-]|(?<![\\p{L}\\d])${LITTLE})*$`, "iu"), TOOL_LAST = new RegExp(`\\b(?:${TOOLS})(?:[\\s,.()/|–—"%-]|(?<![\\p{L}\\d])${LITTLE})*$`, "iu");
const partsOf = (words: string) => words.split(/[+&,;|/()]|\s[-–—]\s|\b(?:and|with|plus|includ\w+|free|for|from|of|in)\b/i);
const isTool = (part: string) => !EATEN.test(part) || TOOL_LAST.test(part);
const isGear = (words: string) => GEAR.test(words) && partsOf(words).every((part) => EMPTY.test(part) || (GEAR.test(part) && isTool(part)));
/** Nobody eats it: its own name says so, or they looked for such a thing and its name has nothing to eat. "Protein Bar + Free Shaker" is something to eat. */
const notEaten = (said: readonly string[], query: string): boolean => isGear(said[0]) || (isGear(query) && said.every((words) => partsOf(words).every(isTool)));

/** A few plain things that the classes of plain foods do not have. */
const PLAIN = /^(?:(?:sea|table|rock|himalayan|pink|kosher)\s)*salt$|^(?:black\s|white\s)?pepper(?:corns?)?$|^(?:manuka\s|acacia\s)?honey$|^maple syrup$|^(?:cane\s|brown\s|coconut\s)?sugar$|^(?:coconut|sunflower|rapeseed|canola)\soil$|^(?:apple cider|balsamic|white wine|red wine)\svinegar$|^(?:sparkling|mineral|coconut)\swater$|^(?:green|black|herbal|peppermint|chamomile|rooibos|ginger)\stea$|^(?:ground\s)?(?:cinnamon|turmeric|paprika|cumin|ginger|oregano|basil|thyme|rosemary)$|^(?:stevia|erythritol|xylitol)$/i;
const SMALL = new RegExp(`(?<![\\p{L}\\d])(?:${NUMBER}|${UNIT}|(?:packs?|cases?|box|bags?|sets?)\\sof|organic|natural|all-natural|premium|pure|bulk|fresh|raw|large|small|family|value|size|packs?|bags?|jars?|bottles?|non-gmo|unsalted|salted|unsweetened|dried|frozen|wild|quality)(?![\\p{L}\\d])`, "giu");
/** The foods that a plain single food is known to be, or null when it is not one: "Brown Rice 5 lb", "Extra Virgin Olive Oil 500 ml". The name of the shop may stand before it, and its options are only sizes. */
function plainFood([title, ...more]: readonly string[], shop: string): readonly string[] | null {
  const name = shop && title.toLowerCase().startsWith(`${shop.toLowerCase()} `) ? title.slice(shop.length) : title, bare = name.replace(SMALL, " ").replace(/[^\p{L}\s-]+|\s-\s/gu, " ").replace(/\s+/g, " ").trim();
  if (!bare || !more.every((words) => words === title || EMPTY.test(words))) return null;
  return PLAIN.test(bare) ? [] : classifyWholeFood({ foodName: bare })?.intrinsic ?? null;
}

/** Supplements by their name, and the foods that can be in one without a word of it. All others, and all that come as something to eat, are asked. */
const PILL = any("capsules?|caps|tablets?|powders?|softgels?|drops|liquid|lozenges?|supplements?|glycinate|bisglycinate|citrate|malate|threonate|picolinate|gluconate|oxide|\\d+\\s?(?:mg|mcg|µg|iu)");
const MINERAL = any("vitamins?\\s(?:[abck]\\d{0,2}|d\\d?)|b[\\s-]?(?:12|complex)|magnesium|zinc|iron|calcium|potassium|selenium|iodine|biotin|fol(?:ate|ic acid)|curcumin|turmeric");
const SUPPLEMENTS: readonly (readonly [RegExp, readonly OpenFood[]])[] = [
  [any("creatine|electrolytes?|beta[\\s-]?alanine|citrulline|carnitine|theanine|glutamine|arginine|tyrosine|lysine|leucine|taurine|glycine|bcaas?|eaas?|hmb|ashwagandha|rhodiola|psyllium|melatonin"), []],
  [any("omega[\\s-]?3s?|(?:fish|krill|cod liver|algae) oil"), ["fish", "shrimp", "soy"]], [any("collagen|gelatine?"), ["fish"]], [any("glucosamine|chondroitin|chitosan"), ["fish", "shrimp"]], [any("probiotics?"), ["milk", "soy"]],
  [any("whey|casein"), ["milk", "soy", "egg", "wheat"]],
];
/** Oil in a soft capsule can be of soy or peanut, and its shell of fish. A taste of chocolate can have milk and soy. */
const SOFT = any("soft-?\\s?gels?|gel\\s?caps|liquid"), SWEET = any("chocolate|cocoa|caramel"), AS_USUAL = any("softgels?|capsules?|tablets?|powders?|supplements?|creatine|whey|proteins?|vitamins?|drinks?|mix|(?:fish|cod liver)\\soil|chocolate|cocoa|caramel|fruit|salt|sugar", "gi");
function supplement(said: readonly string[]): readonly OpenFood[] | null {
  const words = said.join(" | "), found = SUPPLEMENTS.filter(([name]) => name.test(words)).map(([, open]) => open);
  if ((!found.length && !(MINERAL.test(words) && PILL.test(words))) || EATEN.test(words.replace(AS_USUAL, " "))) return null;
  return [...found.flat(), ...(SOFT.test(words) ? ["soy", "peanut", "fish"] as const : []), ...(SWEET.test(words) ? ["milk", "soy"] as const : [])];
}

/** The foods that can be in this product without a word of it. `said`: its title, then its flavour and options. `claims`: what the shop says that is not in it. */
export function openIn({ said, shop, query, claims }: { said: readonly string[]; shop: string; query: string; claims: string }): OpenFood[] {
  const names = said.slice(0, 12).map((words) => words.slice(0, 300).trim());
  if (!names.length || notEaten(names, query)) return [];
  const plain = plainFood(names, shop), open: readonly OpenFood[] = plain ? LEFT_OPEN.filter(({ key }) => plain.includes(key)).map(({ food }) => food) : supplement(names) ?? ALL;
  return LEFT_OPEN.filter(({ food, says }) => open.includes(food) && !says.test(claims)).map(({ food }) => food);
}
