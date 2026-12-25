/** What a shop leaves open. It sends no label, so "Croissants" does not say that there is wheat, milk and egg in it, and no list of dishes is ever complete.
 *  So for somebody who may not eat one of these foods it is the other way round: the name has to say that the product is free of it (`name-claims.ts`).
 *  Not asked of a thing that nobody eats, a plain single food and a supplement that never has it. These are closed lists: every word of the name is known here, or the shop is asked. The description never clears a product, it only makes one doubtful. */
import { allKnown, COUNT, has, MASS, only, VOLUME } from "@/lib/shopping/known-words";
import { textOf } from "@/lib/shopping/product-words";

/** `food` is the word the food rules judge, `called` the one a person reads, and `says` what in "gluten free, vegan" speaks of it. */
export const LEFT_OPEN = [
  { food: "wheat", called: "gluten", says: /\bgluten|\bGF\b|\bgrain[\s-]?(?:free|less)\b/i },
  { food: "milk", called: "milk", says: /\bdairy|\bmilk|\bvegan\b/i },
  { food: "egg", called: "egg", says: /\beggs?\b|\bvegan\b/i },
  { food: "fish", called: "fish", says: /\bfish\b|\bvegan\b/i },
  { food: "shrimp", called: "shellfish", says: /\bshellfish\b|\bvegan\b/i },
  { food: "almond", called: "nuts", says: /\bnuts?\b/i },
  { food: "peanut", called: "peanuts", says: /\bpeanuts?\b|(?<!\btree\s)\bnuts?\b/i },
  { food: "soy", called: "soy", says: /\bsoya?\b/i },
  { food: "sesame", called: "sesame", says: /\bsesame\b/i },
] as const;
export type OpenFood = (typeof LEFT_OPEN)[number]["food"];
const ALL = LEFT_OPEN.map(({ food }) => food), EVERYDAY = "default\\stitle|title|premium|quality|new|of|the";

