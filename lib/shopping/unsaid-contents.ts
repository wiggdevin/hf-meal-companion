/** What a shop leaves open. It sends no label, so "Croissants" does not say that there is wheat, milk and egg in it, and no list of dishes is ever complete.
 *  So for somebody who may not eat one of these foods it is the other way round: the shop has to say that the product is free of it. Not asked of a thing that nobody eats, a plain single food and a supplement that never has it. A product is one of these only when every word of its name is known here: "Shaker 600 ml" is, and "Furikake Shaker" is not. */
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

const only = (words: string) => new RegExp(`(?<![\\p{L}\\d])(?:${words})(?![\\p{L}\\d'’])`, "giu"), has = (words: string) => new RegExp(`(?<![\\p{L}\\d])(?:${words})(?![\\p{L}\\d'’])`, "iu");
/** Nothing is left of these words when all that is known is taken out. */
const allKnown = (words: string, ...known: RegExp[]): boolean => !/[\p{L}\d]/u.test(known.reduce((left, one) => left.replace(one, " "), words));
const NUMBER = "\\d+(?:g|gr|kg|mg|mcg|µg|iu|ml|cl|dl|l|oz|lbs?|ct|pcs?|pk|caps|in|cm|mm|m|ft|qt)?", UNIT = "grams?|kilos?|g|gr|kg|mg|mcg|µg|iu|ml|cl|dl|lit(?:er|re)s?|l|fl|oz|ounces?|lbs?|pounds?|ct|count|pcs?|pieces?|pk|servings?|inch(?:es)?|in|cm|mm|ft|qt|quarts?";
/** Words that say how much it is, or nothing. A meal can come in a cup or a tray, so these are not here. */
const SMALL = `${NUMBER}|${UNIT}|(?:packs?|cases?|box|bags?|sets?)\\sof|organic|natural|all-natural|premium|pure|bulk|fresh|raw|large|small|family|value|size|packs?|bags?|jars?|bottles?|non-gmo|unsalted|salted|unsweetened|dried|frozen|wild|quality|default|title`;

/** Things that nobody eats. The name of a food is only here as a part of the name of a thing: "Pizza Cutter", "Protein Shaker". */
const WORN = "(?:running\\s|gym\\s|training\\s)?shoes?|sneakers|trainers|boots|sandals|t-?\\s?shirts?|tank\\stops?|shorts|leggings|tights|joggers|bras?|hood(?:y|ies?)|jackets?|gloves|dumb-?\\s?bells?|kettle-?\\s?bells?|barbells?|(?:ankle|wrist)\\sweights?|weight\\s(?:plates?|vests?|bench(?:es)?)|(?:yoga|exercise|gym|floor)\\smats?";
const THINGS = `${WORN}|insoles?|socks|beanies?|(?:weight-?\\s?lifting|lifting|gym|running|dip|leather)\\sbelts?|(?:lifting|yoga|chest|wrist|carry(?:ing)?|stretching)\\sstraps?|(?:knee|elbow|arm|calf|leg|compression)\\ssleeves?|(?:wrist|knee|hand|ankle|thumb)\\swraps?|(?:resistance|exercise|elastic|workout|yoga|loop|booty)\\s(?:loop\\s)?bands?|(?:squat|power|weight|dumbbell)\\sracks?|(?:foam|ab|massage|muscle)\\srollers?|(?:jump|skipping|battle)\\sropes?|yoga\\sblocks?|(?:yoga|exercise|medicine|slam|massage|stability)\\sballs?|(?:water|drinking|sports?|gym|blender)\\sbottles?|flasks?|tumblers?|smart\\s?watch(?:es)?|(?:fitness|sleep|activity)\\strackers?|heart\\srate\\smonitors?|headphones|earbuds|backpacks?|duffels?|gym\\sbags?|towels?|treadmills?|(?:exercise|road|mountain|spin)\\sbikes?|bike\\shelmets?|goggles|massagers?|massage\\sguns?|kinesiology\\stape|pull-?\\s?up\\sbars?`
  + "|(?:protein\\s)?shaker\\s(?:bottles?|cups?)|(?:protein\\s)?shakers?|(?:pizza|cookie|biscuit|pastry|ravioli)\\scutters?|pizza\\swheels?|(?:bread|cheese|butter|steak|chef(?:['’]?s)?|kitchen|paring|santoku)\\skni(?:fe|ves)|(?:bread|pasta|waffle|pancake|crepe|popcorn|ice\\scream|yogh?urt)\\smakers?|waffle\\sirons?|(?:egg|apple|mandoline|vegetable)\\s(?:slicers?|peelers?)|milk\\sfrothers?|(?:tea|electric)\\skettles?|(?:rice|pressure|slow|egg)\\scookers?|(?:hand|stand|electric)\\smixers?|blenders?|(?:meat|food|kitchen)\\sthermometers?|(?:egg|kitchen)\\stimers?|(?:food|kitchen|body|bathroom|digital|smart)\\sscales?|air\\sfryers?|skillets?|(?:frying|grill|sauce|roasting)\\s?pans?|dutch\\sovens?|(?:toaster|pizza)\\sovens?|pizza\\s(?:stones?|steels?|peels?)|(?:(?:muffin|cake|loaf)\\s)?baking\\s(?:tins?|pans?|trays?|sheets?|mats?|steels?|stones?)|cake\\sstands?|cooling\\sracks?|rolling\\spins?|cutting\\sboards?|measuring\\s(?:cups?|spoons?)|(?:meal\\sprep|food\\sstorage)\\scontainers?|lunch\\s(?:box(?:es)?|bags?)";
