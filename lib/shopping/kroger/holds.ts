/**
 * What can be in a food without standing in its name. Kroger sends no ingredients, so for a person who avoids a food the app clears only
 * what is on this list: a food, the shelf it lies on, and every other word its label may have. Any other label is for the person to read. Pure.
 */
import { FOOD_DB } from "@/lib/food-db";
import { wordsAvoided, avoidedOn, isBare, isFoodWord, isHow, isWideName, labelWords, mayBeThatSort, stem, wordsOf, type Avoided, type Label } from "@/lib/shopping/kroger/words";

const set = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/).map(stem));
const NUMBER = /^[\d./]+%?$/;
/** How it is packed, how big or how good it is. "Original", "crunchy" and "style" are not here: they are said of what was made. */
const PACKED = set(`fresh natural organic large medium small jumbo extra grade a aa usda bag box tub tray pack pk package value family big size sized bulk each ct count dozen lb pound oz ounce fl g kg ml gal gallon
  half qt quart pt pint clamshell bunch bundle container carton bottle case single loose farm raised farmed cage free range pasture grass fed caught certified ripe washed trimmed cleaned sustainably sourced responsibly usa kroger simple truth private selection heritage non gmo antibiotic hormone no the of all pure`);

type Said = (word: string) => boolean;
type Row = { /** One thing by itself. Else it is made of a few things, and the label does not say which. */ one: boolean; shelf: RegExp; foods: ReadonlySet<string>; more: ReadonlySet<string>; /** Its other names, and what goes in without a word. */ names: string; only?: (says: Said, words: readonly string[]) => boolean };
const row = (one: boolean, shelf: RegExp, foods: string, more: string, names = "", only?: Row["only"]): Row => ({ one, shelf, foods: set(foods), more: set(more), names, ...(only ? { only } : {}) });
const one = (...is: [RegExp, string, string, string?, Row["only"]?]) => row(true, ...is), simple = (...is: [RegExp, string, string, string?, Row["only"]?]) => row(false, ...is);

const PRODUCE = /produce/i, FROZEN = /frozen/i, MEAT = /meat|seafood/i, DAIRY = /dairy/i, DRY = /pasta|grain|rice|international/i, BAKING = /baking|spice|international/i, JARS = /condiment/i, CANS = /cann/i, SNACKS = /snack|baking/i, DRINKS = /beverage/i, BREAKFAST = /breakfast|pasta|grain/i, OILS = /baking|condiment|international|pasta/i;
const MILK = "milk, dairy, lactose, whey, casein, fodmap", WHEAT = "wheat, gluten, white flour, grain, barley, malt, rye, fodmap", SWEET = "refined white sugar, sweetener, sucrose, carb", SPICE = "spice, seasoning, herb";
const GARDEN = `apple apricot artichoke arugula asparagus avocado banana beet blackberry blueberry broccoli cabbage cantaloupe carrot cauliflower celery chard cherry clementine collard corn cranberry cucumber eggplant endive fennel fig grape grapefruit honeydew jicama kale kiwi
  kohlrabi leek lemon lettuce lime mandarin mango melon mushroom nectarine okra orange papaya parsnip pea peach pear pepper pineapple plantain plum pomegranate pumpkin radicchio radish raspberry rhubarb romaine rutabaga spinach squash strawberry tangerine tomato turnip
  watercress watermelon zucchini jalapeno serrano poblano habanero bean sprout choy`;
const SORTS = `white yellow red green black gold golden purple pink orange tricolor tri bi color mini baby sweet bell snap snow sugar gala fuji honeycrisp granny smith lady delicious hass roma beefsteak vine on hothouse greenhouse english persian bartlett anjou bosc navel valencia cara cavendish
  butternut acorn spaghetti seedless iceberg curly shiitake bella cremini portobello brussel bok wide riced shredded sliced diced chopped cut peeled pitted whole floret crown stalk stem heart head slice chunk cube leaf greens root`;
