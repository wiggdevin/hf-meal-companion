/** What the name of a product promises: "Gluten Free Bagels", or an option that is nothing but the promise, "Vegan".
 *  Only the name counts. A description also speaks of another product, of the icing, of the wrapping, or of what can be made on request.
 *  And a name counts only when it is about one thing: in "Croissants & Gluten Free Muffins" and "Cake with Vegan Frosting" the promise is about a part of it. */
import { allKnown, COUNT, MASS, only, VOLUME } from "@/lib/shopping/known-words";
import { ABOUT_FOOD, FOOD, GRATIS, GROUP, LIST, ONE } from "@/lib/shopping/product-words";

/** GF is also grass fed, a girlfriend and a part number, so it counts only before something to eat, or at the end. */
const PROMISE = new RegExp(`\\b(?:pea)?nut\\s?(?:&|and|,)\\s(?:pea|tree\\s)?nut[\\s-]free\\b${ABOUT_FOOD}|(?:\\b(?:gluten|dairy|lactose)\\s?(?:and|&|/|,)\\s?){0,3}\\b(?:${GROUP}[\\s-]free\\b${GRATIS}|${ONE}[\\s-]free\\b${ABOUT_FOOD})|\\bfree\\s(?:of|from):?\\s${LIST}|\\bvegan\\b|\\bgrain[\\s-]?(?:free|less)\\b|\\bGF\\b(?!-?\\d)${ABOUT_FOOD}`, "giu");
/** Said next to a promise, and no promise of ours: "Keto & Gluten Free Bread". */
const BESIDE = only("(?:zero|no|low)[\\s-](?:added[\\s-])?(?:sugar|carb|fat|salt)|(?:high|low)[\\s-](?:protein|carb|fat|sugar|fib(?:er|re))|(?:certified\\s)?(?:organic|kosher|halal)|natural|non-?\\s?gmo|gmo[\\s-]free|keto|paleo|plant[\\s-]based|certified|100\\s?%");
/** The word before narrows it: "Pine Nut Free", "Cow's Milk Free", "High Gluten Free Local Pickup". Or it turns it round: "Non-Vegan", "6 Vegan". */
const TURNED_BEFORE = /(?:\b(?:non?|not|never|un|anti|ex|nor|neither|zero|faux|fake|isn['’]?t|aren['’]?t|almost|nearly|mostly|partly|partial(?:ly)?|semi|half|some|vital|wheat|high|extra|added|with|pine|cashew|brazil|hazel|wal|pea|pecan|macadamia|ground|tiger|almond|oat|soya?|rice|hemp|coconut|coco|powdered|gmo|duck|hen|quail|caged?|walnut|nutmeg|dried|real|cow['’]?s?|goat['’]?s?|sheep['’]?s?|raw|shell|for|my|h(?:im|er)|bf|one|two|three|four|five|six|eight|ten|twelve|dozen)|(?<![\d.,])\d+)[\s-]*(?:x\s?)?$/iu;
const TURNED_AFTER = /^(?:['’]|[\s-]*\(?-?(?:ish|style|inspired|friendly|like|curious|smith|tears|slayers?|haters?|nightmares?|killers?|jokes?|optional|local|pick-?\s?up|click|p\s?&\s?p|post\w*|next|tote|mug|here|is|days?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|month|recipe|book|girl|boy|test(?:ed)?)\b|\s?[*†])/iu;
/** Words that make a name speak of a choice, of more than one thing, or of a part of it. */
const MANY = /\b(?:box(?:es)?|hampers?|baskets?|bundles?|sets?|kits?|samplers?|assort\w*|variety|varieties|combos?|duo|trio|platters?|boards?|selections?|collections?|gifts?|party|crates?|package|favou?rites|subscriptions?|club|mixed|multi-?\s?packs?|dozen|build|pick|choose|own|feast|banquet)\b/i;
const DOUBT = new RegExp(`${MANY.source}|\\b(?:no|non|not|never|nor|neither|also|too|other|another|range|versions?|opt(?:s|ions?|ional)?|avail\\w*|request|ask|order|swap|upgrade|choice|select|try|see|sold|separate\\w*|if|can|may|might|could|soon|some|most|many|few|half|part(?:ial|ially|ly)?|semi|except|only|unless|regular|classic|original|standard|traditional|normal|vegetarian|veggie|meat|instead|unlike|like|similar|than|vs|versus|or|plus|incl\\w*|inc|with|w|using|contains?|from|in|on|for|of|featuring|topped|dipped|coated|covered|filled|stuffed|drizzled|tired|before|after|until|minus|without|former|cheat|forget|goodbye|bye|screw|sorry|nothing)\\b|n['’]t\\b|[?:✗✘✖❌🚫⛔👎⬜]`, "iu");
/** Tastes, colours and sizes: what stands beside the thing and is no other thing. */
const SAVOURY = "(?:sea\\s)?salt(?:ed)?|rosemary|garlic|herbs?|onion|chives?|pepper|paprika|chilli|chili|vinegar|lemon|lime|ginger|cinnamon|honey|maple", TASTES = `${SAVOURY}|sour\\scream|bbq|smoky|spicy|sweet|lightly|plain|unsalted|chocolate|choc\\schip|chocolate\\schip|cocoa|vanilla|strawberry|(?:blue|rasp|cran|black)?berr(?:y|ies)|orange|apple|banana|mango|cherry|peach|raisin|caramel|brown\\ssugar|mint|pumpkin|spice|white|dark|brown|multi-?\\s?seed|seeded|thin|crispy|crunchy|chewy|soft|mini|large|small|medium|family|sliced|wholegrain|frozen|fresh|value|size|pack|bag|tub|pouch|jar|each|x`;
/** What such a thing is made from, or how it comes. */
const MADE_FROM = "almond|cashew|coconut|oat|soya?|rice|pea|macadamia|hemp|american|greek|smoked|shredded|grated|creamy|whipped|organic|natural|unsweetened";
const SIZES = only(`${MASS}|${VOLUME}|${COUNT}`), BESIDE_IT = only(TASTES), WITH_TASTE = new RegExp(`\\bwith\\s(?:${SAVOURY})(?:(?:\\s(?:and|&)\\s|\\s)(?:${SAVOURY}))*(?=\\s*(?:$|[,;|()§-]))`, "iu");
const A_PHRASE = /\b(?:mac(?:aroni)?\s(?:and|&|n['’]?)\scheese|cookies\s(?:and|&|n['’]?)\scream|(?:pb|peanut butter)\s(?:and|&)\s(?:j|jelly|jam)|(?:cheese|sour cream)\s(?:and|&)\s(?:onion|chives?)|pancake\s(?:and|&)\swaffle|waffle\s(?:and|&)\spancake)\b/gi;
/** What can also be only a part of a dish: "Vegan Sausage Breakfast Sandwich". And what is only put on something: "Red Velvet Vegan Buttercream". */
const A_PART = /^\s*(?:sausages?|eggs?|honey|broth|bacon|ham|chicken|beef|pepperoni|patt(?:y|ies)|meatballs?|(?:(?:mozzarella|cheddar)\s)?cheese|(?:mozzarella|cheddar)(?!\scheese)|mayo(?:nnaise)?|butter|cream(?!\scheese)|cream cheese|burger|rennet|sauce|dressing|bread|bun|roll|dough|crust|base|wrap|tortilla|pasta|noodles?|marshmallows?|sprinkles|bread\s?crumbs|panko|pesto|alfredo|ranch|chorizo|queso|feta|parmesan|ricotta)\s+(?!(?:mix|flour|crumbs|rolls|patt(?:y|ies)|sticks?|slices|spread|sauce|alternative|replacers?|substitutes?|block|shreds|dogs?|nuggets|tenders|strips|jerky|mince|crumbles)\b)[\p{L}]/iu;
const ON_TOP = /\b(?:buttercream|icing|frosting|glaze|ganache|fondant|gravy|casings?|sprinkles|crust|filling|topping|dressing|shell|packaging|rennet|breadcrumbs|oats)\b/i;
const EATEN = new RegExp(`\\b(?:${FOOD}|croissants?|focaccia|ciabatta|baguettes?|sourdough|loaf|loaves|shortbread|scones?|biscotti|breadsticks|croutons|velvet|donuts?|doughnuts?|pie|pies|tarts?|ravioli|gnocchi|lasagn[ae]|ramen|dumplings|sandwich(?:es)?|burritos?|tacos?|quiche|salads?|toffees?|truffles?|fudge|caramels?|spread|meat|beef|chicken|pork|bacon|ham|sashimi|curry|stew|nougat|dinner|mac|flapjacks?|breakfast|lunch|brunch|hash|bowls?|nachos|wings?|skewers?|kebabs?|gyros?|falafel|shawarma|enchiladas?|quesadillas?|fajitas?|empanadas?|samosas?|pierogi|poke|casserole|risotto|paella|chowder|chili|benedict|omelett?es?|frittata|scramble|meatballs?|turkey|duck|lamb|steaks?|shrimps?|prawns?|salmon|tuna|crab|lobster|fish|tofu|cauliflower|broccoli|kale|spinach|zucchini|eggplant|potato(?:es)?|fries|rice|beans?|lentils?|eggs?)\\b`, "i");
/** Said of an animal it is about what it ate: "Grain Free Beef", "Soy Free Eggs". "GF Beef" is grass fed. */
const ANIMAL = /\b(?:beef|steaks?|lamb|bison|venison|pork|bacon|ham|sausages?|chicken|turkey|poultry|duck|eggs?|meat\w*|jerky|burgers?|whey|butter|collagen|grass|pastured?|finished)\b/i, OF_FEED = /\bgrain|\bsoya?\b|\bcorn\b|\bGF\b/i;
/** Of capsules it is mostly about the shell. */
const PILLS = /\b(?:v-?\s?caps?|caps\w*|gel-?\s?caps?|soft-?\s?gels?|tablets?|pills?|vegetable|veggie)\b/i, GIFT = /\b(?:h(?:im|er)|bf|wife|girlfriend|boyfriend|valentine\S*|anniversary|happy|sku|code)\b/i;

/** "Animal-free" milk protein is milk protein, made by yeast. */
const NO_ANIMAL = /\b(?:animal|cow|lab)[\s-](?:free|grown|made)\b|\bprecision\b/i;

/** Free of the milk of cows, or of the sugar in it. */
const OTHER_MILK = /\b(?:goat\S*|sheep\S*|buffalo|camel|ghee)\b/i;

/** One way to write it: every dash is a dash, and "Tree-Nut Free" is about tree nuts. */
const flat = (name: string) => name.normalize("NFKC").replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\btree-(?=nut)/gi, "tree ").replace(/\bshell[\s-]fish\b/gi, "shellfish").replace(/\s+/g, " ").trim();
/** The promises in it, each of them now a §, or null when one of them is turned round. */
function read(name: string): { promises: string[]; rest: string } | null {
  const said = flat(name).replace(A_PHRASE, "bites"), promises: string[] = []; let turned = said.length > 200;
  const rest = said.replace(PROMISE, (words: string, ...more) => {
    const at = more.find((one): one is number => typeof one === "number")!;
    const before = said.slice(0, at);
    // "Real Dairy & Gluten Free Fudge" has milk in it.
    turned ||= TURNED_BEFORE.test(before) || (/^(?!free\b).*(?:&|\/|,|\band\b)/i.test(words) && /[\p{L}\d]\s*$/u.test(before)) || TURNED_AFTER.test(said.slice(at + words.length)) || /\b(gluten|dairy|lactose)\b.*\b\1\b/i.test(words);
    promises.push(words); return " § ";
  }).replace(BESIDE, " § ");
  return turned || !promises.length ? null : { promises, rest: rest.replace(/§[\s§]*§/g, "§") };
}
/** One thing, and the promise stands before it, behind it, or after a brand. */
function ofTheWhole(rest: string): boolean {
  const name = rest.replace(SIZES, " ").replace(WITH_TASTE, " ");
  if (DOUBT.test(name) || /§\s*(?:&|\+|\/|\band\b)\s*(?!§)[\p{L}]/iu.test(name) || /[\p{L}]\s*(?:&|\+|\/|\band)\s*§/iu.test(name)) return false;
  const parts = name.split(/[&+,/|;()[\]]|\s-\s|\band\b/i).map((part) => part.trim()).filter((part) => /[\p{L}\d]/u.test(part)), beside = parts.filter((part) => !part.includes("§") && allKnown(part, BESIDE_IT)), things = parts.filter((part) => !allKnown(part, BESIDE_IT));
  if (things.length > 1 || beside.length > 1 || (beside.length && (name.match(/,/g)?.length ?? 0) > 1)) return false;
  const [before, ...after] = (things[0] ?? "").split("§"), behind = after.join(" ");
  return !after.length || (!A_PART.test(behind) && (!before.trim() || (!ON_TOP.test(behind) && (!EATEN.test(before) || allKnown(behind, BESIDE_IT)))));
}
const OF_AN_OPTION = only("pack|bag|tub|pouch|jar|size|small|medium|large|family|regular\\ssize");
/** The shop sells this kind next to the one that is free of it. */
const OTHER_KIND = /\b(?:non|not|no|un|regular|standard|original|classic|traditional|normal|contains?|with|vegetarian|veggie|wheat|sourdough|rye|spelt|barley|choose|pick)\b/i;

/** "Type: Vegan" is said of the whole product, "Frosting: Vegan" of a part of it. Without a name nobody knows. */
export const ofTheProduct = (name: string): boolean => /^\s*(?:title|options?|types?|kinds?|diet(?:ary)?(?:\s\w+)?|styles?|variet(?:y|ies)|versions?|variants?|recipes?|flavou?rs?|products?)\s*$/i.test(name);
/** "Protein: Salmon" on a "Vegan Poke Bowl", "Frosting: Cream Cheese" on a cake of "Diet: Vegan": then nobody knows what the promise is about. "Crust: Thin" and "Topping: Vegan Cheddar" are fine. */
export const ofAPart = (name: string): boolean => /\b(?:frosting|icing|filling|topping|sauce|dressing|protein|meat|cheese|bun|bread|crust|base|dough|side|add[\s-]?on|extra|dip|milk|spread|glaze|garnish|egg|patty)s?\b/i.test(name);
const NOTHING = only("no|none|without|plain|standard|regular");
/** `title`: what it is called. `options`: the kind that is sold here. `ofAll`: those of them that speak of the whole product. `parts`: those of a part of it. */
export function promisedBy(title: string, options: readonly string[], ofAll: readonly string[] = options, parts: readonly string[] = []): string {
  if (parts.some((part) => !allKnown(part, SIZES, BESIDE_IT, NOTHING) && !read(part))) return "";
  const named = read(title), out: string[] = named && ofTheWhole(named.rest) && !options.some((option) => OTHER_KIND.test(flat(option))) ? named.promises : [];
  if (!MANY.test(title)) for (const option of ofAll) { const found = read(option); if (found && allKnown(found.rest, SIZES, OF_AN_OPTION)) out.push(...found.promises); }
  const whole = out.reduce((words, promise) => words.replace(promise, " "), flat([title, ...options].join(" ")));
  return out.filter((words) => !(OF_FEED.test(words) && ANIMAL.test(whole)) && !(/^vegan$/i.test(words) && (PILLS.test(whole) || NO_ANIMAL.test(whole))) && !(/^gf$/i.test(words) && GIFT.test(whole)) && !(/dairy|milk/i.test(words) && OTHER_MILK.test(whole))).join(", ");
}
/** The name without what it promises, so that nobody takes "nut" in "nut free" for a nut. */
export const besides = (name: string, promises: string): string => promises ? promises.split(", ").reduce((words, promise) => words.replace(promise, " "), flat(name)) : name;

/** Words that name a food only because the product is of that kind: the cheese in "Vegan Cheese" is no milk. `by`: what promises it, `kind`: those words, `left`: what stays of them, `named`: those that count again in a description, because "may contain milk" is a warning. */
const KINDS = ([
  { says: /\bgluten|\bgf\b/i, by: "gluten[\\s-]free|gf", kind: "pretzels?|pitas?|panko|udon|bread\\s?crumbs", left: "bites" }, { says: /\bgluten|\bgf\b/i, by: "gluten[\\s-]free|gf", kind: "soy\\ssauce|teriyaki", left: "soy" },
  { says: /\bvegan\b|\bdairy|\bmilk/i, by: "vegan|(?:dairy|milk)[\\s-]free|plant[\\s-]based", kind: "(?:ice|sour|whipped)[\\s-]?creams?|cream\\scheese|cheeses?|cheesecakes?|buttercream|(?:cookie\\s)?butter|creamers?|yogh?urts?|milkshakes?|mozzarella|cheddar|parmesan|feta|gouda|ricotta|custard", left: "bites", named: "milks?|creams?" },
  { says: /\bvegan\b|\beggs?\b/i, by: "vegan|egg[\\s-]free|plant[\\s-]based", kind: "mayo(?:nnaise)?|aioli|meringues?|omelett?es?", left: "bites", named: "(?:scrambled\\s)?eggs?" },
  { says: /\bvegan\b/i, by: "vegan|plant[\\s-]based", kind: "burgers?|meatballs?|sausages?|jerky|bacon|ham|pepperoni|chorizo|nuggets", left: "bites", named: "beef|chicken|turkey|pork|fish|tuna|salmon|shrimps?|crab|honey" },
] as const).map((one) => {
  // Only a taste, or what it is made of, can stand between: in "Vegan Pesto Salmon Bowl" the salmon is salmon.
  const words = `(?:${one.kind}${"named" in one ? `|${one.named}` : ""})`, run = `${words}(?:\\s${words})*`, between = `(?:(?:${TASTES}|${MADE_FROM})[\\s,]+){0,5}?`;
  return { ...one, behind: new RegExp(`(§[\\s,]*${between})(${run})(?![\\p{L}\\d])`, "giu"), before: new RegExp(`(?<![\\p{L}\\d])(?<!\\breal\\s)(${run})(?=[\\s,(|-]*§)`, "giu"), its: only(one.kind),
    said: new RegExp(`(?<!\\b(?:non|not|no)[\\s-])(?<![\\p{L}\\d])(?:${one.by})\\s${between}${run}(?![\\p{L}\\d])`, "giu") };
});
/** A sentence with one of these can be a warning, or about another product. */
const NOT_OURS = /\b(?:contain\w*|traces?|ingredients?|facilit\w*|baker\w*|kitchens?|factory|equipment|plant(?![\s-]based)|process\w*|handles?|shared|also|other|regular|real|normal|classic|original|next|uses?|lactose)\b/i;
/** It is the thing itself: "Vegan Cheese Slices", and not "Vegan Butter Cookies". */
const A_FORM = only("shreds|slices?|blocks?|spread|sticks?|cubes|crumbles|bars?|pints?|tubs?|alternative|twists|rods");
/** `name`: what is left of a name with its own promise, for the food rules. `own`: the words of its kind that went, when they say what the whole thing is. */
export function ofItsKind(name: string, promises: string): { name: string; own: string[] } {
  const found = promises ? read(name) : null; if (!found) return { name: besides(name, promises), own: [] };
  let left = found.rest; const own = new Set<string>();
  for (const kind of KINDS) if (kind.says.test(promises)) {
    const gone = (words: string, at: number, all: string) => {
      if (allKnown(all.slice(at + words.length).split(/[,(|§]|\s-\s/)[0], SIZES, BESIDE_IT, A_FORM)) for (const word of words.match(kind.its) ?? []) own.add(word.toLowerCase().replace("mayonnaise", "mayo"));
      return ` ${kind.left} `;
    };
    left = left.replace(kind.behind, (_all, start: string, words: string, at: number, all: string) => start + gone(words, at + start.length, all)).replace(kind.before, (words: string, _one, at: number, all: string) => gone(words, at, all));
  }
  return { name: left.replace(/§/g, " ").replace(/\s+/g, " ").trim(), own: [...own] };
}
/** The flavour of a vegan cheese: "Cheddar". On a vegan burger the cheddar is a cheese, so the title has to be of the same kind. */
export const flavourOfKind = (flavour: string, own: readonly string[]): string =>
  KINDS.reduce((words, kind) => own.some((word) => allKnown(word, kind.its)) ? words.replace(kind.its, kind.left) : words, flavour);
/** The same in a description: "our vegan cheese", and the words that went from the name, where nothing is warned of. */
export function ofItsKindIn(text: string, own: readonly string[], promises: string): string {
  if (!promises) return text;
  const said = KINDS.reduce((words, kind) => kind.says.test(promises) ? words.replace(kind.said, ` ${kind.left} `) : words, text);
  if (!own.length) return said;
  const its = only(own.map((word) => `${word.replace(/\s+/g, "\\s")}${word === "mayo" ? "(?:nnaise)?" : "s?"}`).join("|"));
  return said.split(/(?<=[.!?;•|])\s+/).map((one) => NOT_OURS.test(one) ? one : one.replace(its, "bites")).join(" ");
}
