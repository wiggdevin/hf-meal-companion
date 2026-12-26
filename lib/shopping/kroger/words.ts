/** The words of a food's name and of a product's label, in one form that can be compared. Pure. */

const ONE_WORD: ReadonlyMap<string, string> = new Map([["leaves", "leaf"], ["loaves", "loaf"], ["halves", "half"], ["kiwis", "kiwi"], ["zucchinis", "zucchini"]]);
/** One word without its plural ending. It must only give the same answer for one and for many: "cookies" and "cookie" are both "cooky". */
export function stem(word: string): string {
  const odd = ONE_WORD.get(word);
  if (odd) return odd;
  const one = word.length < 4 || /(?:ss|us|is)$/.test(word) ? word : /(?:ch|sh|x|ss|zz|o)es$/.test(word) ? word.slice(0, -2) : word.replace(/s$/, "");
  return one.length > 3 && one.endsWith("ie") ? `${one.slice(0, -2)}y` : one;
}
const set = (words: string) => new Set(words.split(/\s+/).filter(Boolean).map(stem));
const table = (rows: Readonly<Record<string, string>>): ReadonlyMap<string, ReadonlySet<string>> => new Map(Object.entries(rows).map(([k, v]) => [stem(k), set(v)]));

/** What a list or a label says the food is free of, always in the same words. "Non-dairy" is not one: such a creamer often holds casein, which is milk. */
const CLAIMS: readonly (readonly [RegExp, string])[] = [
  [/\bgf\b/g, "gluten free"], [/\bnon ?fat\b/g, "nonfat"], [/\bnot from concentrate\b/g, " "],
  [/\b(?:no|without|zero) (?:added |extra )?(?:salt|sodium)(?: added)?\b|\b(?:salt|sodium) free\b/g, "unsalted"], [/\b(?:no|without|zero) (?:added |extra )?sugars?(?: added)?\b|\bunsweet\b/g, "unsweetened"],
  [/\b(?:(?:very|extra) )?(?:low|lower|less|reduced) (?:in )?(?:sodium|salt)\b|\bli(?:ght|te) sodium\b/g, "lowsodium"],
  [/\b(?:without|no) (gluten|dairy|lactose)\b/g, "$1 free"], [/\b(?:without|no) (wheat|soy|egg|nut|grain)s?\b(?! (?:butter|milk|flour|white|yolk|roll|bread|sauce))/g, "$1 free"],
];
/** A free range hen lays "large eggs, free range": they are not free of egg. */
const FREE = "free\\b(?! range)";
/** Two names of one food, or two ways to write it. Read in this order. */
const SAME: readonly (readonly [RegExp, string])[] = [
  ...CLAIMS, [new RegExp(`\\b(gluten|dairy|lactose|wheat|soy|egg|nut|grain|sugar) ${FREE}`, "g"), "$1free"], [/\bbone in\b/g, "bonein"], [/\blemon grass\b/g, "lemongrass"],
  [/\bgarbanzos?(?: beans?)?\b/g, "chickpeas"], [/\b(?:scallions?|(?:spring|salad) onions?)\b/g, "green onions"], [/\bprawns?\b/g, "shrimp"],
  [/\baubergines?\b/g, "eggplant"], [/\bcourgettes?\b/g, "zucchini"], [/\b(?:capsicums?|sweet peppers?)\b/g, "bell pepper"], [/\bbeetroots?\b/g, "beet"], [/\b(?:maize|sweetcorn)\b/g, "corn"], [/\bswedes?\b/g, "rutabaga"],
  [/\bground ?nuts?\b/g, "peanut"], [/\bshell fish\b/g, "shellfish"], [/\blite\b/g, "light"], [/\byoghurts?\b/g, "yogurt"], [/\b(almond|oat|soy|coconut|cashew|rice)milk\b/g, "$1 milk"], [/\beggnog\b/g, "egg nog"],
  [/\b(jalapeno|serrano|habanero|poblano) peppers?\b/g, "$1"], [/\bzucchini squash\b/g, "zucchini"], [/\bkiwi ?fruits?\b/g, "kiwi"], [/\bcorn on the cob\b/g, "corn"],
  [/\bmayo\b/g, "mayonnaise"], [/\bdonuts?\b/g, "doughnut"], [/\bcrushed red peppers?(?: flakes?)?\b|\bred pepper flakes?\b/g, "redpepperflakes"], [/\b(?:bbq|barbeque|bar b q)\b/g, "barbecue"], [/\bcorn starch\b/g, "cornstarch"], [/\bchil(?:i|li|e)e?s\b|\bchil(?:i|li|e)(?= peppers?\b)|(?<=\bgreen )chil(?:i|li|e)\b/g, "chile"], [/\bchilli\b/g, "chili"], [/\bchile peppers?\b/g, "chile"], [/\bswiss chard\b/g, "chard"],
  [/\bsoya\b/g, "soy"], [/\bsoy beans?\b/g, "soybean"], [/\bportabell[ao]s?\b/g, "portobello"], [/\bpepper ?jack\b/g, "pepperjack"], [/\b(?:great northern|cannellini)(?: beans?)?\b/g, "white beans"],
  [/\bold fashioned(?= (?:rolled |whole grain )*oat)/g, "rolled"], [/\boatmeal\b/g, "oats"], [/\bhalf (?:and |n )?half\b/g, "halfhalf"], [/\bmac(?:aroni)? (?:and |n )?cheese\b/g, "macaroni cheese"],
  [/\bpart skim\b/g, "reducedfat"], [/\b(?:non ?fat|fat free|skim)\b/g, "nonfat"], [/\breduced fat\b/g, "reducedfat"], [/\blow ?fat\b/g, "lowfat"],
];
const BRACKETS = /\([^)]*\)?/g;
const letters = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f®™©'’]/g, "").toLowerCase().replace(/&/g, " and ");
/** The name in plain letters: no accents, no signs, no notes in brackets. */
const plain = (text: string) => letters(text.replace(BRACKETS, " "));
export function wordsOf(text: string): string[] {
  return readWords(plain(text));
}
const spaced = (text: string) => text.replace(/(?<!\d)\/|\/(?!\d)/g, " ").replace(/[^a-z0-9%./]+/g, " ").trim();
const rewrite = (text: string, rules: typeof SAME) => rules.reduce((line, [from, to]) => line.replace(from, to), spaced(text));
const cutUp = (line: string) => line.split(" ").map((w) => w.replace(/^[./]+|[./]+$/g, "")).filter((w) => w && w !== "and").map(stem);
const readWords = (text: string): string[] => cutUp(rewrite(text, SAME));
/** Of these it is said in one word ("glutenfree"), or it is no food. */
const NOT_LEFT_OUT = "(?:gluten|dairy|lactose|wheat|soy|egg|nut|grain|sugar|fat|cage|hormone|antibiotic|cruelty|guilt)";
/** "Peanut Free Trail Mix", "No Bean Chili": what the label says is not in it, cut out of the text. */
const leaveOut = (text: string): string => rewrite(text, CLAIMS).replace(/\bfree (?:of|from) .+$/, " ")
  .replace(new RegExp(`\\b(?!${NOT_LEFT_OUT}\\b)[a-z]+ ${FREE}`, "g"), " ").replace(/\b(?:no|non|not|without|minus) [a-z]+\b/g, " ").replace(/\s+/g, " ").trim();

/** How a pack looks, how big or how good it is. It never makes another food, on the list or on the shelf. */
const PACK = set(`fresh natural organic large medium small jumbo extra grade a aa usda choice prime select premium quality signature bag box tub jar tray pack pk package value family big deal size
  sized bulk each ct count dozen lb pound oz ounce fl g kg ml gal gallon half qt quart pt pint clamshell bunch bundle container carton bottle case single loose farm raised farmed all with without or the
  in of on no added pure non gmo antibiotic hormone free cage range pasture grass fed caught certified vitamin d gluten kosher ripe washed trimmed cleaned ready to eat easy resealable sustainably
  sourced responsibly product usa healthy new real original classic traditional regular everyday kroger simple truth private selection heritage glutenfree wheatfree soyfree nutfree bonein`);