const HERBS = "basil cilantro dill mint oregano parsley rosemary sage thyme";
const CUTS = "breast thigh leg wing drumstick tenderloin loin rib shank chop roast shoulder butt round lean ground split boneless skinless bonein skin on center cut baby back whole young raw", BEEF = "steak chuck ribeye sirloin brisket flank skirt angus filet mignon stew meat strip short new york tri tip top bottom eye flat iron roll black choice prime";
const FISH = "cod salmon tilapia trout tuna ahi halibut haddock catfish flounder pollock snapper swai shrimp scallop clam mussel oyster squid", CAUGHT = "fish atlantic pacific alaskan alaska sockeye coho keta norwegian wild fillet steak portion skin on skinless boneless raw peeled deveined tail off shell bay sea whole";
const NUTS = "almond cashew hazelnut macadamia peanut pecan pistachio walnut", PLANTS = "almond oat soy coconut cashew rice", PASTA = "pasta spaghetti macaroni penne rigatoni rotini farfalle fusilli linguine fettuccine ziti orzo";
const BEEFY = set("beef steak chuck ribeye sirloin brisket");
const CHEESES = "brie provolone gouda feta mozzarella parmesan cheddar colby havarti gruyere manchego asiago romano monterey pepperjack muenster gorgonzola mascarpone paneer swiss ricotta cottage";
const FRUITS = "orange apple grape lemon lime pineapple tomato grapefruit cranberry pomegranate";
const isPlant = set(PLANTS), isFruit = set(FRUITS), isNut = set(NUTS);
/** One kind of it: "Cherry Tomatoes" and "Bean Sprouts" are, and "Peas & Carrots" are two. */
const oneKind: Row["only"] = (_, words) => { const kinds = [...new Set(words.filter((w) => KINDS.has(w)))]; return kinds.length <= 1 || (kinds.length === 2 && /^(?:cherry|grape|plum) tomato$|^(?:bean|broccoli) sprout$|^(?:romaine|iceberg) lettuce$/.test(kinds.join(" "))); };
const KINDS = new Set([...set(GARDEN)].filter((w) => w !== "orange"));
const isHot = "hot chile, chili, spicy, red bell pepper";