/** These can be full, so their name says what they are made of: "Bento Box" is a meal too. */
const VESSELS = "bento\\sbox(?:es)?|(?:muffin|cake|loaf|bread|pie|springform|bundt)\\s(?:tins?|pans?|trays?)|(?:storage|baking|mixing)\\s(?:tins?|box(?:es)?|bags?|bowls?|jars?|baskets?|containers?)|(?:cake|muffin|ice|baking)\\sm(?:ou)?lds?";
const MADE_OF = "silicone|non-?\\s?stick|(?:carbon\\s|stainless\\s)?steel|stainless|metal|alumini?um|cast\\siron|glass|ceramic|plastic|bamboo|wood(?:en)?|bpa[\\s-]free|leak-?\\s?proof|insulated|empty";
const GEAR_WORDS = `${SMALL}|${MADE_OF}|with|and|for|of|the|by|x|xx?[sl]|[sml]|medium|mini|sets?|pairs?|cups?|one|two|new|black|white|blue|navy|red|green|gr[ae]y|pink|purple|orange|yellow|beige|brown|men(?:['’]?s)?|women(?:['’]?s)?|unisex|kids?(?:['’])?|adults?|adjustable|non-?\\s?slip|anti-?\\s?slip|thick|extra|wide|narrow|mouth|heavy|light|lightweight|duty|portable|fold(?:able|ing)|waterproof|breathable|reusable|washable|professional|pro|classic|compact|home|kitchen|gym|fitness|sports?|training|workout|exercise|weight-?\\s?lifting|power-?\\s?lifting|running|cycling|yoga|pilates|crossfit|boxing|hiking|swimming|speed|hex|rubber|neoprene|vinyl|cork|foam|nylon|leather|cotton|wool|digital|electric|smart|wireless|door-?\\s?way|wall|mounted|indoor|outdoor|hand|grips?|handles?|lids?|straws?|straps?|stands?|racks?|wheels?|carry(?:ing)?\\s(?:bag|case|strap)|mixing\\sball|wire\\swhisk|(?:\\d+\\s)?compartments?|high|low|waist(?:ed)?|seamless|long|short|sleeves?|soft|buttery\\ssoft|hydro|wide|chest`
  + "|nike|adidas|asics|puma|reebok|garmin|fitbit|polar|manduka|trx|ninja|philips|cosori|tefal|instant\\spot|kitchenaid|cuisinart|oxo|pyrex|vitamix|nutribullet|lodge";
const A_THING = has(THINGS), A_WORN = has(WORN), A_VESSEL = has(VESSELS), OF_THIS = has(MADE_OF), OF_THINGS = only(`${THINGS}|${VESSELS}`), OF_GEAR = only(GEAR_WORDS);
/** What makes a thing something to eat, also as a flavour: "Protein Bites", "Dumbbell Gummies". */
const EATEN = /\b(?:\w*breads?|toast|buns?|rolls|bagels?|pretzels?|crackers?|crisps|chips|popcorn|puffs|pasta|noodles?|pizzas?|dumplings?|tacos?|waffles?|\w*cakes?|muffins?|brownies?|cookies?|biscuits?|wafers?|do(?:ugh)?nuts?|pastr(?:y|ies)|pies?|tarts?|flour|dough|batter|mix(?:es)?|granola|muesli|cereals?|oats?|oatmeal|porridge|bars?|bites|chews|chewables?|gumm(?:y|ies)|jell(?:y|ies)|cand(?:y|ies)|lollipops?|sweets?|sour|choco\w*|cocoa|caramels?|fudge|toffees?|marzipan|liquorice|licorice|truffles?|marshmallows?|desserts?|ice cream|yogh?urts?|cheeses?|milk|milkshakes?|shakes?|creamers?|cream|butter|spreads?|sauces?|dips?|soups?|seasonings?|spices?|syrups?|jams?|honey|drinks?|beverages?|juices?|punch|lemonade|teas?|whey|proteins?|powders?|supplements?|vitamins?|creatine|pre-?workout|isolate|gainer|snacks?|foods?|meals?|edible|flavou?r\w*|vanilla|jerky|meat|beef|chicken|fish|eggs?|fruits?|nuts?|peanuts?|almonds?|seeds?|beans?|gels?|capsules|tablets|softgels|treats?)\b/i;
/** Its own name says so. Or they looked for something to wear, a weight or a mat, where a name is often only a brand: "Nike Pegasus 41". */
function notEaten([title, ...more]: readonly string[], query: string): boolean {
  const name = title.replace(/\bbuttery\s(?=soft\b)/i, " "), all = [name, ...more];
  if (A_WORN.test(query) && !/[&+,]|\b(?:and|or|plus|with)\b/i.test(query) && !EATEN.test(query) && !all.some((words) => EATEN.test(words))) return true;
  return (A_THING.test(name) || (A_VESSEL.test(name) && OF_THIS.test(name))) && all.every((words) => allKnown(words, OF_THINGS, OF_GEAR));
}