/** Fruit, vegetables and fresh herbs: food that is only itself when nothing was done to it. */
const FRESH = set(`apple apricot artichoke arugula asparagus avocado banana basil beet blackberry blueberry broccoli cabbage cantaloupe carrot cauliflower celery chard cherry chive cilantro clementine collard
  cranberry cucumber dill eggplant endive fennel fig garlic ginger grape grapefruit honeydew jicama kale kiwi kohlrabi leek lemon lettuce lime mandarin mango melon mint mushroom nectarine okra onion orange
  oregano papaya parsley parsnip pea peach pear pepper pineapple plantain plum pomegranate potato pumpkin radicchio radish raspberry rhubarb romaine rosemary rutabaga sage shallot spinach squash strawberry
  tangerine thyme tomato turnip watercress watermelon yam zucchini jalapeno serrano poblano habanero`);
/** What was done to the food. A shop leaves it off the label, or the person does it at home. */
const CUT = set("raw skinless boneless skin bone plain drained peeled cut chopped diced sliced shredded pitted seedless fillet filet");
/** Of those, what a person means when it is on the list, and what most labels say. */
const CUT_SAID = set("skinless boneless shredded sliced diced chopped pitted peeled cut");
const MADE = new Set([...CUT, ...set("dry solid kernel whole unsalted salted unsweetened lowsodium low sodium light lite firm wild")]);
const COOKED = set("cooked roasted baked boiled steamed grilled broiled poached braised fried sauteed scrambled pan hard");
/** Of those, what is worth a look on the label. */
const TOLD = set("unsalted salted unsweetened lowsodium light lite firm wild");
/** Who asks for one of these does not want the plain food. Before the food's name it is read like behind it: "low sodium broth", "broth, low sodium". */
const HARD = set("cut unsalted unsweetened lowsodium light lite firm wild"), LEAD = set("unsalted unsweetened lowsodium");
/** The shape it is sold in. It may follow the food's name: "Broccoli Florets". */
const SHAPE = set("fillet filet floret crown spear stalk stem heart bulb clove slice chunk quarter stick piece portion side wedge block brick loaf head leaf ear tip shred crumble cube round cluster tidbit ring deveined tail off shell peel peeled root sheet log ball");
const COLOR = set("white yellow red green brown black gold golden purple pink dark light rainbow tricolor");
/** Kinds of one food, and how it was cut. The list names one when it matters. */
const KIND = set(`russet yukon idaho gala fuji honeycrisp granny smith lady delicious hass roma beefsteak vine hothouse greenhouse english persian bartlett anjou bosc navel valencia cara cavendish atlantic
  pacific alaskan alaska sockeye coho norwegian keta albacore cling rigate top bottom eye flat chunk sharp mild creamy crunchy smooth chunky thick thin center long grain virgin refined granulated cane purpose unbleached bleached
  unbromated enriched purified drinking spring steel rolled quick curd milkfat minimum min strained pulp super low sodium less reduced fat iodized sea table crushed finely grated young steamable steam
  microwavable american style`);
/** Of those, the ones that name a sort of fruit or vegetable, and the shapes a whole one is sold in. */
const SORT = set(`russet yukon idaho gala fuji honeycrisp granny smith lady delicious hass roma beefsteak vine hothouse greenhouse english persian bartlett anjou bosc navel valencia cara cavendish bell sweet
  snap snow sugar butternut acorn spaghetti seedless iceberg romaine baby floret crown stalk heart bulb clove head leaf ear stem root`);
/** Food itself, or a dish: next to the food on the list it makes another one. "Banana Bread" is not bananas. */
const FOOD = set(`apple apricot artichoke arugula asparagus avocado banana basil beet berry blackberry blueberry broccoli cabbage cantaloupe caramel carrot cauliflower celery cherry chive cilantro cinnamon citrus
  coconut corn cranberry cucumber date dill eggplant fennel fig garlic ginger grape grapefruit guava herb honey horseradish jalapeno kale kiwi leek lemon lettuce lime mango maple melon mint mushroom
  nectarine olive onion orange oregano papaya paprika parsley parsnip pea peach pear pepper pepperoni pineapple plantain plum pomegranate potato pumpkin radish raisin raspberry rosemary sage spinach squash
  strawberry thyme tomato turnip vanilla vegetable veggie watermelon yam zucchini chili chile chipotle sriracha habanero serrano poblano curry masala teriyaki bbq barbecue ranch buffalo cajun taco fajita
  bacon beef bison bologna bratwurst brisket chicken chorizo clam cod crab duck fish ham herring lamb lobster meatball mussel oyster pork prosciutto salami salmon sardine sausage scallop seafood shrimp
  steak tilapia trout tuna turkey veal anchovy dog cat pet egg milk buttermilk butter cream creamer cheese yogurt whey casein kefir almond cashew hazelnut macadamia nut peanut pecan pistachio walnut sesame
  sunflower flax hemp chia soy tofu tempeh bean lentil chickpea hummus oat barley bulgur couscous quinoa rice rye wheat cereal granola muesli grit polenta cornmeal noodle pasta spaghetti macaroni ravioli
  tortellini lasagna gnocchi pizza burrito quesadilla enchilada tamale pierogi dumpling sandwich wrap burger patty nugget tender popper finger bagel biscuit bread breadstick brownie bun cake cookie cracker
  crisp croissant crouton crumb donut doughnut muffin pancake pastry pie pretzel roll strudel tart toast tortilla waffle dough crust naan pita chip popcorn puff snack jerky rind gum candy chocolate cocoa
  fudge marshmallow nougat toffee sprinkle bar bite treat dessert pudding custard gelatin jello sorbet sherbet gelato ice cone juice lemonade limeade punch nectar cider ale soda cola tea coffee latte
  espresso cocktail beer wine vodka whiskey drink beverage smoothie shake water kombucha seltzer tonic sauce salsa ketchup mustard mayo mayonnaise dressing vinaigrette marinade gravy glaze dip spread
  relish chutney pesto guacamole hollandaise alfredo marinara syrup jam jelly preserves marmalade soup broth stock bouillon stew chowder bisque casserole entree dinner meal kit bowl salad slaw coleslaw
  medley blend mix mixture stuffing filling topping hash fry tot puree paste powder powdered extract flavor flavored flavoring essence concentrate seasoning seasoned rub spice salt sugar sweetener stevia
  molasses starch flour oil vinegar shortening margarine lard ghee yeast bran germ flake seed sprout breaded battered crusted marinated stuffed smothered glazed candied pickled pickle fermented refried baked goat
  fried tempura rotisserie smoked cured imitation substitute alternative meatless vegan plant beyond impossible instant condensed evaporated dehydrated freeze supplement capsule tablet formula infant toddler
  food candle scented shampoo lotion soap liquid sour nacho dust sushi roe pate liver gizzard hock nog mac`);