const ROWS: readonly Row[] = [
  one(PRODUCE, GARDEN, SORTS, "", oneKind), one(PRODUCE, `${HERBS} garlic ginger onion shallot potato yam`, "white yellow red green sweet vidalia russet yukon gold idaho baby curly italian flat leaf peeled root whole clove little purple", "", (_, w) => !w.includes("leaf") || !w.includes("potato")),
  one(FROZEN, GARDEN, `${SORTS} frozen steamable petite kernel spear`, "", oneKind), one(/frozen|produce/i, "edamame soybean", "frozen shelled", "soy bean, legume, fodmap"),
  one(MEAT, "beef bison lamb pork veal goat chicken duck steak chuck brisket", `${CUTS} ${BEEF}`, "", (says, w) => !(says("boneless") && says("wing")) && (!says("strip") || w[w.indexOf("strip") + 1] === "steak") && (!says("roll") || says("ground")) && (!says("stew") || says("meat")) && (!says("choice") || w.some((x) => BEEFY.has(x)))),
  one(MEAT, "turkey", "ground lean", "rosemary"), one(MEAT, FISH, CAUGHT, "sulfite, sodium, salt"), one(/meat|seafood|frozen/i, FISH, `${CAUGHT} frozen`, "sulfite, sodium, salt", (says) => says("raw")),
  one(DAIRY, "egg", "white brown", "", (_, w) => w.indexOf("white") <= w.indexOf("egg")),
  one(DAIRY, "milk", "whole reducedfat lowfat nonfat vitamin d", `${MILK}, vitamin`), one(DAIRY, "milk", "whole reducedfat lowfat nonfat vitamin d lactosefree", "milk, dairy, whey, casein, vitamin", (says) => says("lactosefree")), one(DAIRY, "butter", "salted unsalted sweet cream stick irish", `${MILK}, cream, salt, sodium, natural flavor`),
  one(DRY, "rice", "brown jasmine basmati long grain", "grain, carb, starch", (says) => says("brown")), one(DRY, "rice", "white jasmine basmati arborio long grain", "white rice, grain, carb, starch"), one(DRY, PASTA, "noodle rigate elbow angel hair thin whole wheat grain semolina enriched", `${WHEAT}, semolina, pasta, noodle, egg white, carb`),
  one(BAKING, "flour", "purpose bread cake whole wheat white unbleached bleached enriched", `${WHEAT}, refined bleached enriched white flour, carb`), one(/baking|natural/i, "flour", "almond coconut blanched", "nut", (says) => says("almond") !== says("coconut")),
  one(DRY, "bean chickpea lentil pea", "dry dried black pinto kidney navy lima red white green brown split eyed", "legume, fodmap, carb"), one(BREAKFAST, "oat", "rolled quick steel cut whole grain", `${WHEAT}, carb`),
  one(/pasta|grain|rice|baking|breakfast|international/i, "couscous bulgur barley", "whole wheat pearled pearl", WHEAT), one(/pasta|grain|rice|baking|breakfast|international/i, "quinoa cornmeal polenta grit", "white red tricolor black yellow quick", "corn, grain, carb"),
  one(BAKING, "sugar", "granulated white cane", `${SWEET}, cane sugar, white sugar, table sugar`), one(/baking|condiment|breakfast/i, "honey", "clover wildflower raw", `${SWEET}, fodmap`), one(/baking|condiment|breakfast/i, "syrup", "maple", SWEET, (says) => says("maple")),
  one(BAKING, "salt", "sea kosher coarse fine himalayan pink", "sodium, table salt, iodized salt"), one(BAKING, "soda", "baking", "sodium", (says) => says("baking")), one(BAKING, "yeast", "active dry"), one(BAKING, "cornstarch", "", "corn, starch"),
  one(OILS, "oil", "olive avocado coconut virgin refined unrefined", "", (_, w) => w.filter((x) => /^(?:olive|avocado|coconut)$/.test(x)).length === 1), one(OILS, "oil", "sesame peanut canola sunflower safflower corn grapeseed refined unrefined", "vegetable oil", (_, w) => w.filter((x) => /^(?:sesame|peanut|canola|sunflower|safflower|corn|grapeseed)$/.test(x)).length === 1),
  one(/condiment|baking|international/i, "vinegar", "apple cider white distilled balsamic red wine rice", "wine, grape, apple, grain, corn, alcohol, sulfite"), one(BAKING, "extract", "vanilla", "alcohol, sugar, corn", (says) => says("vanilla")), one(BAKING, "powder", "unsweetened cocoa", "caffeine, chocolate", (says) => says("cocoa")),
  one(BAKING, `cinnamon cumin turmeric nutmeg peppercorn ${HERBS}`, "ground whole leaf black white dried stick", SPICE, (_, w) => w.filter((x) => SPICES.has(x)).length === 1), one(BAKING, "pepper", "ground black white cracked", SPICE, (says) => says("black") || says("white")),
  one(BAKING, "paprika cayenne redpepperflakes", "ground smoked pepper", `${SPICE}, ${isHot}`), one(BAKING, "garlic onion ginger", "powder ground granulated", `${SPICE}, allium, fodmap`, (says) => says("powder") || says("ground") || says("granulated")),
  one(DRINKS, "coffee", "ground whole bean classic medium dark light roast arabica pod", "caffeine", (says) => says("ground") || says("bean") || says("pod")), one(DRINKS, "tea", "green black white", "caffeine", (_, w) => w.includes("bag") && !w.includes("sweet")), one(DRINKS, "water", "purified drinking spring distilled mineral"),
  one(SNACKS, "raisin prune", "seedless pitted dried", "grape, plum, dried fruit, sulfite, fodmap"), one(SNACKS, NUTS, "raw whole", "nut, fodmap", (_, w) => w.includes("raw") || w.includes("natural")), one(/baking|natural|breakfast|international/i, "chia flax hemp sesame", "seed whole white black ground", "seed"),
  one(/produce|natural|dairy/i, "tofu", "firm soft silken", "soy bean, fodmap"),

  simple(/bakery|bread|frozen/i, "bread bagel bun tortilla pita naan muffin", "white wheat whole grain rye sourdough sandwich italian french artisan plain english sliced slice soft taco burrito flour corn hamburger hot dog original classic traditional glutenfree", "", (says) => !says("muffin") || says("english")),
  simple(/dairy|pasta/i, `cheese ${CHEESES}`, `cheese ${CHEESES} jack shredded sliced slice block crumbled crumble grated finely sharp mild string log ball whole milk reducedfat lowfat nonfat american white yellow blue cream goat curd original stick thick thin`, "", (says) => !says("stick") || says("string")),
  simple(DAIRY, "yogurt kefir buttermilk halfhalf cream", "plain greek nonfat lowfat reducedfat light whole milk sour heavy whipping cultured original", "", (says) => says("yogurt") || says("kefir") ? says("plain") : !says("cream") || says("sour") || says("heavy") || says("whipping")),
  simple(/dairy|international|baking|beverage/i, "milk", `${PLANTS} original unsweetened light`, "", (_, w) => isPlant.has(w[w.indexOf("milk") - 1])),
  simple(CANS, "bean chickpea corn pea carrot tomato beet mushroom artichoke spinach asparagus pineapple peach pear", "black pinto kidney navy lima red dark light white green yellow brown golden cling sweet kernel whole cut diced crushed peeled sliced slice chunk piece stem heart petite unsalted lowsodium canned in water juice syrup heavy", "apple, grape, pear"),
  simple(CANS, "tuna salmon chicken", "chunk solid light white pink red albacore breast wild skinless boneless canned in water"), simple(CANS, "pumpkin", "canned", "squash"), simple(/cann|condiment/i, "olive", "black green sliced pitted whole"),
  simple(MEAT, "ham bacon", "spiral sliced slice smoked hickory hardwood applewood uncured center cut thick thin boneless bonein whole turkey pork original classic"),
  simple(/meat|seafood|frozen/i, `beef pork chicken turkey ${FISH}`, `${CUTS} ${CAUGHT} ${BEEF} thin sliced frozen`, "", (says) => !says("wing") && !says("strip") && !says("stew")),
  simple(DRY, `noodle ${PASTA}`, "noodle egg wide lasagna rice chickpea lentil glutenfree rigate elbow"), simple(/condiment|natural/i, "butter", `${NUTS} creamy crunchy smooth original unsalted`, "", (_, w) => isNut.has(w[w.indexOf("butter") - 1])),
  simple(SNACKS, NUTS, "raw whole roasted dry salted unsalted lightly sea salt halves piece sliced slivered chopped"), simple(SNACKS, "cranberry apricot mango cherry fig date", "dried pitted sweetened unsweetened"),
  simple(BAKING, "sugar", "light dark brown powdered", "molasses, corn, starch"), simple(BAKING, "powder", "baking", "", (says) => says("baking")), simple(BAKING, "salt", "iodized table"), simple(BAKING, "oil", "vegetable", "soy", (says) => says("vegetable")),
  simple(JARS, "ketchup mustard mayonnaise", "tomato yellow dijon original classic real light"), simple(/cann|pasta/i, "paste", "tomato", "", (says) => says("tomato")), simple(SNACKS, "chip", "potato tortilla corn original classic lightly salted", "", (says) => says("potato") || says("tortilla")),
  simple(DRINKS, "cola", "coca soda can original classic diet zero sugar sugarfree", "caffeine"), simple(/beverage|dairy/i, "juice", FRUITS, "apple, grape, pear", (_, w) => w.some((x) => isFruit.has(x))), simple(/snack|cann/i, "applesauce", "original classic unsweetened"), simple(/produce|natural/i, "tempeh", "original"),
];
const SPICES = set(`cinnamon cumin turmeric nutmeg peppercorn ${HERBS}`);
/** Fruit and vegetables under a wider name. */
const WIDER: readonly (readonly [string, string])[] = [
  ["cantaloupe honeydew watermelon", "melon"], ["romaine iceberg", "lettuce"], ["mandarin clementine tangerine", "orange"], ["shallot leek", "onion"], ["choy", "cabbage"], ["yam", "sweet potato"], ["potato", "yam, starch, carb"], ["onion shallot leek garlic", "allium"], ["bean pea sprout", "legume"], ["corn", "grain, starch, carb"], ["goat", "redmeat"], ["ginger", "rootvegetable"],
  ["onion shallot leek garlic apple apricot artichoke asparagus blackberry cauliflower cherry mango mushroom nectarine peach pear plum watermelon bean pea", "fodmap"],
];
const OTHER_NAMES: ReadonlyMap<string, string> = WIDER.reduce((all, [foods, name]) => { for (const food of set(foods)) all.set(food, [all.get(food), name].filter(Boolean).join(", ")); return all; }, new Map<string, string>());