/** Things that nobody eats. The name of a food is only here as a part of the name of a thing: "Pizza Cutter", "Protein Shaker". */
const WORN = "(?:running|gym|training|walking|hiking|trail)?\\s?(?:shoes?|boots|socks)|sneakers|trainers|sandals|t-?\\s?shirts?|tank\\stops?|shorts|leggings|tights|joggers|sweatpants|bras?|hood(?:y|ies?)|jackets?|gloves";
const WEIGHTS = "dumb-?\\s?bells?|kettle-?\\s?bells?|barbells?|(?:ankle|wrist|hand)\\sweights?|(?:weight|bumper)\\splates?|weighted\\svests?|weight\\s(?:vests?|bench(?:es)?)|(?:medicine|slam)\\sballs?";
const BRANDED = `${WORN}|(?:yoga|exercise|gym|floor|pilates)\\smats?|insoles?|beanies?|headbands?|(?:weight-?\\s?lifting|weight|lifting|gym|running|dip|leather)\\sbelts?|(?:lifting|yoga|chest|wrist|carry(?:ing)?|stretching)\\sstraps?|(?:knee|elbow|arm|calf|leg|compression)\\ssleeves?|(?:wrist|knee|hand|ankle|thumb)\\swraps?|knee\\sbraces?|(?:resistance|exercise|elastic|workout|yoga|loop|booty)\\s(?:loop\\s)?bands?|(?:squat|power|weight|dumbbell)\\sracks?|(?:foam|ab|massage|muscle)\\srollers?|ab\\swheels?|(?:jump|skipping|battle|speed)\\sropes?|yoga\\sblocks?|pilates\\srings?|(?:sleep|eye)\\smasks?|pedometers?|(?:yoga|exercise|massage|stability)\\sballs?|smart\\s?watch(?:es)?|(?:fitness|sleep|activity)\\strackers?|heart\\srate\\smonitors?|headphones|memory\\sfoam\\spillows?|pillows|mouth\\stape|(?:sunrise\\s)?alarm\\sclocks?|white\\snoise\\smachines?|mattress\\stoppers?|bed\\ssheets|gym\\schalk|fitness\\s(?:journals?|watch(?:es)?)|smart\\srings?|earbuds|ear\\splugs|backpacks?|duffels?|gym\\sbags?|towels?|treadmills?|rowing\\smachines?|(?:exercise|road|mountain|spin)\\sbikes?|bike\\shelmets?|goggles|massagers?|massage\\sguns?|kinesiology\\stape|(?:pull|push)-?\\s?up\\sbars?|hand\\sgrippers?|suspension\\strainers?|punching\\sbags?|weighted\\sblankets?|(?:body(?:\\sweight|\\sfat)?|bathroom|smart|digital)\\sscales?|(?:body\\s)?tape\\smeasures?|blood\\spressure\\smonitors?|pill\\s(?:organi[sz]ers?|box(?:es)?|cutters?)`, SPORT = `${BRANDED}|${WEIGHTS}`;
const KITCHEN = "(?:water|drinking|sports?|gym|blender)\\s(?:bottles?|jugs?)|flasks?|tumblers?|(?:protein\\s)?shaker\\s(?:bottles?|cups?)|(?:protein\\s)?shakers?|(?:pizza|cookie|biscuit|pastry|ravioli)\\scutters?|(?:bread|cheese|butter|steak|chef(?:['’]?s)?|kitchen|paring|santoku)\\skni(?:fe|ves)|knife\\ssets?|(?:bread|pasta|waffle|pancake|crepe|popcorn|ice\\scream|yogh?urt)\\smakers?|waffle\\sirons?|(?:egg|apple|mandoline|vegetable)\\s(?:slicers?|peelers?)|milk\\sfrothers?|(?:tea|electric|glass)\\skettles?|(?:rice|pressure|slow|egg)\\scookers?|instant\\spots?|(?:hand|stand|electric)\\smixers?|(?:immersion\\s|hand\\s)?blenders?|food\\sprocessors?|(?:meat|food|kitchen)\\sthermometers?|(?:egg|kitchen)\\stimers?|(?:food|kitchen)\\sscales?|air\\sfryers?|skillets?|(?:frying|grill|sauce|roasting)\\s?pans?|dutch\\sovens?|(?:toaster|pizza)\\sovens?|pizza\\s(?:stones?|steels?|peels?)|(?:(?:muffin|cake|loaf)\\s)?baking\\s(?:tins?|pans?|trays?|sheets?|mats?|steels?|stones?)|cake\\sstands?|cooling\\sracks?|rolling\\spins?|(?:cutting|chopping)\\sboards?|measuring\\s(?:cups?|spoons?)|(?:meal\\sprep|food\\sstorage|food)\\scontainers?|mixing\\sbowls?|muffin\\s(?:tins?|pans?)|pots\\sand\\spans|can\\sopeners?|spatulas?|parchment\\spaper|ice\\scube\\strays?";
/** These can be full, so their name says what they are made of: a "Bento Box" and a "Lunch Box" are meals too. */
const VESSELS = "(?:bento|lunch)\\s(?:box(?:es)?|bags?)|(?:muffin|cake|loaf|bread|pie|springform|bundt)\\s(?:tins?|pans?|trays?)|storage\\s(?:tins?|box(?:es)?|bags?|bowls?|jars?|baskets?|containers?)|(?:cake|muffin|ice|baking)\\sm(?:ou)?lds?";
const MADE_OF = "silicone|non-?\\s?stick|(?:carbon\\s|stainless\\s)?steel|stainless|metal|alumini?um|cast\\siron|glass|ceramic|plastic|bamboo|wood(?:en)?|bpa[\\s-]free|leak-?\\s?proof|insulated|empty";
const GEAR_WORDS = `${EVERYDAY}|${MADE_OF}|(?:sets?|packs?)\\sof\\s\\d+|\\d+[\\s-]?(?:packs?|pcs?|pieces?|pairs?|cups?|ct|count)|${VOLUME}|\\d+(?:[.,]\\d+)?(?:\\s|-)?(?:in|inch(?:es)?|cm|mm|m|ft|feet|w|watts?|k|v|compartments?|tiers?|speeds?)?|with|and|for|by|x|xx?[sl]|[sml]|small|large|medium|mini|sets?|pairs?|cups?|one|two|black|white|blue|navy|red|green|gr[ae]y|silver|gold|pink|purple|orange|yellow|beige|brown|men(?:['’]?s)?|women(?:['’]?s)?|unisex|kids?(?:['’])?|adults?|adjustable|non-?\\s?slip|anti-?\\s?slip|thick|extra|wide|narrow|mouth|heavy|light|lightweight|duty|portable|fold(?:able|ing)|collapsible|waterproof|breathable|reusable|washable|professional|pro|classic|compact|home|kitchen|gym|fitness|sports?|training|workout|exercise|weight-?\\s?lifting|power-?\\s?lifting|running|cycling|yoga|pilates|crossfit|boxing|hiking|swimming|speed|hex|olympic|rubber|neoprene|fabric|vinyl|cork|foam|high|density|low|nylon|leather|cotton|wool|silk|digital|electric|smart|wireless|bluetooth|door-?\\s?way|wall|mounted|indoor|outdoor|hand|grips?|handles?|lids?|straws?|straps?|stands?|racks?|wheels?|carry(?:ing)?\\s(?:bag|case|strap)|mixing\\sball|wire\\swhisk|storage|compartments?|waist(?:ed)?|seamless|long|short|sleeves?|soft|buttery\\ssoft|hydro|chest|compression|padded|gel\\s(?=padded|boxing)|swim|deep\\stissue|legs?|glutes|bowls?|us|uk|eu|plug|tpe`
  + "|nike|adidas|asics|puma|reebok|brooks|garmin|fitbit|polar|manduka|trx|ninja|philips|cosori|tefal|kitchenaid|cuisinart|oxo|pyrex|vitamix|nutribullet|lodge|blender-?\\s?bottle|bowflex|hoka|saucony|yeti|contigo|hydro\\sflask";