/** Words that belong to a food although they name another one: "Sweet Cream Butter", "Beef Ribeye Steak". */
const OWN = table({
  steak: "beef", stew: "beef", roast: "beef pork", ribeye: "beef steak", sirloin: "beef steak", brisket: "beef", chuck: "beef", mignon: "beef tenderloin", strip: "beef steak", ground: "chuck round sirloin", dog: "beef pork frank",
  chorizo: "pork sausage beef", sausage: "pork link ground", bratwurst: "pork sausage link", bacon: "pork smoked strip hardwood applewood cured", ham: "pork smoked cured", prosciutto: "ham pork", pepperoni: "pork beef",
  salami: "pork beef", breast: "rib meat", tenderloin: "tender", nugget: "breaded", tender: "breaded", stick: "breaded", fry: "potato", salmon: "fish steak", tuna: "fish water oil", sardine: "fish water oil", anchovy: "fish oil",
  cod: "fish", tilapia: "fish", egg: "chicken", white: "liquid", butter: "sweet cream", cream: "whipping heavy", lettuce: "leaf romaine iceberg", raisin: "grape sun dried", prune: "plum dried", date: "dried", tofu: "soy", tempeh: "soy",
  oat: "cereal grain", bread: "white wheat grain multigrain sandwich", tortilla: "flour corn soft taco burrito fajita", pasta: "wheat semolina spaghetti macaroni noodle", soup: "condensed", soda: "cola", pita: "bread wheat", doughnut: "glazed cake", biscuit: "buttermilk", brownie: "fudge chocolate", cranberry: "cocktail", seltzer: "water", creamer: "liquid", spaghetti: "pasta noodle", macaroni: "pasta elbow dinner", noodle: "egg", rice: "jasmine basmati",
  corn: "sweet", pea: "sweet sugar", snap: "sugar", black: "ground cracked", ice: "vanilla", croissant: "butter", drumstick: "chicken", wing: "chicken", rib: "pork beef", thigh: "chicken", flake: "cereal", bran: "cereal",
  pickle: "kosher dill cucumber garlic", marinara: "sauce tomato", alfredo: "sauce", pesto: "sauce basil", sriracha: "sauce chili hot", teriyaki: "sauce", barbecue: "sauce", romaine: "lettuce", iceberg: "lettuce", onion: "sweet", cherry: "sweet", chickpea: "bean", coffee: "roast ground bean arabica", tea: "bag", salsa: "tomato", ketchup: "tomato", hummus: "chickpea", vanilla: "bean",
  protein: "chocolate vanilla strawberry", granola: "honey oat almond", honey: "clover wildflower", almond: "nut roasted", cashew: "nut roasted", walnut: "nut", pecan: "nut", pistachio: "nut roasted", peanut: "roasted", seed: "roasted",
  yogurt: "cultured milk", cottage: "milk", ricotta: "milk", mozzarella: "milk", milk: "homogenized pasteurized", spinach: "baby", carrot: "baby", arugula: "baby", kale: "baby", basil: "herb", cilantro: "herb", parsley: "herb",
  mint: "herb", broth: "bone", chip: "semi sweet", dark: "bar cocoa", jam: "strawberry raspberry blackberry grape apricot fruit preserve spread", pizza: "cheese pepperoni crust", shoulder: "butt roast boston picnic", graham: "honey cinnamon",
  seasoning: "mix packet", naan: "flatbread bread", sparkling: "mineral spring",
});
/** The same, when the list says no more than this one word. */
const ALONE = table({ chicken: "breast thigh leg drumstick young", turkey: "breast thigh young", beef: "ground chuck round sirloin stew meat roast steak", pork: "chop loin shoulder roast", chip: "potato", ranch: "dressing", syrup: "pancake", vanilla: "extract" });
/** Next to this food, this harmless word names another one. */
const NOT_WITH = table({ potato: "sweet", pepper: "black white ground cayenne crushed", bean: "green", onion: "green ring", tomato: "sun", rice: "wild ground brown yellow black red", cabbage: "red purple", fish: "stick", muffin: "english", celery: "root", parsley: "root", spaghetti: "ring", cream: "table", cinnamon: "stick", tea: "green", wild: "long white brown", sugar: "brown", lettuce: "butter", corn: "baby", pea: "snap snow",
  garlic: "black", turnip: "green", beet: "green", beef: "heart tongue", mustard: "green", radish: "green", wine: "cooking", chocolate: "white", sirloin: "ground", steak: "ground", chuck: "ground", brisket: "ground", turkey: "ground neck", chicken: "ground heart foot neck", pork: "ground", lamb: "ground" });
/** Behind the food's name these make another one: "Pizza Crust". Before it they are a kind: "Thin Crust Pizza". */
const AFTER = table({ pizza: "crust" });
/** A cut that costs more, for who asked for the fruit or the head. */
const CUT_UP = set("shredded sliced diced chopped chunk slice"), isCutUp = (w: string) => CUT_UP.has(w) || /^(?:cut|cube|spear)$/.test(w);
/** A thinner one than the plain food. It is not the same when the list does not ask for it. */
const THINNER = set("light lite nonfat lowfat reducedfat diet zero sugarfree"), BY_FAT = set("milk yogurt cottage ricotta kefir"), PLANT = set("coconut almond oat soy cashew rice");
/** The name of the shelf behind a food's own name: "Penne Pasta", "Cheerios Cereal". */
const TYPE = set("cereal pasta sauce bread cheese");
/** Made in a kitchen or a factory, so a can of it is the food itself. */
const PREPARED = set("broth stock bouillon soup gravy stew chili");
/** Named without the word "cheese" as often as with it. */
const CHEESES = "brie provolone ricotta gouda feta mozzarella parmesan cheddar colby havarti gruyere manchego asiago camembert romano monterey pepperjack muenster gorgonzola roquefort mascarpone burrata halloumi paneer cotija queso fontina pecorino neufchatel";
const CHEESE = set(`${CHEESES} swiss`);
/** A shelf, not a food. "Nuts, almonds" is almonds. */
const GROUP = set("nut seed fish finfish crustacean mollusk shellfish seafood spice herb vegetable fruit snack beverage drink candy cereal legume meat poultry game grain dairy dessert sweet condiment");
const NUTS = "almond walnut pecan cashew pistachio hazelnut macadamia peanut praline marzipan nutella chestnut filbert gianduja frangipane pignoli pine+nut brazil+nut", SHELLS = "shrimp scampi crab lobster crawfish crayfish langoustine krill clam mussel oyster scallop squid calamari octopus";
const WHITE_FISH = "cod tilapia halibut haddock flounder pollock sole bass catfish mahi snapper grouper perch walleye whiting surimi swai basa branzino barramundi hake turbot roughy monkfish smelt", FISH = `${WHITE_FISH} salmon lox tuna ahi trout steelhead char sardine anchovy mackerel herring caviar roe eel sturgeon wahoo worcestershire imitation+crab`;
const PIG = "bacon ham pepperoni salami prosciutto pancetta chorizo sausage bratwurst kielbasa sparerib rib soppressata mortadella capicola carnitas lard hot+dog", COW = "steak ribeye sirloin brisket chuck mignon hamburger burger meatball pastrami wagyu angus jerky hot+dog";
/** What stands behind a name for many foods. Read for the foods a person avoids. */
const MEMBERS = table({ nut: NUTS, shellfish: SHELLS, crustacean: SHELLS, mollusk: SHELLS, whitefish: WHITE_FISH, fish: FISH, seafood: `${SHELLS} fish ${FISH}`, cheese: `${CHEESES} swiss cheesy`, soy: "soybean tofu tempeh edamame miso natto tamari shoyu hoisin teriyaki", "soy sauce": "tamari shoyu hoisin teriyaki", salmon: "lox", almond: "marzipan frangipane", hazelnut: "nutella gianduja praline", tuna: "ahi albacore", sesame: "tahini halva",
  pork: PIG, beef: COW, meat: `pork beef chicken turkey lamb veal bison duck venison ${PIG} ${COW}`, chicken: "wing nugget drumstick", egg: "mayonnaise meringue quiche frittata omelet omelette aioli hollandaise yolk albumen", potato: "french+fry hash+brown hashbrown tater gnocchi",
  dairy: `milk cheese butter cream yogurt whey casein kefir halfhalf ghee swiss cheesy ${CHEESES}`, citrus: "orange lemon lime grapefruit tangerine clementine mandarin", mushroom: "portobello cremini shiitake", poultry: "chicken turkey duck",
  redmeat: `beef pork lamb veal bison venison mutton ${PIG} ${COW}`, processedmeat: `${PIG} pastrami corned bologna jerky pate liverwurst rotisserie+chicken lunch+meat deli+meat`, organmeat: "liver gizzard tongue tripe sweetbread beef+heart chicken+heart beef+kidney",
  nightshade: "tomato potato pepper eggplant chile chili paprika cayenne jalapeno serrano habanero poblano tomatillo salsa ketchup marinara", leafygreen: "lettuce spinach kale chard collard arugula romaine iceberg endive watercress radicchio cabbage escarole greens+salad spring+mix",
  cruciferous: "broccoli cauliflower cabbage kale brussel collard arugula radish turnip rutabaga kohlrabi watercress chard", rootvegetable: "carrot beet potato turnip radish parsnip rutabaga yam cassava celeriac onion garlic", saladgreen: "lettuce spinach arugula romaine iceberg endive watercress radicchio escarole greens+salad spring+mix", whitepotato: "potato french+fry hash+brown hashbrown tater", goatmeat: "goat", stonefruit: "peach plum nectarine apricot cherry prune",
  spicyfood: "chile chili jalapeno serrano habanero poblano chipotle cayenne sriracha hot+sauce horseradish wasabi buffalo pepperjack", seedoil: "sesame+oil canola soybean+oil sunflower+oil safflower corn+oil vegetable+oil cottonseed grapeseed", friedfood: "fry fried nugget chicken+tender potato+chip tortilla+chip corn+chip breaded battered tempura crispy",
  alcohol: "wine beer vodka whiskey rum tequila liqueur ale lager", "egg yolk": "egg", bean: "chickpea hummus",
  legume: "bean lentil chickpea pea peanut soy hummus", chile: "chili chilly jalapeno serrano habanero poblano chipotle cayenne", chili: "chile chilly", pepper: "jalapeno serrano habanero poblano chile", squash: "zucchini", corn: "maize popcorn grit polenta hominy", grape: "raisin", plum: "prune", cilantro: "coriander" });