const FRUIT = set("apple apricot avocado banana blackberry blueberry cantaloupe cherry clementine cranberry fig grape grapefruit honeydew kiwi lemon lime mandarin mango melon nectarine orange papaya peach pear pineapple plantain plum pomegranate raspberry strawberry tangerine watermelon");
const VEGETABLES = new Set([...set(GARDEN), ...set("garlic onion shallot potato yam edamame")].filter((w) => w !== "bean" && !FRUIT.has(w)));
/** "Fruit" and "vegetables" on the Avoid list are every one of them. A cherry tomato is a tomato, and dry beans are neither. */
const kindOf = (words: readonly string[]): string[] => (words.some((w) => VEGETABLES.has(w)) || (words.includes("green") && words.includes("bean")) ? ["vegetable"] : words.some((w) => FRUIT.has(w)) ? ["fruit"] : []);

/** The row of the list that this label is on, with its other names. Null when it is on none: a dish, a mix, a sauce, or a word that is not expected there. */
export function rowOf(label: Label): { one: boolean; names: string } | null {
  // A second shelf counts too: fish that lies with the fish and in the freezer can have a crust.
  const lies = (shelf: RegExp) => label.categories.some((c) => shelf.test(c)) && label.categories.every((c) => shelf.test(c) || /natural|organic/i.test(c));
  const words = /[()]/.test(label.name) ? [] : labelWords(label), hit = ROWS.find((r) => lies(r.shelf) && words.some((w) => r.foods.has(w)) && words.every((w) => r.foods.has(w) || r.more.has(w) || PACKED.has(w) || NUMBER.test(w)) && (!r.only || r.only((w) => words.includes(w), words)));
  return hit ? { one: hit.one, names: [hit.names, ...(hit.one && !hit.names ? words.map((w) => OTHER_NAMES.get(w)) : [])].filter(Boolean).join(", ") } : null;
}

