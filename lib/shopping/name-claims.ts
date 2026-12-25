/** What the name of a product promises: "Gluten Free Bagels", or an option that is nothing but the promise, "Vegan".
 *  Only the name counts. A description also speaks of another product, of the icing, of the wrapping, or of what can be made on request.
 *  And a name counts only when it is about one thing: in "Croissants & Gluten Free Muffins" and "Cake with Vegan Frosting" the promise is about a part of it. */
import { BAKED, DISH, dishesWith } from "@/lib/shopping/dishes";
import { allKnown, COUNT, MASS, only, VOLUME } from "@/lib/shopping/known-words";
import { ABOUT_FOOD, FOOD, GRATIS, GROUP, LIST, ONE } from "@/lib/shopping/product-words";

/** GF is also grass fed, a girlfriend and a part number, so it counts only before something to eat, or at the end. */
const PROMISE = new RegExp(`\\b(?:pea)?nut\\s?(?:&|and|,)\\s(?:pea|tree\\s)?nut[\\s-]free\\b${ABOUT_FOOD}|(?:\\b(?:gluten|dairy|lactose)\\s?(?:and|&|/|,)\\s?){0,3}\\b(?:${GROUP}[\\s-]free\\b${GRATIS}|${ONE}[\\s-]free\\b${ABOUT_FOOD})|\\bfree\\s(?:of|from):?\\s${LIST}|\\bvegan\\b|\\bgrain[\\s-]?(?:free|less)\\b|\\bGF\\b(?!-?\\d)${ABOUT_FOOD}`, "giu");
/** Said next to a promise, and no promise of ours: "Keto & Gluten Free Bread". */
const BESIDE = only("(?:zero|no|low)[\\s-](?:added[\\s-])?(?:sugar|carb|fat|salt)|(?:high|low)[\\s-](?:protein|carb|fat|sugar|fib(?:er|re))|(?:certified\\s)?(?:organic|kosher|halal)|natural|non-?\\s?gmo|gmo[\\s-]free|keto|paleo|plant[\\s-]based|certified|100\\s?%");
/** The word before narrows it: "Pine Nut Free", "Cow's Milk Free", "High Gluten Free Local Pickup". Or it turns it round: "Non-Vegan", "6 Vegan". */
const TURNED_BEFORE = /(?:\b(?:non?|not|never|un|anti|ex|nor|neither|zero|faux|fake|isn['’]?t|aren['’]?t|almost|nearly|mostly|partly|partial(?:ly)?|semi|half|some|vital|wheat|high|extra|added|with|pine|cashew|brazil|hazel|wal|pea|pecan|macadamia|ground|tiger|almond|oat|soya?|rice|hemp|coconut|coco|powdered|gmo|duck|hen|quail|caged?|walnut|nutmeg|dried|real|cow['’]?s?|goat['’]?s?|sheep['’]?s?|raw|shell|cra[yw]|cuttle|jelly|sword|monk|cat|for|my|h(?:im|er)|bf|one|two|three|four|five|six|eight|ten|twelve|dozen)|(?<![\d.,])\d+)[\s-]*(?:x\s?)?$/iu;
const TURNED_AFTER = /^(?:['’]|[\s-]*\(?-?(?:ish|style|inspired|friendly|like|curious|smith|tears|slayers?|haters?|nightmares?|killers?|jokes?|optional|local|pick-?\s?up|click|p\s?&\s?p|post\w*|next|tote|mug|here|is|days?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|month|recipe|book|girl|boy|test(?:ed)?)\b|\s?[*†])/iu;
/** Words that make a name speak of a choice, of more than one thing, or of a part of it. */
const MANY = /\b(?:box(?:es)?|hampers?|baskets?|bundles?|sets?|kits?|samplers?|assort\w*|variety|varieties|combos?|duo|trio|platters?|boards?|selections?|collections?|gifts?|party|crates?|package|favou?rites|subscriptions?|club|mixed|multi-?\s?packs?|dozen|build|pick|choose|own|feast|banquet)\b/i;
const DOUBT = new RegExp(`${MANY.source}|\\b(?:no|non|not|never|nor|neither|also|too|other|another|range|versions?|opt(?:s|ions?|ional)?|avail\\w*|request|ask|order|swap|upgrade|choice|select|try|see|sold|separate\\w*|if|can|may|might|could|soon|some|most|many|few|half|part(?:ial|ially|ly)?|semi|except|only|unless|regular|classic|original|standard|traditional|normal|vegetarian|veggie|meat|instead|unlike|like|similar|than|vs|versus|or|plus|incl\\w*|inc|with|w|using|contains?|from|in|on|for|of|featuring|topped|dipped|coated|covered|filled|stuffed|drizzled|tired|before|after|until|minus|without|former|cheat|forget|goodbye|bye|screw|sorry|nothing)\\b|n['’]t\\b|[?:✗✘✖❌🚫⛔👎⬜]`, "iu");
/** Tastes, colours and sizes: what stands beside the thing and is no other thing. */
const SAVOURY = "(?:sea\\s)?salt(?:ed)?|rosemary|garlic|herbs?|onion|chives?|pepper|paprika|chilli|chili|vinegar|lemon|lime|ginger|cinnamon|honey|maple";
export const TASTES = `${SAVOURY}|sour\\scream|bbq|smoky|spicy|sweet|lightly|plain|unsalted|chocolate|choc\\schip|chocolate\\schip|cocoa|vanilla|strawberry|(?:blue|rasp|cran|black)?berr(?:y|ies)|orange|apple|banana|mango|cherry|peach|raisin|caramel|brown\\ssugar|mint|pumpkin|spice|white|dark|brown|multi-?\\s?seed|seeded|thin|crispy|crunchy|chewy|soft|mini|large|small|medium|family|sliced|wholegrain|frozen|fresh|value|size|pack|bag|tub|pouch|jar|each|x`;
/** What such a thing is made from, or how it comes. */
export const MADE_FROM = "almond|cashew|coconut|oat|soya?|rice|pea|macadamia|hemp|american|greek|smoked|shredded|grated|creamy|whipped|organic|natural|unsweetened";
export const SIZES = only(`${MASS}|${VOLUME}|${COUNT}`); export const BESIDE_IT = only(TASTES), FROM = only(MADE_FROM), WITH_TASTE = new RegExp(`\\bwith\\s(?:${SAVOURY})(?:(?:\\s(?:and|&)\\s|\\s)(?:${SAVOURY}))*(?=\\s*(?:$|[,;|()§-]))`, "iu");
const A_FLAVOUR = /\b(?:cookies|strawberr(?:y|ies)|peach(?:es)?)\s(?:and|&|n['’]?)\scream\b/gi, A_PHRASE = /\b(?:mac(?:aroni)?\s(?:and|&|n['’]?)\scheese|(?:pb|peanut butter)\s(?:and|&)\s(?:j|jelly|jam)|(?:cheese|sour cream)\s(?:and|&)\s(?:onion|chives?)|pancake\s(?:and|&)\swaffle|waffle\s(?:and|&)\spancake)\b/gi;
/** What can also be only a part of a dish: "Vegan Sausage Breakfast Sandwich". And what is only put on something: "Red Velvet Vegan Buttercream". */
const PART = new RegExp(`^\\s*(?:(?:${TASTES})\\s+)*(?:sausages?|eggs?|honey|broth|bacon|ham|chicken|beef|pepperoni|patt(?:y|ies)|meatballs?|(?:(?:mozzarella|cheddar)\\s)?cheese|mozzarella|cheddar|mayo(?:nnaise)?|butter|cream(?:\\scheese)?|burger(?:\\sbuns?)?|rennet|sauce|dressing|bread(?:\\s(?:loaf|loaves|buns|rolls))?|bun|roll|dough|crust|base|wrap|tortilla|pasta(?:\\s(?:penne|fusilli|spaghetti|elbows|macaroni|rotini|shells|noodles))?|noodles?|marshmallows?|sprinkles|bread\\s?crumbs|panko|pesto|alfredo|ranch|chorizo|queso|feta|parmesan|ricotta)(?=\\s|$)`, "iu");
/** Behind such a word: then it is the thing itself. "Vegan Sausage Patties", "Vegan Feta Cheese", "Dairy Free Ranch Dressing". A word that is not here makes it a dish. */
const HEAD = only("mix|flour|crumbs|bread\\s?crumbs|rolls|patt(?:y|ies)|links|sticks?|slices|spreads?|sauce|pasta\\ssauce|dips?|dressings?|toppings?|styles?|alternatives?|replacers?|replacements?|substitutes?|blocks?|shreds|crumbles|cubes|wedges|wheels?|powder|dogs?|nuggets|tenders|strips|jerky|mince|cheese|sausages?|chips");
/** How a food comes: "Vegan Cheese Slices", "Dairy Free Ice Cream Cones". */
export const FORMS = "shreds|slices?|blocks?|spreads?|sticks?|cubes|crumbles|bars?|pints?|tubs?|alternatives?|twists|rods|styles?|toppings?|sauces?|dips?|dressings?|mix|blends?|substitutes?|replacers?|replacements?|sandwich(?:es)?|cones?|cups?|pops?|bites|wheels?|wedges?|rounds?|logs?|crumbs|bread\\s?crumbs|patt(?:y|ies)|links?|rolls?|strips|nuggets|tenders|cutlets?|fillets?|chunks|jerky|mince|powders?|flour|bread|noodles?|loaf|loaves|buns|sheets|wrappers|batter|chips|pasta(?=\\ssauce)|snacks?";
const FORM = only(FORMS);
const aPart = (behind: string): boolean => { const found = behind.match(PART); return !!found && !allKnown(behind.slice(found[0].length), HEAD, SIZES, BESIDE_IT, FROM); };
const ON_TOP = /\b(?:buttercream|icing|frosting|glaze|ganache|fondant|gravy|casings?|sprinkles|crust|filling|topping|dressing|shell|packaging|rennet|breadcrumbs|oats)\b/i;
const EATEN = new RegExp(`\\b(?:${FOOD}|(?!tamari\\b)(?:${DISH})|croissants?|focaccia|ciabatta|baguettes?|sourdough|loaf|loaves|shortbread|scones?|biscotti|breadsticks|croutons|velvet|donuts?|doughnuts?|pie|pies|tarts?|ravioli|gnocchi|lasagn[ae]|ramen|dumplings|sandwich(?:es)?|burritos?|tacos?|quiche|salads?|toffees?|truffles?|fudge|caramels?|spread|meat|beef|chicken|pork|bacon|ham|sashimi|curry|stew|nougat|dinner|mac|flapjacks?|breakfast|lunch|brunch|hash|bowls?|nachos|wings?|skewers?|kebabs?|gyros?|falafel|shawarma|enchiladas?|quesadillas?|fajitas?|empanadas?|samosas?|pierogi|poke|casserole|risotto|paella|chowder|chili|benedict|omelett?es?|frittata|scramble|meatballs?|turkey|duck|lamb|steaks?|shrimps?|prawns?|salmon|tuna|crab|lobster|fish|tofu|cauliflower|broccoli|kale|spinach|zucchini|eggplant|potato(?:es)?|fries|rice|beans?|lentils?|eggs?)\\b`, "i");
/** Said of an animal it is about what it ate: "Grain Free Beef", "Soy Free Eggs". "GF Beef" is grass fed. */
const ANIMAL = /\b(?:beef|steaks?|lamb|bison|venison|pork|bacon|ham|sausages?|chicken|turkey|poultry|duck|eggs?|meat\w*|jerky|burgers?|whey|butter|collagen|grass|pastured?|finished)\b/i, OF_FEED = /\bgrain|\bsoya?\b|\bcorn\b|\bGF\b/i;
/** Of capsules it is mostly about the shell. */
const PILLS = /\b(?:v-?\s?caps?|caps\w*|gel-?\s?caps?|soft-?\s?gels?|tablets?|pills?|vegetable|veggie)\b/i, GIFT = /\b(?:h(?:im|er)|bf|wife|girlfriend|boyfriend|valentine\S*|anniversary|happy|sku|code)\b/i;

/** "Animal-free" milk protein is milk protein, made by yeast. */
const NO_ANIMAL = /\b(?:animal|cow|lab)[\s-](?:free|grown|made)\b|\bprecision\b/i;

/** Free of the milk of cows, or of the sugar in it. */
export const OTHER_MILK = /\b(?:goat\S*|sheep\S*|buffalo|camel|ghee)\b/i;

/** One way to write it: every dash is a dash, and "Tree-Nut Free" is about tree nuts. */
const flat = (name: string) => name.normalize("NFKC").replace(/[§¤\uE000-\uF8FF]/g, " ").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\btree-(?=nut)/gi, "tree ").replace(/\bshell[\s-]fish\b/gi, "shellfish").replace(/\s+/g, " ").trim();
export const MARKS = /[\uE000-\uE0FF]/g;
/** The promises in it, each of them now a §, or null when one of them is turned round. In `marked` every promise has a sign of its own (the first is \uE000), and what is only said next to it is \uE0FF. */
export function read(name: string): { promises: string[]; rest: string; marked: string } | null {
  const said = flat(name).replace(A_FLAVOUR, "vanilla").replace(A_PHRASE, "bites"), promises: string[] = []; let turned = said.length > 200;
  const marked = said.replace(PROMISE, (words: string, ...more) => {
    const at = more.find((one): one is number => typeof one === "number")!;
    const before = said.slice(0, at);
    // "Real Dairy & Gluten Free Fudge" has milk in it.
    turned ||= TURNED_BEFORE.test(before) || (/^(?!free\b).*(?:&|\/|,|\band\b)/i.test(words) && /[\p{L}\d]\s*$/u.test(before)) || TURNED_AFTER.test(said.slice(at + words.length)) || /\b(gluten|dairy|lactose)\b.*\b\1\b/i.test(words);
    promises.push(words); return ` ${String.fromCharCode(0xe000 + promises.length - 1)} `;
  }).replace(BESIDE, " \uE0FF ");
  return turned || !promises.length ? null : { promises, rest: marked.replace(/[\uE000-\uE0FF]/g, "§").replace(/§[\s§]*§/g, "§"), marked };
}
/** One thing, and the promise stands before it, behind it, or after a brand. */
function ofTheWhole(rest: string): boolean {
  const name = rest.replace(SIZES, " ").replace(WITH_TASTE, " ");
  if (DOUBT.test(name) || /§\s*(?:&|\+|\/|\band\b)\s*(?!§)[\p{L}]/iu.test(name) || /[\p{L}]\s*(?:&|\+|\/|\band)\s*§/iu.test(name)) return false;
  const parts = name.split(/[&+,/|;()[\]]|\s-\s|\band\b/i).map((part) => part.trim()).filter((part) => /[\p{L}\d]/u.test(part)), beside = parts.filter((part) => !part.includes("§") && allKnown(part, BESIDE_IT)), things = parts.filter((part) => !allKnown(part, BESIDE_IT));
  if (things.length > 1 || beside.length > 1 || (beside.length && (name.match(/,/g)?.length ?? 0) > 1)) return false;
  const [before, ...after] = (things[0] ?? "").split("§"), behind = after.join(" ");
  return !after.length || (!aPart(behind) && (!before.trim() || (!ON_TOP.test(behind) && (!EATEN.test(before) || allKnown(behind, BESIDE_IT)))));
}
const OF_AN_OPTION = only("pack|bag|tub|pouch|jar|size|small|medium|large|family|regular\\ssize");
/** The shop sells this kind next to the one that is free of it. */
const OTHER_KIND = /\b(?:non|not|no|un|regular|standard|original|classic|traditional|normal|contains?|with|vegetarian|veggie|wheat|sourdough|rye|spelt|barley|choose|pick)\b/i;

/** "Type: Vegan" is said of the whole product, "Frosting: Vegan" of a part of it. Without a name nobody knows. */
const ofTheProduct = (name: string): boolean => /^\s*(?:(?:choose|select|pick)\s)?(?:(?:your|an?|the)\s)?(?:title|options?|types?|kinds?|diet(?:ary)?(?:\s\w+)?|styles?|variet(?:y|ies)|versions?|variants?|recipes?|flavou?rs?|products?)(?:\s\d)?\s*$/i.test(name);
/** The names of options, as shops write them: "Choose your size", "Flavor 1". */
const optionNamed = (names: string) => new RegExp(`^\\s*(?:(?:choose|select|pick)\\s)?(?:(?:your|an?|the)\\s)?(?:${names})(?:\\s\\d)?\\s*$`, "i");
/** These say nothing of what is in it. The word behind them is still judged by itself. */
const HARMLESS = optionNamed("(?:[\\w-]+\\s)?colou?rs?|scents?|(?:[\\w-]+\\s)?flavou?rs?|tastes?|delivery|shipping|subscription|frequency|purchase\\s\\w+|occasion|expiry(?:\\sdate)?|expiration(?:\\sdate)?|best\\s(?:by|before)|material|shapes?");
/** Only a taste can have the name of a cake without having cake in it. */
export const ofTaste = (name: string): boolean => !name || optionNamed("(?:[\\w-]+\\s)?flavou?rs?|tastes?").test(name) || ofTheProduct(name);
const OF_AMOUNT = optionNamed("(?:[\\w-]+\\s){0,3}(?:size|quantity|qty|count|weight|volume|amount|length|width)s?|number\\sof\\s(?:[\\w-]+\\s?){1,3}|pack(?:age|s)?|servings?|pieces|units?|format|bundles?|slices?"), OF_A_GIFT = optionNamed("gift\\s\\w+"), WRAPPED = only("yes|gift|wrap(?:ped|ping)?|card|paper|box|bag|birthday|christmas"), OF_DIET = optionNamed("diet(?:ary)?(?:\\s\\w+)?|(?:food\\s)?allerg(?:y|ies|ens?)");
/** Bread and the like beside it, also in "Bun flavor" and "Crackers: 4 packs". */
const OF_BREAD = new RegExp(`(?<![\\p{L}\\d])(?:${BAKED}|${dishesWith("wheat")}|rolls?|wraps?|shells?|cones?|dough|pastry|batter|breading)(?![\\p{L}\\d])`, "iu");
const AMOUNTS = only("x{0,3}-?(?:small|large)|x{0,3}[sl]|m|medium|single|double|triple|mini|family|party|jumbo|king|full|half|trial|travel|sampler?|refill|standard|regular|one|two|three|four|six|eight|ten|twelve|dozen|sizes?|packs?|packets?|bags?|tubs?|pouch(?:es)?|jars?|box(?:es)?|cases?|cartons?|bottles?|cans?|sachets?|canister|bucket|bulk|each|servings?|pieces|scoops?|personal|individual|value|economy|of|per|and|inch(?:es)?|in|cm|mm|round|square|thick|thin");
const PRICE = /[+(]*\s*[$€£]\s?\d+(?:[.,]\d+)?\)?/g;
const NO = /^\s*(?:no|none|without|n\/a|0|default\stitle)(?:\s[\p{L}-]+)?\s*$/iu, PLANTS = only("almond|cashew|coconut|oat|soya?|rice|pea|macadamia|hemp"), OF_A_CRUST = only("thin|thick|crispy|plain|standard|regular");
/** What a "Type" or a "Style" can be. Bread and noodles are not here: on a "Gluten Free Turkey Sandwich" the type "Seeded Bread" can be of wheat. */
const OF_A_TYPE = only("shreds|slices?|blocks?|sticks?|cubes|crumbles|bars?|spreads?|bites|strips|chunks|wedges?|powders?|mix|crumbs|ground|whole|rolled|steel[\\s-]cut|quick|instant|plain|standard|regular"), SHAPED = only("penne|fusilli|spaghetti|elbows|macaroni|rotini|rigatoni|linguine|fettuccine|shells"), PASTA = /\bpasta\b/i, OF_GRAIN = /\b(?:white|brown|dark|whole\s?grain|seeded|multi-?\s?seed)\b/i;
/** "6 loaves", and not "large sandwich" or "in a cone", unless the title is of one too. */
const COUNTED = only("shreds|slices?|blocks?|sticks?|cubes|bars?|bites|strips|chunks|wedges?|pints?|cups?|pops?|wheels?|rounds?|logs?|patt(?:y|ies)|links?|fillets?|nuggets|tenders|loaf|loaves");
const withoutTitle = (label: string, title: string): string => { const one = (word: string) => word.toLowerCase().replace(/s$/, ""), its = new Set(title.split(/[^\p{L}]+/u).map(one)); return label.replace(/\p{L}{3,}/gu, (word) => its.has(one(word)) ? " " : word); };
/** "Shape: Penne" on a "Gluten Free Pasta". */
export const isShape = (label: string, title: string): boolean => PASTA.test(title) && allKnown(label, SHAPED, SIZES, BESIDE_IT);
/** What can be of plants: "Topping: Vegan Cheddar". */
const COPIED = only("cheeses?|cheddar|mozzarella|parmesan|feta|sausages?|bacon|ham|chicken|beef|turkey|pepperoni|tofu|tempeh|buttercream|frosting|icing|cream|butter|mayo|ranch|milk|eggs?|crust|tortillas?|wraps?|pita|meatballs?|protein|tuna|salmon|shrimp|frosted|glaze");
/** "Protein: Salmon" on a "Vegan Poke Bowl", "Tortilla: Flour", "Choice: Ahi", "Size: Croissant": then nobody knows what the promise of the name is about. So behind an option stands a word that is known here, or a promise of its own that says as much ("Topping: Vegan Cheddar"), and nothing else. */
function takesAway({ of, label }: Option, promised: readonly string[], title: string): boolean {
  if (OF_DIET.test(of) && NO.test(label)) return true;
  if (NO.test(label)) return false;
  const its = read(label.replace(PRICE, " ")), bread = !OF_A_GIFT.test(of) && OF_BREAD.test(withoutTitle(of, title)), grain = promised.some((one) => /gluten|\bgf\b|wheat|grain/i.test(one));
  if (HARMLESS.test(of) && !bread) return false;
  if (OF_DIET.test(of)) return !its && !allKnown(flat(label).replace(BESIDE, " "), BESIDE_IT);
  if (its && !/[+&/,(]|\b(?:and|or|with|plus)\b/i.test(its.marked) && allKnown(its.marked.replace(MARKS, " "), SIZES, AMOUNTS, BESIDE_IT, FROM, FORM, COPIED)) {
    const said = its.promises.join(" ").toLowerCase();
    if (promised.every((one) => said.includes(one.toLowerCase()) || (/\bvegan\b/.test(said) && /^(?:dairy|milk|lactose|egg|fish|shellfish|meat)\b/i.test(one)))) return false;
  }
  if (bread) return true;
  return !allKnown(OF_AMOUNT.test(of) ? withoutTitle(label, title) : label, SIZES, AMOUNTS, ...(OF_AMOUNT.test(of) ? [COUNTED] : OF_A_GIFT.test(of) ? [WRAPPED] : /\b(?:crust|base)\b/i.test(of) ? [OF_A_CRUST] : ofTheProduct(of) ? [...(grain && OF_GRAIN.test(label) ? [] : [BESIDE_IT, FROM]), OF_A_TYPE, ...(PASTA.test(title) ? [SHAPED] : [])] : [PLANTS]));
}
/** The name of an option is read too: "Egg: 1", "Extra Cheese: Double". Not with "none" behind it, and not "Milk: Oat". */
export const namesFood = ({ of, label }: Option): string => NO.test(label) || allKnown(label, PLANTS) || read(label) ? "" : of;
export type Option = { of: string; label: string };
/** `title`: what it is called. `options`: the kind that is sold here, and what each of them is about when the shop says so. */
export function promisedBy(title: string, options: readonly (string | Option)[]): string {
  const labels = options.map((one) => typeof one === "string" ? one : one.label), named = read(title);
  const out: string[] = named && ofTheWhole(named.rest) && !labels.some((label) => OTHER_KIND.test(flat(label))) ? [...named.promises] : [];
  if (!MANY.test(title)) for (const one of options) { const label = typeof one === "string" ? one : ofTheProduct(one.of) ? one.label : "", found = read(label); if (found && allKnown(found.rest, SIZES, OF_AN_OPTION)) out.push(...found.promises); }
  if (options.some((one) => typeof one !== "string" && takesAway(one, out, title))) return "";
  const whole = out.reduce((words, promise) => words.replace(promise, " "), flat([title, ...labels].join(" ")));
  return out.filter((words) => !(OF_FEED.test(words) && ANIMAL.test(whole)) && !(/^vegan$/i.test(words) && (PILLS.test(whole) || NO_ANIMAL.test(whole))) && !(/^gf$/i.test(words) && GIFT.test(whole)) && !(/dairy|milk/i.test(words) && OTHER_MILK.test(whole))).join(", ");
}
/** The name without what it promises, so that nobody takes "nut" in "nut free" for a nut. */
export const besides = (name: string, promises: string): string => promises ? promises.split(", ").reduce((words, promise) => words.replace(promise, " "), flat(name)) : name;