/** With one of these on the label, the food behind the name can be another one: turkey bacon, vegan mayonnaise. */
const PLANTS = "vegan vegetarian plant meatless tofu tempeh soy mushroom cauliflower coconut", UNLESS = table({ pork: `turkey chicken beef lamb bison veal duck salmon tuna ${PLANTS}`, beef: `turkey chicken pork lamb bison veal duck salmon tuna ham ${PLANTS}`, chicken: `turkey ${PLANTS}`,
  redmeat: `turkey chicken salmon tuna ${PLANTS}`, processedmeat: PLANTS, friedfood: "stir", whitepotato: "sweet yam", goatmeat: "cheese milk yogurt butter", alcohol: "vinegar root ginger", "egg yolk": "white", nightshade: "black white peppercorn sweet",
  meat: PLANTS, egg: "vegan plant eggfree", potato: "cauliflower chickpea" });
/** Words before such a name that do not make it smaller. */
const ANY = set("tree mixed any all other oily assorted");
const CANNED = set("canned can tinned"), DRIED = set("dried dehydrated"), FROZEN = set("frozen"), IN_LIQUID = set("water juice oil brine syrup");
/** Sold in a can unless the list says otherwise. */
const IN_CANS = set("tuna corn sardine anchovy bean chickpea lentil hominy pumpkin"), PULSE = set("bean chickpea lentil soybean");
/** What the list asks for in so many words. A label that does not say it is another food for this person. */
const ASKED = set("glutenfree dairyfree lactosefree wheatfree soyfree eggfree nutfree grainfree sugarfree bonein kosher halal");
const NUMBER = /^[\d./]+%?$/, FAT: ReadonlyMap<string, number> = new Map([["nonfat", 0], ["lowfat", 1], ["reducedfat", 2]]);

type Keeping = "canned" | "frozen" | "dried" | null;
/** Fat of a dairy food in percent, or how lean ground meat is. */
type Grade = { of: "fat" | "lean"; n: number; /** At least so lean. */ min?: true } | null;
const DAIRY = set("milk yogurt cottage ricotta kefir halfhalf"), MEAT = set("lean beef turkey chicken pork");
function gradeOf(words: readonly string[]): Grade {
  const meat = words.some((w) => MEAT.has(w));
  for (const w of words) {
    const [a, b] = w.split("/").map((x) => parseInt(x, 10));
    if (a >= 50 && ((b && a + b === 100) || (meat && /^\d{2}%$/.test(w)))) return { of: "lean", n: a };
  }
  // By the rules for labels, "lean" is at most a tenth fat, and "extra lean" a twentieth.
  if (words.includes("lean") && words.some((w) => w !== "lean" && MEAT.has(w))) return { of: "lean", n: words.includes("extra") ? 95 : 90, min: true };
  if (!words.some((w) => DAIRY.has(w))) return null;
  // "2% Reduced Fat Milk" says it twice: the number counts.
  const number = words.find((w) => /^\d(?:\.\d+)?%$/.test(w)), word = words.find((w) => FAT.has(w)), n = number ? parseFloat(number) : word ? FAT.get(word) ?? null : words.includes("whole") ? 4 : null;
  return n === null ? null : { of: "fat", n: n >= 3 ? 4 : n };
}
const keepingOf = (words: readonly string[]): Keeping =>
  words.some((w) => CANNED.has(w)) ? "canned" : words.some((w) => FROZEN.has(w)) ? "frozen" : words.some((w) => DRIED.has(w)) ? "dried" : null;

export type Wanted = {
  /** The name itself, in order. It must be on the label. */
  head: string[];
  /** More that the list says. It must be there too, anywhere. */
  must: string[];
  /** Said on the list, and often not on the label. */
  nice: string[];
  /** Every word of the list's name: none of them makes it another food. */
  said: string[];
  grade: Grade; keeping: Keeping; inCans: boolean;
};
/** Words in brackets that name a kind of the food. */
const MEATS = set("thigh breast leg wing drumstick tenderloin ribeye sirloin brisket chuck flank skirt strip rump loin rib shank chop roast shoulder butt round lean ground split angus");
const KINDS = new Set([...FOOD, ...CHEESE, ...COLOR, ...SORT, ...KIND, ...PLANT, ...ASKED, ...CANNED, ...DRIED, ...FROZEN, ...set(`plant thigh breast leg wing drumstick tenderloin ribeye sirloin brisket chuck flank skirt strip rump loin rib shank
  lean whole ground split wild greek icelandic jasmine basmati arborio balsamic sourdough cassava goat vegetarian`)]);
/** Words that say how it was cut, made or packed. */
const PLAIN_WORDS = new Set([...PACK, ...MADE, ...COOKED, ...SHAPE, ...IN_LIQUID, "in"]);
/** "Bread (any kind)" is bread. */
const VAGUE = /\b(?:any|kinds?|types?|sorts?|whatever|your|choice|nice|good|best|cheap|cheapest|brand|favou?rite|other|please)\b/g;
/** An amount in a name or a note: "2 loaves", "x2", "about 12". "2%" and "80/20" are kinds. */
const COUNTED = /\babout\b|\bx ?\d+\b|\b\d+ ?x\b|(?<![\da-z./])\d+(?:\.\d+)?(?![\d.]*[%/\d])(?: ?(?:lbs?|pounds?|oz|ounces?|kgs?|g|ml|l|gallons?|quarts?|pints?|dozens?|cups?|ct|packs?|cans?|bags?|box(?:es)?|loaf|loaves|jars?|bottles?|cartons?|bunch(?:es)?|heads?|pieces?)\b)?/g;
/** What people write on a list, and no label says. */
const SHORT: readonly (readonly [RegExp, string])[] = [
  [/^\s*(?:hamburger|burger) meat\b|^\s*(?:beef mince|minced beef)\b/, "ground beef"], [/^\s*oj\s*$/, "orange juice"], [/^\s*evoo\s*$/, "extra virgin olive oil"], [/\bbrats\b/, "bratwurst"],
  [/\b(red|green|yellow|orange) peppers?\b(?=\s*(?:$|,| (?:sliced|diced|chopped|strips?)\b))/, "$1 bell pepper"], [/^\s*peppers(?=\s*(?:$|, ?(?:red|green|yellow|orange|sweet)\b))/, "bell peppers"],
];
/** A pepper from a jar, a bag or a mill, which its label calls "red pepper". */
const MADE_PEPPER = /\b(?:crushed|roasted|ground|hot|dried|jarred|canned|frozen|stuffed|pickled|grilled|cayenne)\b/;
type Part = { text: string; note: boolean };
/**
 * The name in parts, the food first: "Milk (oat, for coffee)" is milk and oat. What a note says about the use or the amount is left out,
 * and of "oat or almond" the first one counts.
 */