/** Plain things that the classes of plain foods do not have. */
const PLAIN = /^(?:(?:sea|table|rock|himalayan|pink|himalayan pink|kosher)\s)*salt$|^(?:black\s|white\s)?pepper(?:corns?)?$|^(?:manuka\s|acacia\s)?honey$|^maple syrup$|^(?:cane\s|brown\s|coconut\s)?sugar$|^(?:coconut|sunflower|rapeseed|canola)\soil$|^(?:apple cider|balsamic|white wine|red wine)\svinegar$|^(?:sparkling|mineral|coconut)\swater$|^(?:green|black|herbal|peppermint|chamomile|rooibos|ginger)\stea$|^(?:long|medium|short)[\s-]grain\s(?:(?:white|brown)\s)?rice$|^(?:red|green|brown|black|yellow|french|split)\slentils$|^split\speas$|^(?:ground\s)?(?:cinnamon|turmeric|paprika|cumin|ginger|oregano|basil|thyme|rosemary)$|^(?:stevia|erythritol|xylitol)$/i;
/** Never the taste of something else. "Mango" and "Green Tea" alone can be the name of a bar or an ice cream, so then they have to look for a plain food themselves, or it has to be called raw or whole. */
const NO_TASTE = /\b(?:rice|quinoa|buckwheat|millet|oats|lentils?|beans?|peas|chickpeas|(?:chia|flax|hemp) seeds|water|breasts?|thighs?|drumsticks?|steaks?|chops?|loins?|ground (?:beef|chicken|turkey|pork|lamb))$/i, AS_IT_GREW = has("raw|fresh|whole|dried");
const SIZES = only(SMALL);
/** The foods that a plain single food is known to be, or null when it is not one: "Brown Rice 5 lb", "Extra Virgin Olive Oil 500 ml". */
function plainName(title: string): readonly string[] | null {
  if (/[&+/|]|\b(?:and|with)\b/i.test(title)) return null;
  const bare = title.replace(/\bgluten[\s-]free\b/gi, " ").replace(SIZES, " ").replace(/\s[-–—]\s|[()]/g, ",").replace(/[^\p{L}\s,-]+/gu, " ").replace(/\s+/g, " ").replace(/^[\s,-]+|[\s,-]+$/g, "").replace(/\s?,[\s,]*/g, ", ");
  if (PLAIN.test(bare)) return [];
  const known = bare ? classifyWholeFood({ foodName: bare }) : null;
  // Frozen potatoes and frozen chicken are often fried or in a batter, and "Turkey" can be sliced meat with more in it.
  return !known || (/\bfrozen\b/i.test(title) && !/^(?:fruit|vegetables|legume|corn|red meat)$/.test(known.label)) || (known.label === "poultry" && /^\w+$/.test(bare)) ? null : known.intrinsic;
}
const plainFood = ([title, ...more]: readonly string[], query: string): readonly string[] | null =>
  more.every((words) => words === title || allKnown(words, SIZES)) && (NO_TASTE.test(title.replace(SIZES, " ").replace(/[^\p{L}]+$/u, "")) || AS_IT_GREW.test(title) || plainName(query)) ? plainName(title) : null;