const A_THING = has(`${SPORT}|${KITCHEN}`), A_WEIGHT = has(WEIGHTS), A_VESSEL = has(VESSELS), OF_THIS = has(MADE_OF), OF_THINGS = only(`${SPORT}|${KITCHEN}|${VESSELS}`), OF_GEAR = only(GEAR_WORDS), HEAVY = only(MASS), BY_WEIGHT = has(MASS), A_SPORT = has(BRANDED), OF_SPORT = only(BRANDED);
/** What makes a thing something to eat, also as a flavour: "Protein Bites", "Dumbbell Gummies". */
const EATEN = "\\w*breads?|toast|buns?|rolls|bagels?|pretzels?|crackers?|crisps|chips|popcorn|puffs|pasta|noodles?|ramen|pizzas?|dumplings?|tacos?|waffles?|\\w*cakes?|muffins?|brownies?|cookies?|biscuits?|wafers?|do(?:ugh)?nuts?|pastr(?:y|ies)|pies?|tarts?|flour|dough|batter|mix(?:es)?|granola|muesli|cereals?|oats?|oatmeal|porridge|bars?|bites|chews|chewables?|gumm(?:y|ies)|jell(?:y|ies)|cand(?:y|ies)|lollipops?|sweets?|sour|choco\\w*|cocoa|caramels?|fudge|toffees?|marzipan|liquorice|licorice|truffles?|marshmallows?|desserts?|ice cream|yogh?urts?|cheeses?|milk|milkshakes?|shakes?|creamers?|cream|butter|spreads?|sauces?|dips?|soups?|seasonings?|spices?|syrups?|jams?|honey|drinks?|beverages?|juices?|punch|lemonade|teas?|whey|proteins?|powders?|supplements?|vitamins?|creatine|pre-?workout|isolate|gainer|snacks?|foods?|meals?|edible|flavou?r\\w*|vanilla|jerky|meats?|beef|chicken|fish|eggs?|fruits?|\\w*nuts?|almonds?|seeds?|beans?|(?:energy|isotonic)\\sgels?|gels|capsules|tablets|softgels|treats?|sandwich(?:es)?|baguettes?|scones?|shortbread|olives|croissants?|gyoza|sushi|seitan|tofu|tempeh|lattes?|mocha|brew";
const A_FOOD = new RegExp(`\\b(?:${EATEN})\\b`, "i");
/** Food that comes with it, or that it is full of: "Free protein sample pack included", "Pre-filled cups". */
const FULL = new RegExp(`\\b(?:pre-?\\s?filled|(?:filled|packed) with|bundle|chef|freshly (?:made|baked|prepared)|delivered|gift\\s(?:tin|set|box)|just add water|ready (?:in|to\\s(?:drink|eat))|of protein|servings|samples?|sachets?|sandwich(?:es)?|baguettes?|scones?|truffles?|shortbread|charcuterie|cured meats|frozen|dinner for|layered|grazing|fudge|toppings|sprinkles|icing|dough balls|yeast|semolina|with (?:\\w+\\s){0,2}(?:mix|cand(?:y|ies)|sweets|chocolate|syrup|cookies))\\b|\\b(?:comes? with|includ(?:es?|ing)|free|contains?|inside|plus|bonus|gifts?|kit|(?<=^|[.!?:;]\\s?)with|with\\s(?:an?|our|some|both|two|three|four|\\d+))\\b(?:[:,]?\\s(?!for\\b|to\\b|recipes?\\b)[\\p{L}\\d'’-]+){0,6}?[:,]?\\s(?:${EATEN})\\b`, "iu");
/** "Bamboo Bento Box": "Teriyaki tofu, rice and gyoza." */
const A_MEAL = new RegExp(`\\b(?:${EATEN}|rice|tofu|sushi|gyoza|panettone|selection|dishes|menu)\\b`, "i");
/** Words of sports gear that are food elsewhere: "a cream colour", "pull-up bars". */
const OF_A_SHOE = /\b(?:mix|rolls|bars?|punch|powder|spread|cream|gel|buttery?(?=\s(?:soft|smooth))|energy)\b/gi;
/** What a shop says of gear and hardly ever of food. A name that is only a brand says nothing, so one of these has to stand next to it. */
const OF_GEAR_ONLY = /\b(?:shoes?|sneakers?|trainers|boots?|(?:out|mid|in)?soles?|cushion\w*|mesh|fabric|textile|cotton|polyester|nylon|spandex|elastane|leather|rubber|foam|eva|tpu|breathable|non-?\s?slip|anti-?\s?slip|zip\w*|machine wash\w*|washable|unisex|wearing|joints|resistance|bluetooth|batter(?:y|ies)|steel|adjustable)\b/i;
/** What a shop with sports gear also sells. */
const A_TREAT = /\b(?:gifts?|hampers?|kits?|box|goodies|fuel|refuel|rations?|endurance|energy|hydration|samples?|menu|\d+\s?(?:packs?|pieces|servings)|oreo|reese['’]?s|snickers|ferrero|kinder|lindt|huel|clif|maurten|sis|tailwind|barebells|quest|pieces|lasagn[ae]|macarons?|\w*wafels)\b/i, TO_EAT = /\b(?:ingredients?|allergens?|calories|kcal|flavou?rs?|servings?|delicious|tasty|snacks?|nutrition(?:al)?|shelf[\s-]life|freeze-?\s?dried)\b/i;
/** Its own name says so. Or they looked for sports gear, where a name is often only a brand: "Nike Pegasus 41". */
function notEaten([title, ...more]: readonly string[], query: string, about: string): boolean {
  const name = title.replace(/\bbuttery\s(?=soft\b)/i, " "), all = [name, ...more];
  if (A_SPORT.test(query) && allKnown(query, OF_SPORT, OF_GEAR) && (A_SPORT.test(name) || OF_GEAR_ONLY.test(`${name} ${about}`)) && !TO_EAT.test(about) && !FULL.test(about) && !A_MEAL.test(about.replace(/\benergy\s(?=gels?|bars?)/gi, "snack ").replace(OF_A_SHOE, " ")) && !all.some((words) => A_FOOD.test(words) || A_TREAT.test(words) || BY_WEIGHT.test(words))) return true;
  return (A_THING.test(name) || (A_VESSEL.test(name) && OF_THIS.test(name))) && all.every((words) => allKnown(words, OF_THINGS, ...(A_WEIGHT.test(name) ? [HEAVY] : []), OF_GEAR)) && !FULL.test(about) && (A_THING.test(name) || !A_MEAL.test(about));
}

/** Words of a warning, also in other languages. A food or a supplement with one of these is no longer plain: nobody here can read what it warns of. */
const WARNS = /\b(?:allerg(?:y|ies|ics?|ens?)(?![\s-]free)|intoleran\w+|co?eliacs?|may (?:also |still )?contain|traces?|unsuitable|not suitable|same (?:line|kitchen|equipment|factory|bakery|machines?|facility)|shared|cross[\s-]?contam\w*|(?:can['’]?t|cannot) (?:guarantee|promise)|no dedicated|no \w+[\s-]free|\w+[\s-]free (?:\w+ )?(?:are|is) sold|(?:hope|working|trying) to|working towards|if you eat|yes no|neither|unfortunately|sorry|spuren|zutaten|enth[aä]lt\w*|sporen|bevat\w*|ingredi[eë]nten|contenir|contient|ingr[eé]dientes|contener|contiene|trazas|tracce|ingredienti)\b|[❌🚫✖✗✘⛔👎]/iu;
/** "Ingredients: L-Leucine, emulsifier (lecithin)." */
const LISTED = /\b(?:ingredients?|fillers?|excipients?|bulking agents?)(?:\slist)?\s?[:：-]\s?([^.]{1,500})/giu;
const listsOnly = (about: string, ...known: RegExp[]) => [...about.matchAll(LISTED)].every(([, list]) => allKnown(list, ...known));

/** Plain single foods, as somebody writes them who sells just that, what is in them by nature, and whether that is never the taste of something else. Meat in small bags is jerky, fish in small tins is not only fish, and "Boneless Wings" are in a batter, so these are not here. */
const PLAIN: readonly (readonly [RegExp, readonly OpenFood[], boolean?])[] = ([
  ["(?:(?:long|medium|short)[\\s-]grain\\s)?(?:(?:white|brown|black|red)\\s)?(?:(?:basmati|jasmine|arborio|sushi)\\s)?rice|(?:(?:white|red|black)\\s)?quinoa|buckwheat|millet|(?:(?:red|green|brown|black|yellow|french|split)\\s)?(?:lentils|peas)|chickpeas|(?:black|pinto|navy|cannellini|white|(?:(?:dark|light)\\s)?red\\skidney|kidney|butter)\\sbeans|(?:chia|flax|hemp)\\sseeds|flax\\s?seeds?", [], true],
  ["(?:(?:gala|fuji|granny\\ssmith|honeycrisp|red|green)\\s)?apples?|bananas?|oranges?|lemons?|limes?|pears?|peach(?:es)?|plums?|grapes|(?:frozen\\s)?(?:strawberries|blueberries|raspberries|blackberries|mango(?:e?s)?|broccoli|spinach)|pineapples?|kiwis?|avocados?|carrots?|(?:(?:red|white|gold|sweet|russet)\\s)?potato(?:es)?|(?:(?:red|yellow|white|sweet)\\s)?onions?|garlic|tomato(?:es)?|cucumbers?|cauliflower|zucchini|courgettes?|mushrooms?|cabbage|beetroots?|beets|asparagus|celery|lettuce|butternut\\ssquash", []],
  ["almonds|cashews|(?:walnut|pecan)\\shalves|walnuts|pecans|pistachios|hazelnuts|(?:macadamia|brazil|pine)\\snuts|(?:virgin\\s)?coconut\\s(?:oil|water|sugar)", ["almond"]], ["peanuts", ["peanut"]], ["eggs", ["egg"]], ["(?:salmon|cod)\\sfillets?", ["fish"]],
  ["(?:boneless\\s)?(?:skinless\\s)?chicken\\s(?:breasts?|thighs?)|chicken\\sdrumsticks?|whole\\schicken|chicken|ground\\s(?:beef|turkey|chicken|pork|lamb)|(?:sirloin|ribeye|rump|flank)\\ssteaks?|pork\\s(?:chops?|loin)|lamb\\schops?|beef\\sbrisket", [], true],
  ["(?:(?:extra\\s)?virgin\\s)?olive\\soil|(?:avocado|sunflower|rapeseed|canola)\\soil|(?:sparkling\\s)?(?:mineral\\s)?water|(?:apple\\scider|balsamic|white\\swine|red\\swine)\\svinegar|(?:(?:manuka|acacia)\\s)?honey|maple\\ssyrup|(?:(?:cane|brown|white)\\s)?sugar|(?:(?:fine|coarse|iodi[sz]ed)\\s)?(?:(?:sea|table|rock|kosher|himalayan(?:\\spink)?|pink\\shimalayan)\\s)?salt|baking\\ssoda|(?:ground\\s)?(?:(?:black|white)\\s)?pepper(?:corns?)?|(?:ground\\s)?(?:cinnamon|turmeric|paprika|cumin|ginger|oregano|basil|thyme|rosemary)|stevia|erythritol|xylitol|(?:green|black)\\stea", []],
] as const).map(([names, open, noTaste]) => [new RegExp(`^(?:${names})$`, "i"), open, noTaste]);
const POURED = /\b(?:oil|water|vinegar|honey|syrup)$/i, COUNTED = /\b(?:eggs|water|tea)$/i;
const BESIDE_FOOD = `${EVERYDAY}|organic|natural|pure|raw|fresh|whole|large|bulk|non-gmo|free[\\s-]range|grass[\\s-]fed|bags?|jars?|bottles?|packs?`, SIZE = only(`${BESIDE_FOOD}|${MASS}|${VOLUME}|${COUNT}`), WEIGHED = only(`${BESIDE_FOOD}|${MASS}`);
/** What a shop writes of a plain food only when more was done with it. */
const MADE_WITH = /\b(?:bread(?:ed|ing)|batter(?:ed)?|\w*crumbs?|flour|dough|pies?|cakes?|cookies?|biscuits?|gelato|ice[\s-]cream|sorbet|cand(?:y|ies|ied)|choco\w*|cocoa|fudge|jerky|snacks?|snacking|smoked|cured|fried|crispy|crunchy|roasted|toasted|salted|sweetened|marinad\w*|marinat\w*|season\w*|sauces?|gravy|stuffed|filled|filling|dipped|coat(?:ed|ing)|covered|glazed?|drizzled|flavou?r\w*|infused|mix|blend(?:ed)?|whey|protein (?:powder|bars?)|instant|ready[\s-]to[\s-]eat|pre-?cooked|microwave\w*|kit|bites|truffles?|canned|tinned|broth|casseroles?|crust|rings|loaded|scotch|hand-?\s?made)\b/i;
/** "Potatoes": "Au gratin, serves 4." But not "Perfect for soups and curry". */
const A_DISH = /\b(?:gratin|mash(?:ed)?|(?:twice|stone)?-?\s?baked|cream(?:ed|y)|pudding|puffs?|crisps|chips|crackers?|granola|clusters|shortbread|lattes?|milk tea|spread|dips?|naan|gnocchi|benedict|scrambled|omelett?es?|genmaicha|bowls?|\w*bread|pasta|noodles|salad|soups?|serves \d+|side dish|steakhouse|bars?|balls|wraps?|rolls|sandwich(?:es)?|pizza|tacos?|burritos?|curry|stew|fritters?|latkes|hash|wedges|fries|croquettes|risotto|sushi|pilaf|paella|biryani|desserts?)\b/i, GOES_WITH = /\b(?:for|in|into|your|any|goes|great|perfect\w*|lovely|ideal|use[ds]?|add|serve|enjoy|recipes?|over|try|make|makes|with fish)\b/i;
const isDish = (about: string) => about.split(/[.!?;|•]/).some((said) => A_DISH.test(said) && !GOES_WITH.test(said));
/** Meat and fish count only when the shop calls them raw, and tells of nothing that was done with them. "Chicken Breast 1 lb" can be "fully cooked, with a Korean glaze". */
const MEAT = /\b(?:chicken|beef|turkey|pork|lamb|steaks?|salmon|cod)\b/i, RAW = /\b(?:raw|uncooked)\b/i, DONE_TO_MEAT = /\b(?:cooked|heat(?:ed|ing)?|ready|bbq|barbecue|buffalo|cajun|korean|asian|style|rub(?:s|bed)?|braised|stout|ale|beer|meatballs?|burgers?|patt(?:y|ies)|nuggets|tenders|schnitzel|katsu|karaage|kiev|milanese|tempura|stuffing|sides|spic(?:y|ed)|sticky|hot|honey|toss(?:ed)?|mixed|rolled|paste|glazed?|gochujang|jerk|tikka|tandoori|harissa|sesame|miso|with (?:\w+ )?(?:rice|fries|mac|noodles|pasta|potatoes))\b/i;
/** The plain single food that this is, if it is one: "Brown Rice 5 lb", "Extra Virgin Olive Oil 500 ml". "Mango 6 pack" can be bars, and "Mango 500 ml" ice cream. */
function plainName(title: string) {
  const without = (sizes: RegExp) => title.replace(/\bgluten[\s-]free\b/gi, " ").replace(sizes, " ").replace(/[\s,()–-]+/g, " ").trim(), all = without(SIZE), name = POURED.test(all) || COUNTED.test(all) ? all : without(WEIGHED);
  return PLAIN.find(([names]) => names.test(name));
}
/** "Mango" is also a taste of ice cream, so for that they have to look for a plain food themselves. */
function plainFood([title, ...more]: readonly string[], query: string, about: string): readonly OpenFood[] | null {
  const found = plainName(title), its = only(title.match(/\p{L}+/gu)?.join("|") ?? "food");
  return found && (found[2] || plainName(query)) && !WARNS.test(about) && !MADE_WITH.test(about) && !isDish(about) && (!MEAT.test(title) || (RAW.test(`${title} ${about}`) && !DONE_TO_MEAT.test(about.replace(/\buncooked\b/gi, " ")))) && more.every((words) => words === title || allKnown(words, SIZE)) && listsOnly(about, its, SIZE) ? found[1] : null;
}

/** Supplements by their name, and the foods that can be in one without a word of it. */
const SUPPLEMENTS: readonly (readonly [string, readonly OpenFood[]])[] = [
  ["creatine|electrolytes?|beta[\\s-]?alanine|citrulline|carnitine|theanine|glutamine|arginine|tyrosine|lysine|taurine|glycine|hmb|rhodiola|psyllium|melatonin", []],
  // Mixed with water by lecithin, which is of soy.
  ["(?:l-?\\s?)?leucine|bcaas?|eaas?|amino\\sacids?", ["soy"]], ["ashwagandha", ["milk"]],
  ["omega[\\s-]?3s?|epa|dha|(?:fish|krill|cod\\sliver|algae)\\soil", ["fish", "shrimp", "soy"]], ["collagen", ["fish"]], ["gelatine?", ["fish"]], ["glucosamine|chondroitin|chitosan", ["fish", "shrimp"]],
];
/** These are in food and drinks too, so they have to come as a pill or a powder. Natural vitamin A is of fish, D comes in oil, K2 is of soy, and calcium can be of oysters. */
const NEEDS_FORM: readonly (readonly [string, readonly OpenFood[]])[] = [
  ["probiotics?", ["milk", "soy", "wheat"]], ["vitamins?\\s(?:c|b\\d{0,2})|b[\\s-]?(?:\\d{1,2}|complex)|magnesium|zinc|iron|potassium|selenium|copper|chromium|biotin|fol(?:ate|ic\\sacid)", []], ["curcumin|turmeric", ["soy", "milk"]],
  ["(?:vitamins?\\s)?(?:d\\d?|k\\d?)|vitamins?\\se", ["soy", "peanut", "fish"]], ["vitamins?\\sa", ["fish", "soy", "peanut"]], ["calcium", ["shrimp"]], ["iodine|kelp", ["fish", "shrimp"]],
];
const LOOSE = "capsules?|caps|powders?|drops|liquid", FORM = `${LOOSE}|tablets?|softgels?|soft\\sgels?|gel\\s?caps|lozenges?|glycinate|bisglycinate|citrate|malate|threonate|l-threonate|taurate|picolinate|gluconate|oxide|\\d+(?:[.,]\\d+)*\\s?(?:mg|mcg|µg|iu)`;
/** A taste of fruit adds none of these foods. Chocolate, vanilla and cream can, and a name with "protein", "shake" or "formula" is asked too. */
const TASTES = "un-?flavou?red|flavou?r(?:ed)?|citrus|lemon|lime|lemonade|orange|(?:mixed\\s)?berry|(?:blue\\s)?raspberry|blueberry|strawberry|cherry|watermelon|grape|tropical|fruit\\spunch|peach|mango|apple|pineapple|salt|sugar[\\s-]free|zero\\ssugar|no\\ssugar|unsweetened";
const SUPPLEMENT_WORDS = `${EVERYDAY}|monohydrate|hcl|nitrate|acetyl|sublingual|methylcobalamin|methylfolate|microni[sz]ed|creapure|high|strength|potency|absorption|extra|ultra|triple|double|daily|plus|and|with|for|per|men|women|adults|vegan|vegetarian|vegetable|veggie|complex|chelated?|buffered|packets?|sticks?|husks?|root|extract|rosea|[ld]|fib(?:er|re)|sleep|immune|bone|joint|heart|support|hydration|rose\\ships|black\\spepper|gluten[\\s-]free|dairy[\\s-]free|soy[\\s-]free|lab\\stested|third[\\s-]party\\stested|organic|natural|pure|bulk|non-gmo|bags?|jars?|bottles?|packs?|pouch|tub|\\d+\\s?servings|optimum\\snutrition|now(?:\\sfoods)?|thorne|myprotein|nutricost|bulksupplements|lmnt|nuun|nordic\\snaturals|solgar|nature\\smade|doctor['’]?s\\sbest|life\\sextension|jarrow`;
/** What else is in a capsule. */
const FILLERS = "ingredients?|other|(?:microcrystalline\\s|vegetable\\s)?cellulose|hypromellose|hpmc|capsules?|shell|(?:vegetable\\s)?magnesium\\sstearate|stearic\\sacid|silica|silicon\\sdioxide|rice\\s(?:flour|bran|concentrate)|water|purified|sunflower\\s(?:lecithin|oil)|citric\\sacid|ascorbic\\sacid|stevia|sucralose|monk\\sfruit|(?:sea\\s)?salt|(?:sodium|potassium|calcium|magnesium)\\s(?:chloride|citrate|bicarbonate)|ferrous\\sbisglycinate|l-?[a-z]+ine|none|as|from|contains?|per\\sserving|mg|g";
const NAMED = [...SUPPLEMENTS.map(([name, open]) => ({ name: has(name), open, form: false })), ...NEEDS_FORM.map(([name, open]) => ({ name: has(name), open, form: true }))], OF_PILLS = only([...SUPPLEMENTS, ...NEEDS_FORM].map(([name]) => name).join("|"));
const OF_FORM = only(`${FORM}|${TASTES}|${SUPPLEMENT_WORDS}|${MASS}|${VOLUME}|${COUNT}`), A_FORM = has(FORM), A_LOOSE = has(LOOSE), OF_COLLAGEN = only("hydroly[sz]ed|peptides?|marine|bovine|grass[\\s-]fed|type|types|i{1,3}|multi"), A_DRINK = only("drink\\smix"), OF_FILLERS = only(FILLERS);
/** Pressed pills are often filled with milk sugar, and a dose without a form can be such a pill. */
const PRESSED = has("tablets?|lozenges?|\\d+(?:[.,]\\d+)*\\s?(?:mg|mcg|µg|iu)");
/** Oil in a soft capsule can be of soy or peanut, and its shell of fish. */
const SOFT = has("soft-?\\s?gels?|gel\\s?caps|liquid"), OIL = has("omega[\\s-]?3s?|epa|dha|\\w+\\soil");
/** More than the supplement: "5 g creatine and 20 g protein", "malted hot cocoa for better sleep". */
const OF_A_SHAKE = /\d\s?g(?:rams?)?\s(?:of\s)?(?:[\w-]+\s){0,2}protein\b|\b(?:cocoa|chocolat\w*|choc|vanilla|caramel|cream(?:er|y)|cookies?|brownies?|lattes?|mocha|milkshakes?|malt\w*|dessert|cheesecake|butterscotch|toffee|custard|whey|casein|crunchy|bites?|chew(?:s|y|able)|gumm(?:y|ies)|bars?|gainer|pops|snacks?|treats?|cand(?:y|ies)|sweets|jelly)\b/i;
function supplement(said: readonly string[], about: string): readonly OpenFood[] | null {
  const words = said.join(" | "), first = said[0].split(/[+&]|\b(?:with|plus|and)\b/i)[0], found = NAMED.filter(({ name }) => name.test(words)), extra = [...(/\bcollagen\b/i.test(words) ? [OF_COLLAGEN] : []), ...(/\belectrolytes?\b/i.test(words) ? [A_DRINK] : [])];
  // "Powder with Iron" does not say what the powder is, and oil becomes a powder with milk or starch.
  if (!found.some(({ name }) => name.test(first)) || (found.every(({ form }) => form) && !A_FORM.test(words)) || (OIL.test(words) && /\bpowders?\b/i.test(words)) || !allKnown(words, OF_PILLS, ...extra, OF_FORM)) return null;
  const listed = [...about.matchAll(LISTED)].map(([, list]) => list).join(" ");
  if (/\b(?:lemon|lime|orange|cherry|berry|fruit|honey)\sdrops\b/i.test(words) || WARNS.test(about) || /\bready[\s-]to[\s-](?:drink|eat)\b/i.test(about) || OF_A_SHAKE.test(about) || !listsOnly(about, OF_FILLERS, OF_PILLS, ...extra, OF_FORM)) return null;
  return [...[...found, ...NAMED.filter(({ name }) => name.test(listed))].flatMap(({ open }) => open), ...(SOFT.test(words) ? ["soy", "peanut", "fish"] as const : []), ...(/\binstant/i.test(about) ? ["soy"] as const : []), ...(PRESSED.test(words) && !A_LOOSE.test(words) && !SOFT.test(words) ? ["milk"] as const : []), ...(/\bcollagen\b/i.test(words) && /\b(?:multi|types?|complex|joint)\b/i.test(words) ? ["egg"] as const : [])];
}

/** "This is not for people with celiac disease", also when the name says "gluten free": a trace is enough for them. "Does not contain wheat, so it is safe for celiacs" warns nobody. */
const NOBODY = /\b(?:do(?:es)?(?:\snot|n['’]t)\s(?:contain|use|have)|not\sonly)\b/gi;
const NOT = /\b(?:not|never|cannot|avoid|unsuitable|unsafe|risk|caution|beware|warning|discretion|consult|ask|contact|speak)\b|n['’]t\b/i, COELIAC = /\bco?eliacs?\b/i, ALLERGIC = /\ballerg(?:y|ies|ics?|ens?)\b/i, FREE_PLACE = /[\s-]free\s(?:\w+\s)?(?:environment|facilit(?:y|ies)|kitchens?|bakery|factory|zone)\b/i;
const NEAR = /\bcross[\s-]?conta(?:m\w*|cts?)\b|\b(?:shared|same)\s(?:\w+\s)?(?:kitchens?|facilit(?:y|ies)|equipment|lines?|bakery|factory|fryers?|oil|machines?)\b|\b(?:alongside|next\sto|also\s(?:mak|bak|handl|process|produc)\w*)\s(?:[\w-]+\s){0,3}(?:regular|normal|standard|traditional|conventional|classic|other|non)\b|\bnon[\s-](?:vegan|gluten[\s-]free|gf)\b|\bmay\s(?:also\s)?contain\s(?:\w+\s)?allergens\b|\b(?:all|major|common|other|these|main|top\s\w+)\s(?:\w+\s)?allergens\b|\b(?:choose|select|pick|tick)\s(?:the\s|our\s)?(?:vegan|gf|\w+[\s-]free)\b/i, KEPT_AWAY = /\b(?:avoid|prevent|eliminat|no|none\sof|without|against|free\sfrom|free\sof|do(?:es)?(?:\snot|n['’]t)\s(?:contain|use|have))\w*\s(?:\w+\s){0,4}(?:cross|shared|same|allergens)\b/i, STILL = /\b(?:not|cannot|unable|guarantee|although|though|however|but|possib\w*|may|might|can|try|trying|best|still)\b|n['’]t\b/i;
/** "Our kitchen handles flour, eggs and dairy", but not "we use a rice flour blend". And "Celiac safe? No." */
const FLOUR = /\b(?:handles?|process(?:es)?|uses?)\s(?:(?!(?:rice|almond|oat|corn|coconut|potato|tapioca|chickpea|cassava|buckwheat|sorghum|quinoa|teff|millet|free)\b)[\w-]+,?\s){0,4}flour\b/i, ASKED = /\bco?eliac[^.!?]{0,30}\?\s*no\b/i;
/** Whom the shop itself warns. That stands above what the name promises. */
function warnedOf(about: readonly string[]): readonly OpenFood[] {
  const all = about.map(textOf).join(". "), out = new Set<OpenFood>(ASKED.test(all) ? ["wheat"] : []);
  for (const said of all.split(/[.!?;|•]\s+/)) {
    const words = said.replace(NOBODY, " "), warns = NOT.test(words);
    if ((warns && (ALLERGIC.test(words) || FREE_PLACE.test(words))) || (NEAR.test(words) && (!KEPT_AWAY.test(said) || STILL.test(words)))) return ALL;
    if ((warns && COELIAC.test(words)) || FLOUR.test(words)) out.add("wheat");
  }
  return [...out];
}

/** `open`: the foods that can be in this product without a word of it. `warned`: those that the shop warns of, whatever the name says. `said`: its title, then its flavour and options. `about`: what the shop writes of it. `promises`: what its name says that is not in it. */
export function openIn({ said, query, about, promises }: { said: readonly string[]; query: string; about: readonly string[]; promises: string }): { open: OpenFood[]; warned: readonly OpenFood[] } {
  const names = said.slice(0, 12).map((words) => words.slice(0, 300).trim()), text = about.map(textOf).join(" ");
  if (!names.length || notEaten(names, query, text)) return { open: [], warned: [] };
  const open = plainFood(names, query, text) ?? supplement(names, text) ?? ALL;
  return { open: LEFT_OPEN.filter(({ food, says }) => open.includes(food) && !says.test(promises)).map(({ food }) => food), warned: warnedOf(about) };
}