function partsOf(name: string): Part[] {
  const notes = [...letters(name).matchAll(/\(([^)]*)\)?/g)].flatMap(([, note]) => note.split(/[,;]/)).map((note) => {
    const [, what = "", why = ""] = /^(.*?)(\b(?:for|if|because|since|does|optional|approx)\b.*)?$/.exec(spaced(note)) ?? [];
    // "For Anna, who eats gluten free": a diet counts wherever it stands.
    const diet = readWords(why).filter((w) => ASKED.has(w) && w.endsWith("free")).map((w) => w.replace("free", " free")), text = rewrite([what, ...diet].join(" "), CLAIMS);
    return { text: text.replace(COUNTED, " ").replace(VAGUE, " ").split(/(?:^|\s)or(?:\s|$)/)[0].trim(), note: true };
  });
  // "Pepper" is the one in the mill, "peppers" are the ones in the salad.
  // "Red peppers" are the sweet ones, and not the flakes.
  const food = SHORT.reduce((t, [from, to]) => (to.endsWith("bell pepper") && MADE_PEPPER.test(letters(name)) ? t : t.replace(from, to)), plain(name)).replace(/^\s*(?:ground )?pepper\s*$/, "black pepper").replace(/\s+in(?=\s(?:[a-z0-9%]+\s+)*(?:water|juice|oil|brine|syrup)\b)/, ", in").replace(/\s+(?=with\s)/g, ", ").split(",");
  return [...food.map((text) => ({ text: rewrite(text, CLAIMS), note: false })), ...notes].filter((part) => part.text);
}
/** A word after the food's name that says how it was cut or which sort it is: "chicken breast boneless", "apples gala". "Collard greens" and "egg whites" are names. */
const TRAILING = (raw: string) => /(?:less|[^s])$/.test(raw) && !/^(?:skin|bone)$/.test(raw) && (CUT.has(stem(raw)) || TOLD.has(stem(raw)) || COLOR.has(stem(raw)) || TRAILING_SORT.has(stem(raw)));
const TRAILING_SORT = set("russet yukon gala fuji honeycrisp delicious hass roma beefsteak seedless iceberg romaine organic lean whole ground sharp mild");
function endOf(text: string): [string, string] {
  const words = text.split(" ");
  let at = words.length;
  while (at > 1 && TRAILING(words[at - 1]) && !(/^(?:white|yolk)$/.test(words[at - 1]) && /^eggs?$/.test(words[at - 2]))) at--;
  return at < words.length && words.slice(0, at).some((w) => FOOD.has(stem(w))) ? [words.slice(0, at).join(" "), words.slice(at).join(" ")] : [text, ""];
}
/** Words after the food's name, or in brackets, that the app does not know. It cannot tell what they ask for: "Bread (celiac)". */
export function unknownWords(name: string): string[] {
  const [, ...more] = partsOf(name);
  return more.flatMap((part) => readWords(part.text)).filter((w) => !KINDS.has(w) && !PLAIN_WORDS.has(w) && !NUMBER.test(w) && !FAT.has(w));
}
/** A brand, or a wish that the shop does not always print: when no label has it, only the person can tell. */
export const hasOwnWords = (name: string): boolean => partsOf(name).flatMap((part) => readWords(part.text)).some((w) => ASKED.has(w) || !(KINDS.has(w) || PLAIN_WORDS.has(w) || FRESH.has(w) || GROUP.has(w) || NUMBER.test(w) || FAT.has(w)));
/** "Fish", "Nuts": the name of a shelf, and of no one food on it. */
export const isShelfWord = (name: string): boolean => wordsOf(name).every((w) => GROUP.has(w) || PACK.has(w));
export const isFoodWord = (word: string): boolean => FOOD.has(stem(word.toLowerCase()));
/** A fruit or a vegetable and nothing else: "pineapples", "red peppers", "chard". "Pepper" is the one in the mill. */
export function isFreshFood(name: string): boolean {
  const want = readWanted(name), words = want ? [...want.head, ...want.must] : [];
  // These herbs are more often a jar than a bunch.
  if (words.every((w) => /^(?:oregano|thyme|sage|rosemary)$/.test(w)) && !/\bfresh\b/i.test(name)) return false;
  return want !== null && want.keeping === null && (words.some((w) => FRESH.has(w)) || (want.head.includes("corn") && want.head.every((w) => w === "corn" || w === "sweet")))
    && words.every((w) => FRESH.has(w) || w === "corn" || SORT.has(w) || COLOR.has(w)) && !(words.includes("pepper") && words.some((w) => /^(?:black|white)$/.test(w)));
}
/** What the list asks for. Null when the name holds no word at all. */
export function readWanted(name: string): Wanted | null {
  const [start, ...rest] = partsOf(name);
  if (!start) return null;
  const [food, end] = start.note ? [start.text, ""] : endOf(start.text), read = [{ ...start, text: food }, ...(end ? [{ text: end, note: false }] : []), ...rest].map((part) => ({ ...part, words: readWords(part.text) }));
  // A word in brackets that the app does not know must be on the label too: "Peanut butter (Jif)".
  let parts = read.map((p) => p.words.filter((w) => !p.note || !SHAPE.has(w) || KINDS.has(w))).filter((p) => p.length > 0);
  // "Peppers, jalapeno" is the jalapeno pepper, which has its own name.
  if (read.length > 1 && read[0].text && read[1].text) {
    const turned = readWords(`${read[1].text} ${read[0].text}`), apart = [...read[1].words, ...read[0].words];
    if (turned.length !== apart.length || turned.some((w) => !apart.includes(w))) parts = [turned, ...parts.slice(2)];
  }
  const all = parts.flat(), grade = gradeOf(all), cheese = all.some((w) => CHEESE.has(w));
  const skip = (w: string) => PACK.has(w) || ASKED.has(w) || CANNED.has(w) || FROZEN.has(w) || DRIED.has(w) || NUMBER.test(w) || FAT.has(w) || (cheese && w === "cheese") || (w === "lettuce" && all.some((x) => x === "romaine" || x === "iceberg"))
    || (grade?.of === "lean" && w === "lean") || (grade?.of === "fat" && w === "whole");
  if (parts.length > 1 && parts[0].every((w) => GROUP.has(w) || (w === "cheese" && parts[1].some((x) => CHEESE.has(x)))) && parts[1].some((w) => !skip(w) && !MADE.has(w) && !COLOR.has(w))) parts.shift();
  const [first = [], ...more] = parts, whole = first.filter((w) => !skip(w)), from = whole.findIndex((w) => !CUT.has(w) && !LEAD.has(w)), cut = from > 0 ? whole.slice(0, from) : [], named = whole.slice(cut.length), head = named.length ? named : first;
  if (!head.length) return null;
  // Baked beans are a dish, and a baked potato is a potato.
  const details = [...cut, ...more.flat()].filter((w) => !skip(w) && (!COOKED.has(w) || (w === "baked" && head.includes("bean"))) && !head.includes(w) && !(head.includes("coffee") && COLOR.has(w)) && !(w === "milk" && grade));
  const bird = head.some((w) => /^(?:chicken|turkey|duck)$/.test(w)), loose = (w: string) => (MADE.has(w) || IN_LIQUID.has(w)) && !(w === "whole" && bird) && !(w === "dry" && head.includes("milk")) && !(w === "wild" && head.includes("rice"));
  // Fresh mozzarella, fresh pasta and fresh tuna are other foods than the ones without the word.
  const fresh = all.includes("fresh"), isNew = fresh && head.some((w) => /^(?:mozzarella|pasta|ravioli|tortellini|linguine|fettuccine)$/.test(w)) ? ["fresh"] : [];
  // Fruit in juice or in syrup comes in a can.
  const inLiquid = more.some((part) => part[0] === "in" && part.some((w) => IN_LIQUID.has(w))) && head.some((w) => FRESH.has(w));
  return { head, must: [...isNew, ...details.filter((w) => !loose(w)), ...all.filter((w) => ASKED.has(w) && !(w === "kosher" && !named.length))], nice: details.filter((w) => loose(w) && (TOLD.has(w) || CUT_SAID.has(w) || IN_LIQUID.has(w))), said: all.filter((w) => !IN_LIQUID.has(w)),
    grade, keeping: keepingOf(all) ?? (inLiquid ? "canned" : null), inCans: !fresh && head.some((w) => IN_CANS.has(w)) };
}
/** What to type in the shop's search box: all that the list says, then only the name. Its search takes 8 words of 3 letters or more in all. */
export function searchTerms(food: string): string[] {
  const parts = partsOf(food).filter((part) => !part.note || readWords(part.text).some((w) => KINDS.has(w) || !PLAIN_WORDS.has(w))).map((part) => part.text).filter(Boolean);
  if (parts.length > 1 && wordsOf(parts[0]).every((w) => GROUP.has(w))) parts.shift();
  const [head = [], ...more] = parts.map((part) => part.split(/\s+/).filter((w) => !CANNED.has(w) && !/^(?:raw|cooked|dry|in|with|without|skin|on|the)$/.test(w)));
  return [...new Set([[...more.flat(), ...head], head].map((words) => words.slice(-8).join(" ").trim()))].filter((term) => term.length >= 3);
}