/** Supplements by their name, and the foods that can be in one without a word of it. */
const MINERAL = "vitamins?\\s(?:[abck]\\d{0,2}|d\\d?)|b[\\s-]?(?:12|complex)|magnesium|zinc|iron|calcium|potassium|selenium|iodine|biotin|fol(?:ate|ic\\sacid)|curcumin|turmeric";
const SUPPLEMENTS: readonly (readonly [string, readonly OpenFood[]])[] = [
  ["creatine|electrolytes?|beta[\\s-]?alanine|citrulline|carnitine|theanine|glutamine|arginine|tyrosine|lysine|leucine|taurine|glycine|bcaas?|eaas?|hmb|ashwagandha|rhodiola|psyllium|melatonin", []],
  ["omega[\\s-]?3s?|(?:fish|krill|cod\\sliver|algae)\\soil", ["fish", "shrimp", "soy"]], ["collagen|gelatine?", ["fish"]], ["glucosamine|chondroitin|chitosan", ["fish", "shrimp"]],
];
/** These are in food and drinks too, so they have to come as a pill or a powder. */
const NEEDS_FORM: readonly (readonly [string, readonly OpenFood[]])[] = [["probiotics?", ["milk", "soy"]], [MINERAL, []]];
const FORM = "capsules?|caps|tablets?|powders?|softgels?|soft\\sgels?|gel\\s?caps|drops|liquid|lozenges?|supplements?|glycinate|bisglycinate|citrate|malate|threonate|picolinate|gluconate|oxide|\\d+\\s?(?:mg|mcg|µg|iu)";
/** A taste of fruit adds none of these foods. Chocolate, vanilla and cream can, and a name with "protein", "shake" or "formula" is asked too. */
const TASTES = "un-?flavou?red|flavou?r(?:ed)?|citrus|lemon|lime|orange|(?:mixed\\s)?berry|(?:blue\\s)?raspberry|blueberry|strawberry|cherry|watermelon|grape|tropical|fruit\\spunch|peach|mango|apple|pineapple|salt";
const SUPPLEMENT_WORDS = `monohydrate|hcl|nitrate|microni[sz]ed|creapure|instant|high|strength|potency|absorption|extra|ultra|triple|double|daily|plus|and|with|for|per|the|men|women|adults|vegan|vegetarian|vegetable|veggie|hydroly[sz]ed|peptides?|marine|bovine|grass[\\s-]fed|type|i{1,3}|epa|dha|complex|chelated|buffered|husks?|root|extract|[ld]|sleep|immune|bone|joint|heart|support|hydration|drink\\smix|gluten[\\s-]free|dairy[\\s-]free|soy[\\s-]free|sugar[\\s-]free|optimum\\snutrition|now(?:\\sfoods)?|thorne|myprotein|nutricost|bulksupplements|lmnt|nuun|nordic\\snaturals|solgar|nature\\smade|doctor['’]?s\\sbest|life\\sextension|jarrow`;
const NAMED = [...SUPPLEMENTS.map(([name, open]) => ({ name: has(name), open, form: false })), ...NEEDS_FORM.map(([name, open]) => ({ name: has(name), open, form: true }))], OF_PILLS = only([...SUPPLEMENTS, ...NEEDS_FORM].map(([name]) => name).join("|")), OF_FORM = only(`${FORM}|${TASTES}|${SUPPLEMENT_WORDS}|${SMALL}`), A_FORM = has(FORM);
/** Oil in a soft capsule can be of soy or peanut, and its shell of fish. */
const SOFT = has("soft-?\\s?gels?|gel\\s?caps|liquid");
function supplement(said: readonly string[]): readonly OpenFood[] | null {
  const words = said.join(" | "), first = said[0].split(/[+&]|\b(?:with|plus|and)\b/i)[0], found = NAMED.filter(({ name }) => name.test(words));
  // "Powder with Iron" does not say what the powder is.
  if (!found.some(({ name }) => name.test(first)) || (found.every(({ form }) => form) && !A_FORM.test(words)) || !allKnown(words, OF_PILLS, OF_FORM)) return null;
  return [...found.flatMap(({ open }) => open), ...(SOFT.test(words) ? ["soy", "peanut", "fish"] as const : [])];
}

/** The foods that can be in this product without a word of it. `said`: its title, then its flavour and options. `claims`: what the shop says that is not in it. */
export function openIn({ said, query, claims }: { said: readonly string[]; query: string; claims: string }): OpenFood[] {
  const names = said.slice(0, 12).map((words) => words.slice(0, 300).trim());
  if (!names.length || notEaten(names, query)) return [];
  const plain = plainFood(names, query), open: readonly OpenFood[] = plain ? LEFT_OPEN.filter(({ key }) => plain.includes(key)).map(({ food }) => food) : supplement(names) ?? ALL;
  return LEFT_OPEN.filter(({ food, says }) => open.includes(food) && !says.test(claims)).map(({ food }) => food);
}