/** Nobody puts these in bread, cheese or a can of beans without naming them. Milk, garlic, corn and all others can hide. */
const SEEN = set(`mushroom portobello cremini shiitake broccoli cauliflower asparagus brussel artichoke eggplant zucchini squash cucumber lettuce arugula kale spinach cabbage okra radish avocado banana mango papaya cantaloupe honeydew watermelon melon kiwi grapefruit
  peach nectarine blackberry raspberry blueberry strawberry pomegranate fig liver lamb duck veal bison salmon tuna trout tilapia cod halibut shrimp crab lobster clam mussel scallop squid octopus olive tofu cilantro`), SHELF_NAMES = set("fish crustacean mollusk vegetable fruit sprout");
/** Bare words that are something to avoid all the same. */
const CONTENT = set("gluten sodium fat sugar salt grain dairy nut seed cereal legume vitamin meat poultry shellfish seafood");
const isAlwaysNamed = (name: string): boolean => { const words = wordsOf(name); return words.some((w) => SEEN.has(w)) && words.every((w) => SEEN.has(w) || SHELF_NAMES.has(w) || isHow(w) || (!isFoodWord(w) && !CONTENT.has(w) && isBare(w))); };
const DAIRY_NAMES = set("milk cow dairy lactose cream butter cheese yogurt whey casein product");
/** Almond milk is made without milk, and "gluten free" is a claim that the law checks. */
function isWithout(label: Label, name: string): boolean {
  const words = labelWords(label), avoided = wordsOf(name);
  return (words.includes("glutenfree") && avoided.join() === "gluten") || (isPlant.has(words[words.lastIndexOf("milk") - 1]) && avoided.every((w) => DAIRY_NAMES.has(w)));
}
/** What a factory adds, and never to one thing by itself. */
const ADDED = set("msg glutamate additive preservative artificial dye coloring nitrate nitrite fructose hydrogenated palm trans processed fast junk gelatin carrageenan emulsifier maltodextrin dextrose aspartame sucralose xylitol");
let vocabulary: ReadonlySet<string> | null = null;
const isKnown = (word: string) => isFoodWord(word) || isHow(word) || isWideName(word) || isBare(word) || ADDED.has(word) || (vocabulary ??= new Set([...FOOD_DB.map((f) => f.name), ...ROWS.map((r) => r.names), ...OTHER_NAMES.values()].flatMap(wordsOf))).has(word);
/** The food can hold one that the person avoids, and its label does not tell. `names`: the Avoid list as it was said. */
export function mayHold(label: Label, avoided: readonly Avoided[], names: readonly string[]): boolean {
  const is = rowOf(label);
  if (!is || !names.length || (is.names && avoidedOn(is.names, avoided) !== null)) return true;
  const words = labelWords(label), kinds = kindOf(words);
  if (avoidedOn(kinds.join(), avoided) !== null || names.some((name) => mayBeThatSort([...words, ...kinds], name))) return true;
  if (!is.one) return !names.every((name) => isAlwaysNamed(name) || isWithout(label, name));
  // "Lectins": a name of which the app knows no word can be anything.
  return !names.every((name) => { const words = wordsAvoided(name.split(",")[0]); return is.names ? (words.length > 0 && words.every(isKnown)) || words.some((w) => ADDED.has(w)) : words.some(isKnown); });
}