export type Label = { name: string; brand: string | null; categories: readonly string[] };
/**
 * How far a product is from the food on the list: 0 is the plain food itself, each word the app does not know adds one, and null is another food.
 * `raw`: the list means fresh food, so a can of it is another one.
 */
export function distance(want: Wanted, label: Label, raw: boolean): number | null {
  // "Peanut Free Trail Mix" holds no peanuts, on the list and on the shelf.
  const words = readWords(leaveOut(plain(label.name))), named = [...want.head, ...want.must], own = (w: string) => named.includes(w) || want.said.includes(w) || named.some((h) => OWN.get(h)?.has(w)) || (w === "vanilla" && want.keeping === "frozen") || (w === "steak" && !want.inCans && want.head.includes("tuna"));
  // A note in brackets can name one more food: "Apples (with Caramel Dip)".
  if (readWords(leaveOut(letters((label.name.match(BRACKETS) ?? []).join(" ")))).some((w) => FOOD.has(w) && !own(w))) return null;
  // A brand can hold a food's name: "Simply Orange" lemonade is not an orange.
  // But when the list names the brand ("Jif peanut butter"), it has to be this one, also when the label leaves it out.
  const brand = wordsOf(label.brand ?? ""), byBrand = brand.every((w) => named.includes(w)) && brand.some((w) => !FOOD.has(w));
  if (byBrand && !brand.every((w) => words.includes(w))) words.unshift(...brand);
  // "Simply Orange" and "Dave's Killer Bread" name the food too, so there the whole name is read.
  if (!byBrand && !brand.some((w) => named.includes(w))) for (const word of brand) { const i = words.indexOf(word); if (i >= 0) words.splice(i, 1); }
  const text = named.some((w) => CHEESE.has(w)) ? words.filter((w) => w !== "cheese") : words, grade = gradeOf(text), shelf = label.categories.join(" ").toLowerCase();
  // "Pineapple Chunks in Pineapple Juice": what it lies in comes after its name.
  const inAt = text.lastIndexOf("in"), tail = inAt > 0 ? text.slice(inAt + 1) : [], liquid = tail.filter((w) => IN_LIQUID.has(w));
  // The food's name in the list's order. The last place it stands in is the food itself: "Tomato Basil Tomato Sauce".
  const at: number[] = [];
  for (let i = (liquid.length ? inAt : text.length) - 1, h = want.head.length - 1; i >= 0 && h >= 0; i--) if (text[i] === want.head[h]) { at.unshift(i); h--; }
  // Oat milk is free of dairy, and no label says so.
  const plant = want.must.includes("dairyfree") && want.head.join() === "milk" ? text.find((w, i) => PLANT.has(w) && text[i + 1] === "milk") : undefined;
  if (at.length < want.head.length || !want.must.every((w) => text.includes(w) || brand.includes(w) || (w === "dairyfree" && plant) || (w === "fresh" && want.head.includes("mozzarella") && text.some((x) => /^(?:ball|pearl)$/.test(x))))) return null;
  const end = at[at.length - 1];
  let far = want.nice.filter((w) => !IN_LIQUID.has(w) && !(w === "cut" ? text.some(isCutUp) : text.includes(w))).length;

  if (want.grade) {
    const same = grade?.of === want.grade.of ? grade : null, off = same && (want.grade.min ? (same.n >= want.grade.n || (same.min && want.grade.n === 90) ? 0 : 99) : Math.abs(same.n - want.grade.n));
    // Milk is sold by its fat. In yogurt and ground meat, one step beside it is still that food.
    if (off !== null && off > (want.grade.of === "lean" ? 3 : want.head.includes("milk") ? 0 : 1)) return null;
    far += off === null ? 2 : off > 0 ? 1 : 0;
  }
  const keeping: Keeping = keepingOf(text) ?? (/\bcann?ed\b/.test(shelf) ? "canned" : /\bfrozen\b/.test(shelf) ? "frozen" : text.includes("dry") && want.inCans ? "dried" : null);
  const fresh = raw && !want.head.some((w) => PREPARED.has(w)), dries = want.head.some((h) => OWN.get(h)?.has("dried"));
  // The shelf of the fresh food holds no can and no frozen bag. Frozen fish lies with the fish, and its label does not always say so.
  if (want.keeping) { if (keeping ? keeping !== want.keeping : !dries && /produce|dairy|bakery/.test(shelf)) return null; far += keeping ? 0 : 1; }
  else if (fresh && keeping === "frozen") far += 2;
  else if (fresh && keeping && !want.inCans && !dries) return null;
  if (liquid.length) { const asked = want.nice.filter((w) => IN_LIQUID.has(w)); far += asked.length && !asked.some((w) => tail.includes(w)) ? 2 : tail.includes("syrup") ? 1 : 0; }

  for (const [i, w] of text.entries()) {
    if (i > end && !want.said.includes(w) && named.some((h) => AFTER.get(h)?.has(w))) return null;
    // Not everybody has a mill for whole beans.
    if (w === "bean" && want.head.includes("coffee") && !want.said.includes(w)) { far += 1; continue; }
    if (own(w) || w === plant || (named.length === 1 && ALONE.get(named[0])?.has(w))) continue;
    // Sliced turkey is no bird of twelve pounds.
    if (w === "whole" && want.nice.some((x) => CUT_SAID.has(x)) && want.head.some((h) => /^(?:chicken|turkey|duck)$/.test(h))) return null;
    if (raw && CUT_UP.has(w) && want.head.some((h) => FRESH.has(h))) { far += want.nice.includes("cut") ? 0 : 1; continue; }
    if ((w === "bone" && text[i + 1] !== "in") || (w === "bonein" && want.nice.includes("boneless"))) return null;
    if (named.some((h) => NOT_WITH.get(h)?.has(w) && !(h === "rice" && want.head.at(-1) !== h)) || (want.head.includes("egg") && i > end && /^(?:white|yolk)$/.test(w))) return null;
    // "Light" before a colour is the colour, and light tuna is a kind of tuna.
    if (THINNER.has(w) && !want.grade && !want.head.includes("tuna") && !COLOR.has(text[i + 1] ?? "") && !(want.head.some((h) => BY_FAT.has(h)) && !want.head.some((h) => PLANT.has(h)))) { far += 1; continue; }
    if (NUMBER.test(w) || FAT.has(w) || PACK.has(w) || CANNED.has(w) || FROZEN.has(w) || DRIED.has(w) || (grade?.of === "lean" && /^(?:lean|fat)$/.test(w))) continue;
    // "Peach Slices in Pear Juice" are peaches, and "Peach Juice" is not.
    if (liquid.length && i > inAt) continue;
    if (TYPE.has(w) && i > end && !want.head.some((h) => FOOD.has(h))) { far += 2; continue; }
    if (FOOD.has(w)) return null;
    if (COLOR.has(w) || KIND.has(w) || MADE.has(w) || SHAPE.has(w)) continue;
    // Ground turkey breast is ground turkey.
    if (i > end && !(w === "breast" && want.said.includes("ground") && want.head.some((h) => /^(?:chicken|turkey)$/.test(h)))) return null;
    far += 1;
  }
  return far;
}

/** The label says what the list asks for in so many words. When it does not, the person looks. */
export function wishesMet(want: Wanted, label: Label): boolean {
  const words = wordsOf(`${label.brand ?? ""} ${label.name}`), any = (...some: string[]) => some.some((w) => words.includes(w));
  return want.nice.every((w) => !HARD.has(w) || any(w) || (w === "cut" && words.some(isCutUp)) || (w === "lowsodium" && any("unsalted")) || (/^li(?:ght|te)$/.test(w) && any("light", "lite")) || (w === "unsweetened" && any("sugarfree")));
}

