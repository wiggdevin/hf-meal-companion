/** Words that name a food only because the product is of that kind: the cheese in "Vegan Cheese" is no milk, and the soy sauce in "Gluten Free Soy Sauce" no wheat.
 *  In a name only the words right next to the promise go, and only when all that follows is known here: in "Vegan Curry High Protein Salmon Bowl" the salmon is fish. */
import { BAKED, BRANDS, dishesWith, foodsIn } from "@/lib/shopping/dishes";
import { allKnown, only } from "@/lib/shopping/known-words";
import { added, BESIDE_IT, besides, FORMS, FROM, isShape, MADE_FROM, MARKS, namesFood, ofTaste, type Option, OTHER_MILK, read, SIZES, TASTES, WITH_TASTE, without } from "@/lib/shopping/name-claims";
import { textOf } from "@/lib/shopping/product-words";
import { withoutSuggestions, withWheat } from "@/lib/shopping/serving";
import { breadsOf, isMeal, OF_IT } from "@/lib/shopping/what-it-is";

/** `food`: what the promise is about, `by`: what promises it, `kind`: the words, `left`: what stays of them, `named`: those that count again in a description, because "may contain milk" is a warning. */
const FREE_OF = (what: string) => `vegan|${what}[\\s-]free|plant[\\s-]based`;
const KINDS = ([
  { food: "wheat", says: /\bgluten|\bgf\b/i, by: "(?:gluten|wheat)[\\s-]free|gf", kind: `pretzels?|pitas?|panko|udon|bread\\s?crumbs|flour|${BAKED}|${dishesWith("wheat")}`, left: "bites" }, { food: "wheat", says: /\bgluten|\bgf\b/i, by: "gluten[\\s-]free|gf", kind: "(?:tamari\\s)?soy\\ssauce", left: "soybean" },
  { food: "milk", says: /\bvegan\b|\bdairy|\bmilk/i, by: FREE_OF("(?:dairy|milk)"), kind: `(?:ice|sour|whipped)[\\s-]?creams?|cream\\scheese|cheeses?|cheesecakes?|buttercream|(?:cookie\\s)?butter|creamers?|yogh?urts?|milkshakes?|mozzarella|cheddar|parmesan|feta|gouda|ricotta|custard|${dishesWith("milk")}`, left: "bites", named: "(?:butter)?milks?|creams?" },
  { food: "egg", says: /\bvegan\b|\beggs?\b/i, by: FREE_OF("egg"), kind: `mayo(?:nnaise)?|aioli|${dishesWith("egg")}`, left: "bites", named: "(?:scrambled\\s)?eggs?" },
  { food: "fish", says: /\bvegan\b/i, by: "vegan|plant[\\s-]based", kind: "broth|sauce|mince|burgers?|cakes?|rolls?|sticks?|fillets?|meatballs?|sausages?|jerky|bacon|ham|pepperoni|chorizo|nuggets", left: "bites", named: `oysters?|beef|chicken|turkey|pork|fish|tuna|salmon|shrimps?|crab|honey|bolognese|bulgogi|reuben|gyros?|bone\\sbroth|birria|al\\spastor|tonkotsu|blt|collagen\\s(?:peptides|powder|protein|creamer)|${dishesWith("fish")}|${dishesWith("shrimp")}` },
  { food: "almond", says: /\bnuts?\b/i, by: "nut[\\s-]free", kind: dishesWith("almond"), left: "bites" }, { food: "peanut", says: /\bpeanuts?\b|(?<!\btree\s)\bnuts?\b/i, by: "(?<!tree\\s)(?:pea)?nut[\\s-]free", kind: dishesWith("peanut"), left: "bites" },
  { food: "soy", says: /\bsoya?\b/i, by: "soya?[\\s-]free", kind: `soy\\ssauce|miso|tofu|${dishesWith("soy")}`, left: "bites" }, { food: "sesame", says: /\bsesame\b/i, by: "sesame[\\s-]free", kind: dishesWith("sesame"), left: "bites" },
]).map((one) => {
  // At most five words of the kind in a row: "cake flour" is one word here and also two, and each repeat of it doubles the work.
  // "Beef burger" and "butter cream cheese" end with a word of the kind, or it is one word: in "vegan caesar salad egg" the egg is one more thing.
  const named = one.named ? `|${one.named}` : "", taste = `${TASTES}|${MADE_FROM}${/gluten/.test(one.by) ? "|protein|beef|chicken|turkey|pork|ham|bacon|pepperoni|sausages?|cheese|mozzarella|cheddar|butter|eggs?" : ""}`;
  const last = one.named ? `(?:(?:${one.named})\\s){0,3}?(?:${one.kind})` : `(?:${one.kind})`, run = `(?:${last}(?:\\s${last}){0,4}${named})`;
  return { ...one, its: only(one.kind), any: only(`${one.kind}${named}`),
    // § is a promise about this food, ¤ another one, or "high protein". Between it and the word stands only a taste, or what it is made of. Not "protein": in "Vegan Protein Milk Chocolate" the protein is vegan.
    behind: new RegExp(`(§[\\s,]*(?:(?:${taste}|¤)[\\s,]+){0,5}?)(${run})(?![\\p{L}\\d])`, "giu"), before: new RegExp(`(?<![\\p{L}\\d])(?<!\\breal\\s)(${run})(?=(?:\\s(?:${FORMS})){0,4}[\\s,(|¤-]*§)`, "giu"),
    said: new RegExp(`((?<![\\p{L}\\d-])(?:${one.by})\\s(?:(?:${taste})(?:\\s|(?<=soft|chewy|crispy|crunchy|thin|light|sweet|spicy|smoky|creamy|fresh),\\s)){0,5}?)(${last}(?:\\s${last}){0,4})(?![\\p{L}\\d])${one.named ? `|((?<![\\p{L}\\d-])(?:${one.by})\\s)(${one.named})(?![\\p{L}\\d])` : ""}`, "giu") };
});
/** What stays of these words when only this is promised: a "gluten free brioche bun" has milk and egg in it. */
function leftOf(words: string, kind: (typeof KINDS)[number], promised: string): string {
  const free = KINDS.filter(({ says }) => says.test(promised)).flatMap(({ food }) => food === "fish" ? ["fish", "shrimp"] : [food]);
  return ` ${[kind.left, ...new Set(foodsIn(words).filter((food) => !free.includes(food) && KINDS.some((one) => one.food === food || (food === "shrimp" && one.food === "fish"))))].map((food) => food === "soy" ? "soybean" : food).join(" ")} `;
}
const FORM = only(FORMS), BAKES = only(`${BAKED}|${dishesWith("wheat")}|pretzels?|pitas?|udon|panko`), BEHIND_IT = new RegExp(`^${OF_IT}`, "iu");
/** "You'd never know it's gluten free", "not just dairy free", "our other gluten free treats", "looking for a vegan cookie?": the promise of the name, said once more. */
const IT_IS_NOT = "(?:gluten|wheat(?:\\s(?:flour|starch))?|dairy|(?:cow['’]?s?\\s)?milk(?:\\sprotein)?|lactose|casein|whey|(?:real\\s)?(?:butter|cheese|cream|parmesan|mozzarella|cheddar)|eggs?(?:\\swhites|\\syolks)?|peanuts?(?:\\sbutter)?|(?:tree|pine)\\snuts?|nuts?|hazelnuts?|almonds?|cashews?|soya?(?:\\s?beans?)?(?:\\s(?:oil|lecithin|flour|sauce|protein))?|sesame|fish(?:\\ssauce)?|shellfish|shrimps?(?:\\spaste)?|oysters?|anchov(?:y|ies)|honey|meat|pork|beef|chicken|duck(?:\\sfeathers)?|fur|lanolin|gelatine?|cows?|animals?|bread\\s?crumbs|croutons?|panko|breading|batter|(?:barley\\s)?malt(?:\\svinegar|\\sflavou?ring)?|barley|rye)";
const NO_SUCH = "(?:allergic\\sto|without|no|never|not|minus|zero|0\\s?%|none\\sof|rather\\sthan|instead\\sof|in\\splace\\sof|ditch|skip|goodbye\\sto|bye\\sto|test\\w*\\s(?:[\\w'’]+\\s){0,3}?for|(?:ca|do|does)n['’]t\\s(?:\\w+\\s)?(?:have|eat|tolerate|allow|do|handle|process|use)|cannot\\s(?:have|eat|tolerate)|never\\s(?:seen|used?|handled?s?|processe?s?|had|(?:bak\\w+|made|mixed|processed|prepared|fried|cooked)\\swith)|ppm\\s(?:or\\sless\\s)?(?:of)?)";
/** Said to who orders, and then it is in there: "Skip the cheese if you avoid dairy", "Don't eat eggs? Tell us". */
const ORDER = "(?:tell|ask|let\\s(?:us|me)|leave|note|hold|swap|skip|ditch|omit|remove|replace|choose|pick(?!\\s(?:this|these)\\b)|select|go\\sfor|opt\\sfor|request|message|e-?mail|call|contact|order\\s(?:\\w+\\s)?without)\\b";
const TO_YOU = new RegExp(`\\b(?:skip|ditch|leave|hold|omit|remove)\\b[^.]*\\b(?:if|when|unless|for|to\\s(?:make|keep))\\b|\\bif\\b[^.]*\\b${ORDER}|\\b(?:skip|ditch)\\b[^.]*\\bsave\\b|\\b(?:on|by|upon)\\srequest\\b|\\bask\\sfor\\b|(?<!\\b(?:delicious|great|good|tasty|perfect|enjoy|lovely)\\s(?!with\\sor\\swithout\\sthe\\b))\\bwith\\sor\\swithout\\b|\\b(?:order\\s(?:\\w+\\s){0,3}|can\\s(?:also\\s)?get\\s(?:it|this|them|these|one|yours)\\s|can\\s(?:also\\s)?have\\s(?:it|this|them|these|one|yours)\\s(?=without\\sthe\\b))without\\b`, "i"), TELL_US = new RegExp(`^\\W*(?:(?:please|just|simply|then)\\s)*${ORDER}|^\\W*we(?:\\s(?:can|will|could)|'ll|\\sare\\shappy\\sto)\\s(?:\\w+\\s)?(?:make|swap|hold|leave|remove|replace|skip|do)\\b`, "i");
const toYou = (one: string, next = ""): boolean => TO_YOU.test(one) || (one.endsWith("?") && TELL_US.test(next));
/** With the promise of the name: "no detectable gluten", "without a single egg", "aquafaba, not egg whites", "tested for gluten", "gluten has never been in our kitchen". */
const NOT_THERE = new RegExp(`(?<!\\b(?:never|not)\\s(?:\\w+\\s){0,2})\\b${NO_SUCH}\\s(?:(?:any|an?|the|single|drop|of|raw|real|use|used|from|need|for|added|extra|animal|traditional|detectable)\\s){0,4}?${IT_IS_NOT}(?:(?:,\\s(?:and\\s|or\\s|no\\s)?|\\s(?:and|or|nor)\\s(?:no\\s)?)${IT_IS_NOT})*\\b(?![\\s-](?:free|chocolate|substitute|replacer|alternative))|(?<=^\\W{0,9})${IT_IS_NOT}(?:\\s(?:and|or)\\s${IT_IS_NOT})*\\s(?:(?:has|have|is|are)\\s)?never\\s(?:been|allowed|enters?|permitted|used)\\b|\\b${IT_IS_NOT}\\s(?:intoleran\\w+|sensitiv\\w+|allerg\\w+)(?:\\s(?:and|or)\\s(?:intoleran\\w+|sensitiv\\w+|allerg\\w+))?|\\b(?:cheddar|parmesan|mozzarella|feta|cheese|cream)-style\\b`, "gi");
/** "Tastes like peanut butter", "sizzles just like pork sausage": with the promise of the name it is only like it. */
const IS_LIKE = new RegExp(`\\b(?:tastes?|melts?|spreads?|bakes?|looks?|feels?|stretch(?:es)?|scoops?|whips?|cooks?|smells?|froths?|steams?|foams?|sizzles?|scrambles?|slices?|shreds?|crumbles?|fries|works?|behaves?)(?:\\s(?:and|&)\\s\\w+)?\\s(?:(?:just|much|exactly|a\\slot)\\s)?like\\s(?:(?:an?|the|real|whole|dairy|regular|classic|cow['’]s)\\s)?${IT_IS_NOT}(?:\\s(?:sausages?|burgers?|butter|milk|cheese))?(?![\\p{L}\\d])`, "giu");
/** What it is like: "the crunch you remember from classic pretzels", "all the umami of traditional fish sauce". Not "made from real butter". */
const LIKE_THE_OLD = /\b(?:(?:than|(?<=\b(?:tastes?|melts?|spreads?|bakes?|looks?|feels?|stretch(?:es)?|scoops?|whips?|cooks?|smells?|works?|behaves?|performs?|toasts?|fries|holds?(?:\s\w+)?|just|much|exactly|a\slot|more|soft|light|fluffy|crunchy|crispy|chewy|creamy|smooth|rich|thick|moist|airy|flaky|tender|stretchy|melty|tangy|sweet|good|great|tasty|delicious)\s)like|(?<!\b(?:well|such|comes?|served|sold|known|same)\s)as)\s(?:(?:any|the|your|an?|other)\s)?(?:classic|regular|traditional|normal|real|ordinary|conventional|whole)|(?<=\b(?:tastes?|flavou?rs?|crunch|umami|tang|textures?|bite|chew|richness|creaminess|feel|smell|aroma|look|joy|comfort|(?:know|remember|love|expect|miss|want|get))\s)(?:from|of)\s(?:(?:any|the|your|an?)\s)?(?:classic|regular|traditional|normal|ordinary|conventional))\s(?:wheat\s|fish\s|soy\s|cow['’]?s\s|dairy\s)?\p{L}+(?:\s(?:pasta|bread|cheese|milk|butter|flour|sauce)\b)?/giu;
const ONCE_MORE = /\bno\s(?:eggs?|milk|butter|dairy|cheese|cream)\s(?:is\s|are\s)?(?:needed|required|necessary)\b|\b(?:(?:you['’]?(?:d|ll)?|no\sone|nobody|they)\s(?:would\s|will\s)?(?:never|not|can['’]?t|won['’]?t|wouldn['’]?t)?\s?(?:even\s)?(?:know|believe|guess|tell|notice|realise|realize)|hard\sto\sbelieve|(?:is|are|isn['’]?t|aren['’]?t)\s?(?:not\s)?(?:just|only|merely|simply)|not\s(?:just|only|merely|simply|your\s(?:average|usual|typical))|looking\sfor|(?:our|more|the)\sother|(?<!\bif\s(?:\w+\s){0,2})(?:want|need|prefer)|non[\s-])[\s-]*(?:(?:that|it|it['’]s|they|they['’]re|these|this|is|are|an?|some|the|our|good|great|really|actually)\s){0,4}(?:vegan|gf|(?:gluten|dairy|milk|egg|nut|soya?|wheat|lactose)[\s-]free)(?:\s(?:and|&)\s(?:vegan|(?:gluten|dairy|milk|egg|nut|soya?)[\s-]free))*\b/gi;
/** "You won't miss the wheat", and cream of nuts: with the promise of the name there is no milk in "cashew cream". */
const NOT_MISSED = /(?:n['’]t|\bnever|\bnot)\s(?:even\s)?miss\s(?:the\s|any\s)?(?:real\s)?(?:wheat|gluten|dairy|milk|cheese|butter|eggs?|cream|meat|fish)\b/gi, OF_NUTS = /\b(cashew|coconut|almond|oat|soya?|macadamia|plant(?:[\s-]based)?)(?:[\s-](?:milk|based|cream))?\s(?:(?:whipped|sour|ice|cream)\s)?(?:creams?|creme|butters?|cheeses?|yogh?urts?|custard|milks?|ricotta|mozzarella|parmesan|cheddar|feta|caramel|ghee|b[eé]chamel|alfredo|kefir|queso|ranch|caesar|korma|cheesecakes?|gelato)\b(?!\s(?:milk|cheese|cream|butter)\b)/gi, A_TASTE = /\b(?:buttery|cheesy|milky|eggy)\b/gi;
/** Grain without gluten, on a name that says "gluten free". */
const OF_PLANTS = /\b(?!corn\sbread)(rice|corn|maize|zucchini|courgettes?|shirataki|konjac|kelp|glass|cellophane|mung\sbean|sweet\spotato|cassava|yuca|chickpea|lentil|almond\sflour|coconut\sflour|cauliflower|hearts\sof\spalm|quinoa)\s(?:flour\s)?(?:noodles?|vermicelli|pasta|tortillas?|crackers?|cakes?|crusts?|wraps?|breads?|spaghetti|penne|fusilli)\b(?!\s(?:mix|batter))|\bspaghetti(?=\ssquash\b)/gi;
/** `name`: what is left of a name with its own promise, for the food rules. `own`: the words of its kind that went. */
export function ofItsKind(name: string, promises: string): { name: string; own: string[] } {
  const found = promises ? read(name) : null; if (!found) return { name: besides(name, promises), own: [] };
  const own = new Set<string>(), marks = found.marked.match(MARKS) ?? []; let left = found.marked;
  // "Vegan Buttery Popcorn" has only the taste.
  if (/\bvegan\b|\bdairy|\bmilk/i.test(promises)) left = left.replace(/(?<=[\uE000-\uE0FE].*)\b(?:buttery|cheesy|milky|eggy)\s/gi, "");
  for (const kind of KINDS) {
    const text = left.replace(MARKS, (mark) => kind.says.test(found.promises[mark.charCodeAt(0) - 0xe000] ?? "") ? "§" : "¤");
    const gone = (words: string, at: number, all: string) => {
      const next = all.slice(at + words.length).split(/[,(|]|\s-\s/)[0].replace(WITH_TASTE, " ").replace(/[§¤]/g, " ");
      if (!allKnown(next, SIZES, BESIDE_IT, FROM, FORM)) return words;
      if (kind.food !== "wheat" || !BEHIND_IT.test(all.slice(at + words.length))) for (const word of words.match(kind.its) ?? []) own.add(word.toLowerCase().replace("mayonnaise", "mayo"));
      return leftOf(words, kind, found.promises.join(", "));
    };
    let at = 0;
    left = text.replace(kind.behind, (_all, start: string, words: string, from: number, all: string) => start + gone(words, from + start.length, all)).replace(kind.before, (words: string, _one, from: number, all: string) => gone(words, from, all)).replace(/[§¤]/g, () => marks[at++]);
  }
  return { name: left.replace(MARKS, " ").replace(/\s+/g, " ").trim(), own: [...own] };
}
/** What they look for is only a question: every product that comes back is judged by itself. So here a promise goes for all of it. */
export function lookedFor(query: string, promises: string): string {
  const found = OTHER_MILK.test(query) ? null : read(query); if (!found) return besides(query, promises);
  return KINDS.reduce((words, kind) => found.promises.some((one) => kind.says.test(one)) ? words.replace(kind.any, ` ${kind.left} `) : words, found.marked).replace(MARKS, (mark) => { const said = found.promises[mark.charCodeAt(0) - 0xe000]; return !said || promises.includes(said) ? " " : said; }).replace(/\s+/g, " ").trim();
}
/** Tastes of something without milk or wheat, when the whole flavour is one: "White Chocolate Raspberry", "Cookies & Cream", "Banana Bread". */
const SWEET_TASTES = only("(?:cookies|strawberr(?:y|ies)|peach(?:es)?|vanilla|orange|banana|caramel|chocolate|coconut)\\s(?:(?:and|&|n['’]?)\\s)?cream|cheesecake|white\\schocolate|milk\\schocolate|dulce\\sde\\sleche|tres\\sleches|butterscotch|butter\\specan|cinnamon\\s(?:rolls?|toast|buns?)|(?:birthday|carrot|red\\svelvet|lemon|pound|funnel|vanilla|chocolate)\\scake|(?:(?:oatmeal|sugar|ginger|chocolate\\schip|peanut\\sbutter)\\s)?cookies?(?:\\sdough)?|banana\\sbread|french\\stoast|(?:blueberry|chocolate)\\smuffin|pancakes?|waffles?|brownies?|maple|syrup|salted|pizza|pretzel|pecan|peanut\\sbutter|raspberry|blueberry|swirl|crunch"), BRAND = only(BRANDS);
/** The words of its own kind go: on "Vegan Cheese" the flavour "Cheddar" is one too. On a vegan burger the cheddar is a cheese, and garlic bread is no pasta. */
const withoutOwn = (words: string, own: readonly string[]): string => { const baked = breadsOf(own.join(", ")); return KINDS.reduce((left, kind) => own.some((word) => allKnown(word, kind.its)) ? left.replace(kind.its, (word) => allKnown(word, BRAND) || (kind.food === "wheat" && allKnown(word, BAKES) && !baked.has(word.toLowerCase().replace(/s$/, ""))) ? word : kind.left) : left, words); };
/** An option for the food rules: what is behind it, and its name when that is a food too. */
export function optionOfKind(option: Option, own: readonly string[], promises: string, title: string): string[] {
  const { name } = ofItsKind(option.label, promises), beside = (words: string) => OF_GLUTEN.test(promises) && !isShape(name, title) ? withWheat(words) : words;
  const label = ofTaste(option.of) && !isMeal(title) && allKnown(name, SWEET_TASTES, BESIDE_IT) ? name.replace(/\b(?:butter(?!\specan)|cream|milk|cheesecake|leches?|white\schocolate|dulce\sde|french\stoast)\b/gi, " ").replace(/\bbutter\specan\b/gi, "pecan") : beside(withoutOwn(name, own));
  return [without(option) ? "" : label, added(option, besides(title, promises)) || withoutOwn(namesFood(option), own)];
}
const OF_GLUTEN = /\bgluten|\bgf\b/i;

/** "Our vegan cheese" in a description. Not in "we have no vegan cheese", "upgrade to vegan cheese" and "vegan cheese on request". */
const DENIED = /\b(?:not|never|no|non|without|unless|except|instead|ask|isn|aren|nobody|upgrade|swap|sold|optional|available|request|hold|better|extra|out\sof|fridays?|can\s(?:be\s)?(?:make|made|order(?:ed)?))\b|n['’]t\b/i;
/** In these too, unless the product is of that kind: "add our vegan cheese to your pizza" is said of a vegan cheese. */
const BESIDES_IT = /\b(?:add|sub(?:stitute)?|if|tell|switch|choose)\b/i;
/** What can stand before the thing that a sentence is about: "The creamiest ice cream", "Crunchy pretzels". It needs one of these, because "Butter, salt" is a list. */
const ITS = `(?:an?|the|our|this|these|your|vegan|(?:dairy|gluten|egg|milk)[\\s-]free|plant[\\s-]based|delicious|tasty|tastiest|best|rich|smooth|thick|aged|melty|stretchy|artisan|gourmet|handmade|creamiest|perfect|ultimate|premium|light|fluffy|tamari|twisted|cultured|finally|all[\\s-]purpose|${TASTES}|${MADE_FROM})`;
/** "Melts like cheese", and not "toppings like ice cream". */
const LIKE = "(?:tastes?|melts?|spreads?|bakes?|looks?|feels?|stretch(?:es)?|scoops?|whips?|cooks?|smells?|just|much|exactly)\\slike";
/** In a sentence with one of these it can be a warning, or another product. */
const NOT_OURS = /%|\b(?:contain\w*|traces?|ingredients?|facilit\w*|baker\w*|kitchens?|creamer(?:y|ies)|factory|rooms?|lines?|equipment|plant(?![\s-]based)|process\w*|handle[sd]?|shared?|sharing|same|also|too|other|regular|real|normal|classic|original|next|uses?|used|lactose|where|we|us|half|not|never|cannot|may|might|contact|here|cut|stored|kept|present|around|touch\w*|cows?|goats?|slicers?|scoops?|staff|herds?|farms?|vegetarian|rennet|clarified|churned|shops?|ask|beer)\b|n['’]t\b/i;
/** The same in a description: "our vegan cheese", and the words that went from the name, where the sentence is about this product, or says what it is like. */
export function ofItsKindIn(text: string, named: readonly string[], promises: string, title: string): string {
  const own = /\btamari\b/i.test(title) ? [...named, "soy sauce"] : named;
  if (!promises) return withoutSuggestions(textOf(text), title);
  const words = own.map((word) => `${word.replace(/\s+/g, "\\s")}${word === "mayo" ? "(?:nnaise)?" : "s?"}`).join("|");
  const its = new RegExp(`(^\\W*(?:${ITS}[\\s,]+){1,6}?|\\b(?:this|these|${LIKE})\\s(?:${ITS}\\s){0,3}?)(?:${words})(?![\\p{L}\\d]|\\s*[:(]|\\s*,(?!\\s(?:made|that|which|now|perfect|ideal|great)\\b))`, "giu");
  const baked = breadsOf(title), mine = (words: string) => baked.has(words.toLowerCase().replace(/s$/, "")) || own.some((word) => word === words.toLowerCase());
  return textOf(text).split(/(?<=[.!?;•|])\s+/).map((one, at, all) => withoutSuggestions((toYou(one, all[at + 1]) ? one.replace(ONCE_MORE, " ").replace(/\b(?:no|without|zero)\s/gi, "with ") : one.replace(ONCE_MORE, " ").replace(NOT_THERE, " ")).replace(IS_LIKE, " ").replace(LIKE_THE_OLD, " ").replace(/\s+/g, " "), title).replace(NOT_MISSED, " ")).map((words) => {
    const milk = /\bvegan\b|\bdairy|\bmilk/i.test(promises) ? words.replace(OF_NUTS, "$1").replace(A_TASTE, " ") : words, one = OF_GLUTEN.test(promises) ? milk.replace(OF_PLANTS, (_all, plant?: string) => plant ?? "squash") : milk;
    const said = DENIED.test(one) ? one : KINDS.reduce((left, kind) => kind.says.test(promises) && (!BESIDES_IT.test(one) || own.some((word) => allKnown(word, kind.its))) ? left.replace(kind.said, (_all, start?: string, words?: string, by?: string, food?: string) => start ? start + leftOf(words!, kind, mine(words!) ? promises : start) : by + leftOf(food!, kind, by!)) : left, one);
    // "Each box has 12 cookies": bread and the like count only beside a product, so in its own text they go everywhere.
    const left = !own.length || NOT_OURS.test(one) ? said : said.replace(its, "$1bites").replace(BAKES, (word) => baked.has(word.toLowerCase().replace(/s$/, "")) ? "bites" : word);
    return OF_GLUTEN.test(promises) && !own.includes("flour") ? withWheat(left, baked) : left;
  }).join(" ");
}