/** The words of a label without what it leaves out and without its brand. A brand that names a food stays: "Pasta Roni", "Fruit on the Bottom". */
export function labelWords(label: Label): string[] {
  const words = readWords(leaveOut(plain(label.name))), brand = wordsOf(label.brand ?? "");
  if (!brand.some((w) => FOOD.has(w) || GROUP.has(w))) for (const word of brand) if (words.includes(word)) words.splice(words.indexOf(word), 1);
  return words;
}
/** It says how a food is cut, packed or graded, and nothing of what is in it. */
export const isBare = (w: string): boolean => PACK.has(w) || PLAIN_WORDS.has(w) || COLOR.has(w) || KIND.has(w) || SORT.has(w) || MEATS.has(w) || GROUP.has(w) || ASKED.has(w) || CANNED.has(w) || DRIED.has(w) || FROZEN.has(w) || NUMBER.test(w) || FAT.has(w);
/** "Cooked, dry heat": a food table says it of the food, and it is nothing to eat. */
export const isHow = (w: string): boolean => HOW.has(w);

/** Dry beans, peas and lentils, which weigh two and a half times as much when they are cooked. Null when neither the label nor the shelf tells. */
export function isDryPulse(want: Wanted, label: Label): boolean | null {
  const has = (w: string) => want.head.includes(w);
  if (!(want.head.some((w) => PULSE.has(w)) || (has("pea") && (has("split") || has("eyed")))) || (has("green") && has("bean"))) return false;
  const words = wordsOf(label.name), shelf = label.categories.join(" ").toLowerCase();
  if (words.includes("dry") || words.some((w) => DRIED.has(w))) return true;
  if (words.some((w) => CANNED.has(w) || FROZEN.has(w)) || /frozen/.test(shelf)) return false;
  // The shelf of the cans also holds bags of lentils and split peas.
  return /cann/.test(shelf) ? (has("bean") || has("chickpea") ? false : null) : /pasta|grain|rice/.test(shelf) ? true : null;
}
/** One plain fruit or vegetable and nothing else on the whole label, so its name says all that is in it. */
export function isPlainProduce(want: Wanted, label: Label): boolean {
  if (!label.categories.some((c) => /produce/i.test(c)) || /[()]/.test(label.name)) return false;
  const brand = wordsOf(label.brand ?? "").filter((w) => !FOOD.has(w) && !/^(?:dip|snack|coat|stuff|season|sweet)/.test(w)), asked = [...want.head, ...want.must], sort = (w: string) => SORT.has(w) || COLOR.has(w);
  const green = asked.includes("bean") && asked.includes("green") && asked.every((w) => w === "bean" || w === "green");
  const fresh = (w: string) => FRESH.has(w) || (green && w === "bean");
  if (!asked.some(fresh) || !asked.every((w) => fresh(w) || sort(w)) || want.nice.some((w) => !CUT.has(w)) || want.keeping !== null) return false;
  return wordsOf(label.name).every((w) => (fresh(w) || sort(w) ? asked.includes(w) || !FRESH.has(w) : NUMBER.test(w) || (PACK.has(w) && !ADDS.has(w)) || brand.includes(w)));
}
/** Words that say something was added, or that the food was made ready. */
const ADDS = set("with added ready easy original classic traditional healthy");

/** Longer words that begin or end like a food and are not made of it. */
const NOT_MADE_OF = table({ pineapple: "apple", applewood: "apple", cherrywood: "cherry", maplewood: "maple", grapefruit: "grape", butternut: "butter", buttercup: "butter", butterball: "butter", butterhead: "butter", butterfly: "butter",
  pepperoni: "pepper", peppermint: "pepper", pepperidge: "pepper", peppercorn: "pepper corn", beefsteak: "beef steak", cornish: "corn", acorn: "corn", corned: "corn", licorice: "rice", creamy: "cream", pearl: "pear", pearled: "pear", watermelon: "water",
  honeycrisp: "honey", honeydew: "honey", honeynut: "honey", lemongrass: "lemon", plump: "plum", goldfish: "fish", crabapple: "crab", chipotle: "chip", rolled: "roll", buckwheat: "wheat", wheat: "heat", collard: "lard", orchard: "chard",
  sublime: "lime", clover: "clove", clamshell: "clam", sausage: "sage", brand: "bran", brandy: "bran", branzino: "bran", tenderloin: "tender", horseradish: "radish" });
/** What a USDA name says of the food besides the food: "Fish, cod, Atlantic, cooked, dry heat". */
const HOW = new Set([...COLOR, ...MADE, ...COOKED, ...DRIED, ...set("meat kernel species mixed assorted prepared brewed heat moist dry water salt ground various flesh only tap")]);
const PEPPERCORN = set("black white ground cracked peppercorn"), BLUE = "gorgonzola roquefort stilton";
/** `all`: a label with all of these words names the food. `unless`: with one of these too, it can be made of something else. */
export type Avoided = { all: readonly string[]; unless?: ReadonlySet<string> };
/** What a person writes on the Avoid list, in the words that labels use. */
const SAID: readonly (readonly [RegExp, string])[] = [
  [/\bveg(?:gies)?\b/g, "vegetables"], [/\b(?:dark )?leafy (?:green )?(?:greens?|vegetables?)\b|^greens$/g, "leafygreen"], [/\bcitrus fruits?\b/g, "citrus"], [/\balliums? (?:vegetables?|family)\b/g, "allium"],
  [/\b(?:cows?|dairy|regular|normal|plain) milk\b/g, "milk"], [/\b(?:cold cuts?|charcuterie|(?:deli|lunch|luncheon|processed|cured|smoked) meats?)\b/g, "processedmeat"], [/\bred meats?\b/g, "redmeat"], [/\b(?:organ meats?|offal)\b/g, "organmeat"],
  [/\bgoat meat\b/g, "goatmeat"], [/\b(beef|pork|chicken|turkey|lamb|crab|duck|deer) meat\b/g, "$1"], [/\bwhole (?=eggs?\b)/g, ""], [/\bpigs?\b/g, "pork"], [/\b(?:chicken|hen|hens|egg) (?=eggs?\b|yolks?\b|whites?\b)/g, "egg "], [/\begg eggs?\b/g, "eggs"],
  [/^(?:raw|cooked|steamed|boiled|scrambled|hard boiled|fried|poached) (?=eggs?\b)|^(?:raw|cooked|steamed|boiled) /g, ""], [/\b(?:hot|spicy|chil[ei]) peppers?\b/g, "chile"], [/\b(?:spicy|hot) foods?\b|^spicy$/g, "spicyfood"],
  [/\b(?:deep )?fried foods?\b/g, "friedfood"], [/\bnight ?shades?(?: vegetables?)?\b/g, "nightshade"], [/\bsalad greens?\b/g, "saladgreen"], [/\b(?:leafy|dark) (?:green )?(?:greens?|vegetables?|veg)\b/g, "leafygreen"], [/\bcruciferous(?: vegetables?)?\b/g, "cruciferous"], [/\broot (?:vegetables?|veg|veggies)\b/g, "rootvegetable"],
  [/\bstone fruits?\b/g, "stonefruit"], [/\bseed oils?\b/g, "seedoil"], [/\bwhite potato(?:es)?\b/g, "whitepotato"], [/\brocket\b/g, "arugula"], [/^coriander$/g, "cilantro"], [/\bwheat products?\b/g, "wheat"], [/\bgranny smith apples?\b/g, "granny smith"],
];
const saidAs = (said: string) => SAID.reduce((t, [from, to]) => t.replace(from, to), letters(said).trim());
/** A name on the Avoid list in single words, "Leafy greens" and "red meat" as one. */
/** One name for many foods. */
export const spelledOut = (names: readonly string[]): string[] => names.flatMap((name) => (/\banimal (?:products?|foods?|proteins?)\b/i.test(name) ? [name, "Meat", "Poultry", "Seafood", "Eggs", "Dairy", "Honey"] : [name]));
export const wordsAvoided = (name: string): string[] => wordsOf(saidAs(name));
/** The app knows what stands behind this name: nightshades, seed oils. */
export const isWideName = (word: string): boolean => MEMBERS.has(word);
/**
 * The foods a person avoids, as word groups that must not be on a label. Each name is read twice, with its other names and as it stands:
 * "Jalapeno Peppers" are jalapenos for the search, and still peppers for a person who avoids those.
 */
export function avoidWords(names: Iterable<string>): Avoided[] {
  const out = new Map<string, Avoided>();
  const add = (all: readonly string[], unless?: ReadonlySet<string>) => { const key = all.join(" "); if (all.length && !(unless && out.has(key))) out.set(key, { all: [...all], ...(unless ? { unless } : {}) }); };
  const real = (w: string) => (w.endsWith("free") && ASKED.has(w)) || !NUMBER.test(w) && !PACK.has(w) && !CANNED.has(w) && !FROZEN.has(w) && !CUT.has(w) && !FAT.has(w);
  /** The food by its own words, and what is sold under another name and made of it: bacon is pork. */
  const food = (words: readonly string[]) => {
    const many = words.filter((w) => !ANY.has(w)), name = many.join(" "), group = name === "white fish" ? "whitefish" : MEMBERS.has(name) || many.length === 1 ? name : null;
    add(group && MEMBERS.has(group) ? many : words, group === "olive" ? set("oil") : undefined);
    for (const member of MEMBERS.get(group ?? "") ?? []) add(member.split("+"), UNLESS.get(group ?? ""));
    // Which nuts are in a mix is only on its back.
    if (many.some((w) => w === "nut" || MEMBERS.get("nut")?.has(w)) && many.every((w) => w === "nut" || !FOOD.has(w) || MEMBERS.get("nut")?.has(w))) { add(["mixed", "nut"]); add(["trail", "mix"]); }
  };
  for (const said of names) for (const read of [readWords, asWritten]) {
    const name = saidAs(said);
    const parts = plain(name).split(",").map((p) => p.trim()).filter(Boolean), [first = [], ...more] = parts.map(read).filter((p) => p.length > 0), kept = first.filter(real);
    // As it stands, it only counts when it names a food by itself: "Half and half" is no half.
    if (read === asWritten && (!kept.length || readWords(parts[0] ?? "").some((w) => ASKED.has(w)))) continue;
    // "Crustaceans, shrimp" is shrimp, and "Fish, cod" is cod: the shelf's own name opens only when nothing smaller is said.
    if (kept.length > 0 && kept.every((w) => GROUP.has(w)) && more.length) {
      const said = parts.slice(1).map((p) => read(p.replace(/\s\b(?:with|without|in|for|from|or)\b.*$/, "")).filter((w) => real(w) && !(kept.includes("seed") && w === "seed"))).filter((p) => p.length > 0);
      const foods = said.map((p) => p.filter((w) => !HOW.has(w))), one = (kept.includes("cereal") ? foods.find((p) => p.some((w) => FOOD.has(w))) : undefined) ?? (foods[0]?.length ? foods[0] : said[0]) ?? [];
      if (one.some((w) => !GROUP.has(w) && !ANY.has(w))) {
        const sort = one.join() === "pepper" ? said[1]?.find((w) => COLOR.has(w)) : undefined;
        if (sort) add([sort, "pepper"]); else food(one);
        if (sort === "black") add(["peppercorn"]);
        continue;
      }
    }
    if (kept.join() === "cheese" && more.length) {
      const sort = more[0].find((w) => CHEESE.has(w) || /^(?:blue|cottage|cream|goat|american)$/.test(w));
      if (sort) { add(CHEESE.has(sort) || sort === "cottage" ? [sort] : [sort, "cheese"]); if (sort === "blue") for (const w of BLUE.split(" ")) add([w]); continue; }
    }
    // Cheddar is sold with and without the word "cheese".
    const bare = kept.some((w) => CHEESE.has(w)) ? kept.filter((w) => w !== "cheese") : kept.some((w) => DAIRY.has(w)) ? kept.filter((w) => w !== "whole") : kept;
    // "Peppers" are the vegetable, and "pepper" is also the one in the mill.
    if (bare.join() === "pepper") { if (/\bpeppers\b/.test(parts[0])) { add(bare, PEPPERCORN); for (const w of MEMBERS.get("pepper") ?? []) add([w]); continue; } add(["peppercorn"]); }
    if (bare.length) food(bare); else add(first);
  }
  return [...out.values()];
}
/** The words as they stand, under no other name. */
const asWritten = (text: string): string[] => cutUp(spaced(text));
/** Almond milk is no milk, and butter beans hold no butter. A chocolate or a cookie made with them can still hold the real one. */
const NOT_DAIRY = /\b(almond|oat|soy|coconut|cashew|rice|pea|hemp|peanut|hazelnut|sunflower(?: seed)?|pistachio|walnut|macadamia|flax|cocoa)[ -]?(?:milk|butter)\b(?! (?:chocolate|croissant|cookie|cake|biscuit|bread|roll|pastry|pie|cracker|toffee|bar|cup|ice|frozen))/g;
/** The first word of these names a sort, and no food of its own. */
const SORT_ONLY = /\bbutter (?=beans?\b|lettuce\b)|\bswiss (?=chard\b)|\b(?:cherry|grape|plum|pear) (?=tomato)|\bwater chestnuts?\b/g;
/** A bun for a hot dog holds no hot dog. */
const BUNS = /\b(?:hot ?dog|hamburger|burger)s? (?=(?:buns?|rolls?)\b)/g;
/** "Gluten free" names no gluten. The food rules still look at the product. "Non-dairy" can hold casein, so it still names dairy. */
const FREE_OF = new RegExp(`\\b(?:gluten|dairy|lactose|wheat|soy|egg|nut|grain|sugar)[ -]${FREE}`, "g");
/** What a label says of the avoided foods, also inside a longer word: "Buttermilk", "Applesauce". "maybe": only the person can tell, on the pack. */
export function avoidedOn(label: string, avoided: readonly Avoided[]): "named" | "maybe" | null {
  const text = letters(label).replace(BUNS, ""), real = text.replace(FREE_OF, " ").replace(NOT_DAIRY, "$1").replace(SORT_ONLY, "");
  const words = [...readWords(real).filter((w) => !(w.endsWith("free") && ASKED.has(w))), ...asWritten(real)], asRead = readWords(text), written = asWritten(text);
  const holds = (among: readonly string[], food: string) => among.some((w) => w === food || (food.length >= 4 && !w.endsWith("less") && !NOT_MADE_OF.get(w)?.has(food) && (w.startsWith(food) || w.endsWith(food))));
  // "Peanut butter" and "gluten free bread" on the Avoid list are looked for as they stand.
  const hits = avoided.filter(({ all }) => (all.length > 1 ? [asRead, written] : [words]).some((among) => all.every((food) => holds(among, food))));
  return !hits.length ? null : hits.some(({ unless }) => !unless || !asRead.some((w) => unless.has(w))) ? "named" : "maybe";
}
/** More than a sort of the last word: no other bean is a green bean. */
const OWN_NAME = /^(?:sweet potato|(?:green|yellow) bean|(?:snow|snap|sugar snap) pea)$/;
/** "Hass avocado" or "tropical fruit" on the Avoid list, and a label that does not say which avocado or fruit it is. "Yellow Onions" are no red onions, and "mashed potatoes" are a dish. */
export function mayBeThatSort(label: readonly string[], name: string): boolean {
  const said = wordsAvoided(name.split(",")[0]).filter((w) => !ANY.has(w)), head = said.at(-1) ?? "", sorts = said.slice(0, -1);
  if (!sorts.length || avoidedOn(label.join(" "), avoidWords([head])) === null) return false;
  if (GROUP.has(head)) return !sorts.some((w) => (FOOD.has(w) && !SORT.has(w)) || MADE.has(w) || COOKED.has(w) || DRIED.has(w));
  const other = (kind: ReadonlySet<string>) => sorts.some((w) => kind.has(w)) && label.some((w) => kind.has(w) && !sorts.includes(w));
  return sorts.every((w) => SORT.has(w) || COLOR.has(w)) && !OWN_NAME.test(said.join(" ")) && !other(COLOR) && !other(SORT) && !label.some((w) => FOOD.has(w) && !SORT.has(w) && !GROUP.has(w) && w !== head);
}
/** The label names a sort that the list does not: "Acorn Squash" for "Squash". On a shelf the person sees it. In a price it would stand for every sort. */
export const namesOtherSort = (want: Wanted, label: string): boolean => wordsOf(label).some((w) => (SORT.has(w) || COLOR.has(w)) && !want.said.includes(w));
