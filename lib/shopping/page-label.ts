/** What the page of a product says itself, for the products that their name alone does not clear. Many shops write "gluten free" only on the page, and long pages speak of bread and cheese that are not in it.
 *  So nothing here clears a product: it only decides whether to leave it out, or to show it as "Not verified". Left out is what the list of ingredients, "contains" or a warning of the shop names. */
import { textNames } from "@/lib/policy/allergens";
import { BAKED, foodsIn } from "@/lib/shopping/dishes";
import { LEFT_OPEN, type OpenFood } from "@/lib/shopping/known-words";
import { textOf, withFoods } from "@/lib/shopping/product-words";

const ALL = LEFT_OPEN.map(({ food }) => food);
const KEY: Record<OpenFood, string> = { wheat: "gluten", milk: "dairy", egg: "egg", fish: "fish", shrimp: "shellfish", almond: "tree-nut", peanut: "peanut", soy: "soy", sesame: "sesame" };

/* What it is free of. */
const NUTS = "almonds?|cashews?|walnuts?|pecans?|hazelnuts?|pistachios?|macadamias?|coconuts?";
const ONE = `(?:gluten|wheat|barley|rye|grains?|dairy|milk|lactose|casein|whey|eggs?|tree[\\s-]?nuts?|nuts?|pea\\s?nuts?|${NUTS}|soya?(?:[\\s-]?beans?)?|sesame(?:\\sseeds?)?|seeds?|(?:shell|crustacean\\sshell)?fish|crustaceans?|mollus[ck]s?|mustard|celery|lupin|canola|(?:canola|seed|palm|soybean|sunflower)\\soils?|cereals\\scontaining\\sgluten|corn|maize|yeast|sul(?:ph|f)ites|sugars?|gmo'?s?|oils?|cholesterol|preservatives|additives|fillers|colou?rs?|colou?rings?|flavou?rs?|flavou?rings?|sweeteners|gums?|meat|gelatine?|animal\\s(?:products|ingredients|by-?products)|legumes|salt|starch(?:es)?|cinnamon|honey|caffeine|binders|(?:food\\s)?dyes|soy\\slecithin)`;
const KIND = "(?:(?:any|(?:an?\\s)?(?:single\\s)?traces?\\sof|added|all|the|artificial|refined|other|major|common|regular|natural|synthetic|cow'?s)\\s){0,3}";
const JOINS = "(?:,?\\s?(?:&|\\+|/)\\s?|-?,?\\s(?:and|or|nor|and/or)\\s|,\\s?)", LIST = `${KIND}${ONE}\\*?(?:${JOINS}${KIND}${ONE}\\*?)*`;
const ALLERGENS = "(?:(?:ingredients\\sfrom|all|the|of|any|following|top|major|common|main|big|most|eu|fda|u\\.?s\\.?|food|\\d+|eight|nine|ten|fourteen)[\\s-]){0,7}(?:allergens?|allergies)";
/** "Peanut- and tree nut-free", "gluten & dairy free", but of "contains milk, gluten free" only the gluten. */
const X_FREE = new RegExp(`\\b(?:${ONE}(?:,\\s${ONE}){0,14}(?:-?,?\\s(?:and|&|or)\\s|\\s?[&/+]\\s?))?${ONE}[\\s-]{0,2}free\\b(?![\\s-](?:range|roaming|run)\\b)|\\b(?:top[\\s-]\\w+[\\s-]|allergens?[\\s-])(?:allergens?[\\s-])?free\\b|\\ballergens?\\s?:\\s?none\\b`, "gi");
const OF_ALL = `${ALLERGENS}(?:(?:\\s?[:(,–-]\\s?(?:including\\s|like\\s|such\\sas\\s)?|\\sincluding\\s|\\s)${LIST})?`, FREE_OF = new RegExp(`\\bfree\\s(?:of|from)\\b:?\\s(?:${OF_ALL}|${LIST})`, "gi");
const NONE_OF = new RegExp(`\\b(?:no:?|without|zero|0\\s?%?|never\\s(?:any|contains?|uses?)|contains?\\s(?:no|zero|0\\s?%?)|(?:do(?:es)?|did)(?:\\snot|n't)\\s(?:contain|use|have|include|process|handle|allow)|not\\s(?:made|manufactured|produced|formulated)\\swith|avoids?|excludes?|skips?)\\s(?:${OF_ALL}|${LIST})\\b(?![\\s-]free\\b)`, "gi");
const OF_PLANTS = /\bvegans?\b|\bplant[\s-]?based\b(?!\s(?:proteins?|colou?rs?|ingredients|oils?|packag\w+|milks?|creams?|options?|diets?)\b)/gi, SHORT = /\bGF\b|\b[Nn][Oo][Nn]-?\s?[Dd][Aa][Ii][Rr][Yy]\b/g;
const ALL_OF_THEM = /\b(?:top|major|all|any|common|main|big|\d+|eight|nine|fourteen)\b[^:]*\ballerg|\ballergens?[\s-]free\b|\ballergens?\s?:\s?none\b|\btop[\s-]\w+[\s-](?:allergens?[\s-])?free\b|\b(?:no|without|zero)\s(?:\w+\s)?allergens\b/i, PROMISES = [X_FREE, FREE_OF, NONE_OF, OF_PLANTS, SHORT];
/** "For vegans", "vegetarian", and not "vegetarians love our soup". */
const PLANTS_ONLY = /(?<!\b(?:non|not|no|never|without|isn['’]?t|aren['’]?t)(?:\s(?:an?|for|certified))?[\s-])\b(?:vegan|vegetarian)\b(?!\s?[:?|–-]\s?(?:no|not)\b)|\bplant[\s-]?based\b|(?<=\b(?:for|to|by)\s(?:\w+\s(?:and\s|&\s)?)?)(?:vegans|vegetarians)\b/gi;
/** Not of this product, or only when somebody asks for it. */
const NOT_THIS = /\b(?:(?:may|might|will|would)\salso\s(?:like|love|enjoy)|see\sall|categor(?:y|ies)|more\sfrom\sus|next\sto|where\spossible|(?:one|two|three|four|some|many|most|half)\sof\s(?:them|these|the|our)|(?:and|or|&)\s(?:classic|regular|traditional|conventional|standard)|related|choose\sfrom|with\s?(?:or|\/)\s?without|needed|required|necessary|order\sit|hardly|no\slonger|used\sto\sbe|formerly|also\savailable|not|cannot|(?:tried|trying|try|hope|hoping|plan\w*|working)\s(?:to|on)|try\sour|check\sout|see\sour|shop\sour|never\sbeen|options?|optional|versions?|varieties|alternatives?\savailable|like\s(?:an?|your|any)|available\s(?:as|in|with|without)|on\srequest|upon\srequest|can\s(?:also\s)?be\s(?:made|ordered|prepared)|to\smake\sit|for\s(?:a|an)\s(?:vegan|\w+[\s-]free)|also\s(?:offer|make|have|sell|carry|bake)|we\s(?:offer|carry|sell)|our\sother|other\s(?:vegan|\w+[\s-]free)|substitut\w*|swap|replace|if\syou|are\syou|looking\sfor|almost|nearly|mostly|virtually)\b|\b9\d(?:\.\d+)?\s?%|n't\b/i, MEANT = /\bnot\s(?:only|just|fried|tested\son|(?:made|manufactured|produced|formulated)\swith)\b|\b(?:do(?:es)?|did)(?:\snot|n't)\s(?:contain|use|have|include|need|compromise|taste|know)\b|\b(?:can't|won't|couldn't|wouldn't|never)\s(?:\w+\s)?(?:believe|tell|guess|know|taste)\b/gi;

/** Words for the product itself, whatever it is called. */
const OF_ITSELF = /^(?:product|recipe|food|snack|treat|formula|blend|mix|ingredient|goodness|deliciousness|favou?rite|perfection|twist|delight|alternative|dessert|diet|lifestyle|eating|living|capsule|softgel|gumm(?:y|ie)|tablet|powder|supplement|protein|flavou?r|line|range|collection|item|batch|bite|bar|version|choice|indulgence|powerhouse|promise|facilit(?:y|ie)|kitchen|baker(?:y|ie)|factor(?:y|ie)|environment|oven|one|everything|all|they|it|this|these)s?$/i;
/** After a promise it goes on about the same thing: "vegan and organic", "gluten free for everyone". */
const GOES_ON = /^(?:and|or|but|with|without|in|for|to|so|as|by|at|on|if|of|from|too|also|that|which|while|have|has|had|is|are|was|contains?|made|no|not|non|status|society|registered|yes|we|you|i|he|its|our|your|the|an?|yet|than|like|because|since|when|where|plus|free|gluten|dairy|egg|nut|soy|vegan|vegetarian|organic|kosher|halal|keto|paleo|gmo|gf|df)\b/i;
const stem = (word: string) => word.toLowerCase().replace(/(?:ies|y)$/, "i").replace(/(?:es|s|e)$/, "");
const CHEESE = /^(?:chees|cheddar|mozzarella|parm|feta|gouda|brie|provolon|ricotta|fromag|mayo)/i;
/** What shops say of the same kind next to it: "our garden pizza is vegan", "add vegan cheese for $2", "vegan croissants ship on Fridays". */
const A_SIBLING = /\b(?:add|ask|contact|pair|upgrade|extra|(?<!\b(?:is|are)\s)also|new|besides?|from\sour|unlike|try|except|near|packed|flavou?rs?(?=\s*:|\s(?:is|are)\b)|choose|crust|base|shop\sby|collections?|menu)\b[^.!?•]*$/i, ELSEWHERE = /^[^.!?•]{0,60}(?:\b(?:available|coming|ships?|on\sits\sway|see|next|its\sown|page|link|menu|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|too)\b|[+(]?\s?[$€£]\s?\d)/i;
const PLAIN = /^(?:our|the|these|this|all|every|each|of|and|it|they|are|is|delicious|handmade|fresh|small|batch|new|own|entire|whole|made|both|100|certified|always|completely|totally|fully|entirely|naturally|also)$/i;
/** The words of its name and its options, and of its name alone, without "7 oz". */
type Its = { own: ReadonlySet<string>; called: ReadonlySet<string> };
const wordsIn = (words: string) => new Set(words.split(/[^\p{L}\d]+/u).filter((word) => word.length > 2 && !/^(?:\d.*|and|the|with|for|pack|pint|ounce|gram)$/i.test(word)).map(stem));
/** "Vegan ranch" and "dairy free oil" on a page of cheddar crackers, "the crackers are vegan" on one of a gift box. */
function ofAnotherThing(said: string, at: number, length: number, { own, called }: Its, strictly = false): boolean {
  const before = said.slice(Math.max(0, at - 80), at), after = said.slice(at + length, at + length + 120), itself = !strictly || !/\b(?:our|other|more|all|new|different)\s(?:\w+\s)?$/i.test(before);
  const ours = (words: string) => words.split(/[^\p{L}\d]+/u).some((word) => own.has(stem(word)) || (itself && OF_ITSELF.test(word)) || (CHEESE.test(word) && [...own].some((one) => CHEESE.test(one))));
  const words = (after.replace(/^[\s-](?:friendly|certified|approved|tested|safe)\b/i, "").match(/^\s((?:[\p{L}\d'’-]+\s?){1,5})/u)?.[1] ?? "").trim().split(/\s+/), end = words.findIndex((word) => GOES_ON.test(word)), thing = words.slice(0, end < 0 ? undefined : end).join(" ");
  if (thing && !ours(thing)) return true;
  const where = after.match(/^\s(?:in|on)\sthe\s([\p{L}'’-]+)/u)?.[1];
  if (where && !ours(where) && !OF_ITSELF.test(where)) return true;
  const who = before.match(/\b(?:the|our|their|its|his)\s((?:[\p{L}'’-]+\s){1,3})(?:is|are|comes?|contains?|has|have)\s(?:\w+\s){0,2}$/iu)?.[1];
  if (who && !ours(who)) return true;
  if (!strictly) return false;
  // "Our sea salt crackers are vegan" on a page of cheddar crackers: every word has to be about this product.
  const whose = before.match(/(?:^|[.!?•,;:]\s?)((?:[\p{L}'’-]+\s){1,6})(?:is|are)\s(?:[\w%]+\s){0,2}$/iu)?.[1].trim().split(/\s+/) ?? [];
  return A_SIBLING.test(before) || ELSEWHERE.test(after) || (whose.some((word) => !PLAIN.test(word) && !OF_ITSELF.test(word) && !own.has(stem(word))) && ![...called].every((one) => whose.some((word) => stem(word) === one)));
}

/* What is in it. */
const PLANT = "(?:almond|cashew|coconut|oat|soya?|rice|pea|hemp|macadamia|hazelnut|walnut|pistachio|nut|plant|plant[\\s-]?based|vegan|(?:dairy|lactose|milk)[\\s-]free|non-?\\s?dairy|cocoa|cacao|shea|mango|sun(?:flower)?|seed|sesame|peanut|apple|pumpkin|granola|tigernut|flax|avocado|cookie|body|watermelon\\sseed|sunflower\\sseed)";
/** Butter, cheese and cream that are not of milk. */
const NOT_OF_MILK = new RegExp(`\\b${PLANT}[\\s-](?:${PLANT}[\\s-]){0,2}(?:based\\s)?(?:milk|milks|cream|creams|butters?|cheeses?|yogh?urts?|mozzarella|cheddar|parmesan|ricotta|feta|gouda|brie|kefir|creamer)\\b(?:\\s(?:powder|chocolate))?|\\bmilk\\s(?:thistle|alternatives?|substitutes?)\\b|\\bwater\\skefir\\b|\\bbutter\\s?beans?\\b|\\bcream\\s(?:of\\s\\w+|soda)\\b|\\bcream\\scolou?r\\w*`, "gi");
const MADE_OF_WHEAT = /\b(?:enriched|bleached|unbleached|all[\s-]purpose|plain|self[\s-]rising)\s(?:\w+\s)?flour\b|(?:^|[,(;:.]\s*)(?:(?:organic|white|bread|cake|pastry)\s)*flour\b(?!\s?(?:blend\s?|mix\s?)?[(:])|\bflour\stortillas?\b|\ba\s(?:little|bit\sof|touch\sof|dusting\sof)\sflour\b|\bgrahams?\b|\bbread\s?crumbs?\b|\bpanko\b|\bbrewer'?s\syeast\b/i;
/** The first word of a text that has nothing to do with ingredients any more. */
const NEXT_PART = /\b(?:nutrition\w*|directions?|instructions?|storage|store\s(?:in|at)|servings?|serving\s(?:size|suggestion\w*)|how\sto|allerg\w+|shipping|net\sw\w+|benefits|features|perfect|enjoy|great|pairs?|faqs?|recommended|suggested|disclaimer|warnings?|shelf\slife|manufactured|processed|produced|packed\sin|dietary|may\scontain|contains?|calories|why|who|what|we|you|your|this|these|it|our|made\sin|please|keep|best|product\sof|upc|sku)\b|[?!]/i;
const INGREDIENTS = /\bingredients?(?:\s(?:list|statement|include|are))?\s*(?:\((?!s\))[^)]{0,40}\)\s*)?[:•|–-]\s*/gi;
const HOLDS = /(?<!\b(?:may|might|not|never|n't|can|could|usually|typically|normally|often)\s(?:\w+\s){0,2}|\b(?:free\s(?:of|from)|without|no|zero|not|n't)\s(?:[\w.]+\s){0,8}|\ballergens?\s)\b(?:contains?|containing|allergens?(?:\s(?:info\w*|advice|warnings?|statements?|notes?|notice))?\s*:)\s*:?\s*([^.•|!?]{1,240})(?!\?|[^.•|!?]*\?)/gi;
const MADE_WITH = /(?<!\b(?:enjoy|serve[ds]?|best|great|delicious|try|when|can\sbe|or|perfect|eat|spread|amazing|good|tasty|than|like|unlike|yours|it)\s(?:\w+\s)?)\b(?:made|crafted|baked|cooked|blended|packed|loaded|filled|topped|coated|covered|dipped|drizzled|sprinkled|finished|enrobed|bursting|mixed|studded|layered|rolled|derived|sourced|protein|collagen|omega[\s-]3s?)\s(?:\w+\s){0,2}?(?:with|from|of|using)\s([^.•|!?]{1,160})|\b(?:base|bed|crust|layers?|swirls?|ribbons?|ripples?|dollops?|coating|filling|topping|centre|center)\sof\s([^.•|!?]{1,160})|\b(?:we|they|it|recipes?|breads?|bagels?|cookies|cakes|bars)\s(?:(?:only|also|do)\s)?uses?\s([^.•|!?]{1,160})|\b(?:real|crunchy|roasted|toasted|chopped|sliced|whole|creamy|chunks\sof|pieces\sof|bits\sof)\s((?:\w+\s){0,2}\w+)\sin\severy\b/gi;

/* What it warns of. */
const ROOMS = "(?:kitchens?|mills?|facilit(?:y|ies)|baker(?:y|ies)|factor(?:y|ies)|premises|workshops?|warehouses?|equipment|machine(?:s|ry)?|(?:same|our|production|packing|packaging|processing|manufacturing|bottling|shared|on\\san?|on|the)\\s(?:lines?|plants?|areas?|sites?|spaces?)|manufacturers?|suppliers?|onsite|on\\ssite)";
const NEARBY = new RegExp(`\\b${ROOMS}\\b[^.]*?\\b(?:process\\w*|handl\\w+|us(?:es?|ed|ing)|pack\\w*|contain\\w*|produc\\w+|mak(?:es?|ing)|manufactur\\w+|stor(?:es?|ed|ing)|have|has|with|alongside|bak(?:es?|ing)|present)\\b|\\b(?:on|in)\\sthe\\ssame\\s\\w+\\b|\\b(?:process|pack|ma[dk]e|bak|cook|fr(?:y|i)|prepar|produc)\\w*\\s(?:next\\sto|alongside|beside|where\\s(?:we|\\w+\\s(?:is|are)))\\b|\\b${ROOMS}\\sworks?\\swith\\b|\\b(?:shared|same|common)\\s(?:[\\w-]+\\s){0,3}${ROOMS}\\b|\\b(?:process\\w*|handl\\w+|pack\\w*|stor(?:es?|ed)|used|baked)\\b[^.]*\\bin\\sour\\s${ROOMS}\\b|(?<!\\b(?:free|single|no)\\s)\\ballergens?\\s(?:facility|kitchen|bakery)\\b`, "i");
const MAY = /\b(?:may|might|can|could)\s(?:\w+\s){0,2}(?:contain|have|include|be\s(?:present|found))\b|\btraces?\b(?!\s(?:minerals?|elements?))|\bcross[\s-]?conta\w+|\bcontaminat\w+|\bresidues?\b|\b(?:every|best)\sefforts?\b|\bour\sbest\b|\bno\sway\b|\brule\sout\b/i;
const NOT_FOR = /\b(?:not|non)[\s-](?:an?\s)?(?:co?eliac|allerg(?:y|en))[\s-](?:safe|friendly|free)\b|\b(?:not|n't|un)\s?(?:be\s)?(?:suitable|safe|recommended|appropriate|intended|meant|advised|for)\b|\bshould\s(?:not|n't|avoid|strictly|never)|\bshouldn't\b|\bsteer\sclear\b|\bstay\saway\b|\bdo\snot\s(?:eat|consume|buy|order|use)\b|\b(?:not|n't)\sconsume\b|\bstrictly\savoid\b/i, FOR_WHOM = /\ballerg\w+|\bco?eliacs?\b|\bintoleran\w+|\bsensitiv\w+/i;
const NO_PROMISE = /\b(?:cannot|can't|can\snot|unable\sto|don't|do\snot|not)\s(?:\w+\s)?(?:guarantee|promise|ensure|certif\w+|claim)|\bno\sguarantee|\bnot\s(?:\w+\s)?(?:tested|certified|guaranteed|a\s[\w-]+[\s-]free|an?\sallergen)\b|\bnot\s(?:\w+\s){0,3}(?:dedicated|separate|[\w-]+[\s-]free)\s(?:[\w-]+\s){0,2}(?:kitchen|facility|bakery|factory|lines?|equipment)\b|\bno\sdedicated\b|\bnon-?\s?\w+[\s-]free\b/i;
const LOOK = /\b(?:review|check|see|read|refer|confirm|consult|look\sat)\b[^.]*\b(?:labels?|pack\w*|cup|information|statements?|ingredients?|box|bag)\b/i;
/** All is well: "a separate, completely gluten free facility to protect from any cross contamination". */
const WELL = /\b(?:prevents?|protects?|avoid(?:s|ing)?|eliminat\w+|no\s(?:risk|chance|cross|traces?|shared|contact)|never|without|zero|free\s(?:of|from)|dedicated|separate|not\s(?:made|produced|processed|shared))\b/i, STILL = /\b(?:but|however|although|though|cannot|can't|may|might|best|try|reduce|minimi[sz]e|not\sa|risks?\s(?:present|exist))\b/i;
/** A question about it, and no. */
const NO_THEY_ARE_NOT = /\b(?:is|are|can)\b[^.?!•]{0,160}\b(?:[\w-]+[\s-]free|vegan)\b[^.?!•]{0,40}\?\s*(?:(?:unfortunately|sadly|sorry)\W+)?(?:no|not|never|currently\snot)\b/gi;
/** "Gluten free: No", "❌ Nut free". */
const NO_SIGN = "(?:❌|✗|✘|✖|🔴|❎|☒)", CALLED = `(?:${X_FREE.source}|\\bvegan\\b)`;
const DENIED = new RegExp(`${NO_SIGN}\\s*${CALLED}|${CALLED}(?:\\s(?:certified|friendly|status))?\\s*(?:[:|–=-]?\\s*${NO_SIGN}|[:|•–=-]?\\s*(?:no\\b(?!\\s\\w)|no\\b(?=\\s${ONE}[\\s-]free\\b))|:\\s*(?:nope|sorry|soon|unknown|unfortunately|only)\\b|\\?\\s*(?:(?:unfortunately|sadly|sorry)\\W+)?(?:no|not)\\b(?!\\s(?:\\w+\\s)?(?:gluten|dairy|nuts?|problem|worries)\\b))|(?<!\\b(?:you|you're|you\\sare|if|even|who|who\\sare)\\s)(?:\\bnot|n't)\\s(?:an?\\s|yet\\s|certified\\s|currently\\s|necessarily\\s|100\\s?%\\s)?${CALLED}`, "gi");
/** Whose allergy it is without the name of the food. */
const WHOSE: readonly (readonly [RegExp, OpenFood])[] = [[/\bco?eliacs?\b/i, "wheat"], [/\blactose\b/i, "milk"], [/\bnut\sallerg/i, "peanut"], [/\bnut\sallerg/i, "almond"]];
/** "On the same line as our trail mix", "that also bakes cookies". */
const NEXT_TO_IT = /\b(?:also|as|alongside|next\sto)\s(.*)$/i;
/** "Suitable for coeliacs: No", "Is it safe for celiacs? Unfortunately not." */
const NOT_FOR_THEM = /\b((?:co?eliacs?|lactose|nut\sallerg)[^.?!:|•]{0,30})[?:|]\s*(?:(?:unfortunately|sadly|sorry)\W+)?(?:no|not)\b/gi;
/** "If you have a nut allergy, let us know": then it is in there, or can be. */
const TELL_US = /\ballerg(?:y|ies|ic)\b[^.]*\b(?:let\sus\sknow|tell\sus|contact\sus|write\sto\sus|message\sus|reach\sout|leave\sa\snote)\b|\b(?:let\sus\sknow|tell\sus|contact\sus|message\sus)\b[^.]*\ballerg(?:y|ies|ic)\b/i;
/** Shared with whatever else they make. */
const SHARED = new RegExp(`\\bshared\\s(?:[\\w-]+\\s){0,2}(?:${ROOMS}|oil|fryers?|ovens?|toasters?)\\b`, "i");
/** Flour in the room, not "rice flour". */
const FLOUR = /(?<!\b(?:rice|almond|coconut|oat|corn|tapioca|cassava|potato|nut|bean|chickpea|sorghum|millet|teff|buckwheat|seed|free|blend\sof)\s)\bflour\b/i, A_ROOM = /\b(?:kitchens?|baker(?:y|ies)|facilit(?:y|ies)|factor(?:y|ies))\b/i;
/** "Makes gluten free and regular baked goods". */
const AND_THE_USUAL = /\b(?:regular|conventional|traditional|normal|non[\s-]?gluten|[\w-]+[\s-]containing)\b/i;
/** What a vegan one is called too: "Cheddar Block", "Ranch Dressing". */
const OF_A_COPY = /\b(?:cheeses?|cheesy|cheddar|mozzarella|parm(?:esan)?|feta|gouda|brie|bleu|provolone|ricotta|fromage|(?:ice\s)?creams?|creamy|creamers?|butter(?:y|s)?|yogh?urts?|milks?|ranch|mayo(?:nnaise)?|gelato|worcestershire)\b/gi;
/** "Nuts" can be peanuts too. */
const LOOSE_NUTS = /(?<!\btree\s)\bnuts?\b/i;
/** A word that stands for all of them. */
const ANY_FOOD = /\b(?:other|common|all|major|various|several|many|these|known|food|following|top\s\w+)\s(?:\w+\s)?allergens?\b|\ballergens?\s(?:contamination|present|facility|kitchen)\b/i;

/** "Egg replacer" and "peanut alternative" are none. */
const REPLACED = /\b(?:soya?\ssauce|shoyu|tamari|gluten|wheat|egg|milk|dairy|cheese|butter|meat|fish|pea\s?nut|nut)\s?(?:replacers?|replacements?|substitutes?|subs?|alternatives?)\b/gi;
/** "For anyone with a fish allergy" says nothing of what is in it. */
const THEIR_ALLERGY = /\b(?:[\w-]{1,30}\s)?[\w-]{1,30}[\s-](?:allerg(?:y|ies|ic|ics)|(?:intoleran|sensitiv)\w+)\b/gi;
/** Up to the next comma, "gluten free oat flour" and "vegan chocolate chips" are free of it too. */
const ITS_NAME = "(?:\\s(?!(?:with|and|or|in|on|plus|but|contains?|made|from|wheat|barley|rye)\\b)[\\w'-]+){0,4}";
const FREE_THINGS = PROMISES.filter((one) => one !== FREE_OF && one !== NONE_OF).map((one) => new RegExp(`(${one.source})${ITS_NAME}`, one.flags));
const clean = (words: string) => PROMISES.reduce((left, one) => left.replace(one, " ; "), words.replace(REPLACED, " ; "));
/** A dish with its own list behind it, "ranch seasoning (salt, garlic)", says itself what is in it. Soy sauce says soy; whether there is wheat in it, nobody knows. */
const listedAs = (words: string, called?: ReadonlySet<string>) => withFoods((called ? words.replace(/\p{L}+/gu, (word) => called.has(stem(word)) && foodsIn(word).length ? " " : word) : words).replace(/\b(?:[\w-]+\*?\s){1,3}(?=\()|\b(?:[\w-]+\s){0,2}[\w-]+:/g, " ").replace(/\bsoy\ssauce\b/gi, "soy"));
/** What is left of a text when all that it calls free of this food is gone. */
const besidesFree = (words: string, says: RegExp) => clean(FREE_THINGS.reduce((left, one) => left.replace(one, (its: string, promise: string) => says.test(promise) ? " ; " : its), words));
const withoutPlants = (words: string) => besidesFree(words, /vegan/i).replace(NOT_OF_MILK, " ");
/** A sentence that says what is not in it, or what people cook with it. */
const NOT_IN_IT = /^\W*(?:shell)?fish(?:\W+(?:and\s)?(?:shell)?fish)?\W*$|\b(?:most|many|much|market|marinat\w+|instead|replac\w*|unlike|typically|traditional(?:ly)?|usually|often|alternatives?|substitut\w*|like|tastes?|serve[ds]?|serving|enjoy|pairs?|recommend\w*|add|try|used?|toss|sprinkle|(?:for|on|over|to|with)\s(?:your|any|all|every)|your\sfavou?rite)\b/i, FROM_A_NO = /(?:\b(?:no|not|without|never|zero|free\s(?:of|from))\b|n't\b).*?(?=,?\s(?:just|only|but)\b|$)/i;
/** What it is compared with is not in it: "rice noodles instead of wheat noodles". */
const COMPARED = /\b(?:instead\sof|rather\sthan|in\splace\sof|unlike|whereas|like|alternatives?|compared|mimic\w*|as\s(?:our|the|any|regular|traditional)|than|(?:this|these|our|it|they)\s|without\sthe\sneed)\b.*$/i;
/** The same for whole sentences. */
const LIKE_IT = /\b(?:instead\sof|rather\sthan|in\splace\sof|unlike|whereas|like|alternatives?|compared|mimic\w*|as\s(?:our|the|any|regular|traditional)|than|without\sthe\sneed|(?:perfect|ideal|great|good|works?|goes|delicious|wonderful|excellent)\s(?:\w+\s){0,2}(?:for|on|over)|(?:perfect|ideal|great|good|works?|goes)\s(?:well\s)?with|(?:pour|spread|brush|rub|drizzle)\w*\s(?:\w+\s)?(?:on|over|onto)|(?:marinade|rub|glaze|sauce|dip|topping|seasoning)\s(?:for|on))\b.*$/i;
const names = (food: OpenFood, words: string): boolean => food === "wheat" ? textNames(KEY.wheat, words) || MADE_OF_WHEAT.test(words) : textNames(KEY[food], food === "milk" ? words.replace(NOT_OF_MILK, " ") : words);
const saysOf = (food: OpenFood) => LEFT_OPEN.find((one) => one.food === food)!.says;
const namedIn = (words: string) => LEFT_OPEN.filter(({ food, says }) => names(food, besidesFree(words, says))).map(({ food }) => food);
/** Of a dairy free cheese a shop also writes "made with coconut oil, a cheese that melts", so there only milk itself counts. */
const REAL_MILK = /\b(?:butter)?milk\b|\bwhey\b|\bcasein\w*|\b(?:butter|milk)fat\b|\bghee\b|\bdairy\b|\b(?:real|goat'?s?|sheep'?s?|cow'?s?|buffalo)\s(?:\w+\s)?(?:cheese|butter|cream|yogh?urt|feta|mozzarella)\b/i;

/** Kinds of food that mostly have it. When nobody says a word of it, not even in a list of ingredients, these are left out. */
const SWEET = "cookies?|brownies?|blondies?|(?:cup)?cakes?|muffins?|waffles?|pancakes?|do(?:ugh)?nuts?|pastr(?:y|ies)|cheesecakes?|custards?", OF_OTHER = "(?:rice|corn|buckwheat|almond|cauliflower|chickpea|lentil|cassava|konjac|shirataki|kelp|potato|nut|seed|coconut)";
const USUAL: Partial<Record<OpenFood, RegExp>> = {
  wheat: new RegExp(`(?<!\\b${OF_OTHER}\\s(?:flour\\s)?)\\b(?:${SWEET}|${BAKED}|pies?|tarts?|pretzels?|wraps?|cereals?|wafers?|rusks?|dough|batter|breaded|fried\\schicken|meatballs?|meat\\s?loaf|seitan|ravioli|lasagn[ae]|cinnamon\\srolls?|baklava|chicken\\snuggets?|mozzarella\\ssticks?|(?<!crustless\\s)quiches?|burritos?(?!\\sbowls?)|onion\\srings?|corn\\sdogs?|cannolis?|biscotti)\\b(?!\\s(?:sauces?|spices?|seasonings?|toppings?))`, "i"),
  milk: new RegExp(`\\b(?:${SWEET}|pizzas?|chowders?|fudge|caramels?|toffees?|creamers?|puddings?|frosting|nougat)\\b`, "i"), egg: new RegExp(`\\b(?:${SWEET}|meatballs?|batter|egg\\snoodles?|multi[\\s-]?collagen|nougat|meringues?)\\b`, "i"),
  soy: /\b(?:ramen|instant\snoodles?|stir[\s-]?fry|asian)\b/i, fish: /\b(?:multi[\s-]?collagen|omega[\s-]?3s?|glucosamine)\b/i, shrimp: /\bglucosamine\b/i, almond: /\b(?:trail\smix|granola\smix|pesto|nougat)\b/i, peanut: /\btrail\smix\b|\bmixed\snuts\b/i,
};

/** "Great on toast" and "like a sandwich" say nothing of what it is. "Our best selling pie" and "hand breaded" do. */
const BESIDE_IT = /\b(?:for|on|onto|with|without|over|into|like|as|or|than|instead|replace\w*|serve[ds]?|serving|enjoy|try|use|add|pairs?|spread|sprinkle|toss|dip|top|make|making|makes|create|recipes?|alternatives?|swap|also|other|our\sother|if|no|not|free|your|every|any|whether)\b/i;
function calledIn(sentences: readonly string[], kind: RegExp): boolean {
  return sentences.some((said) => { const at = clean(said).search(kind); return at >= 0 && !BESIDE_IT.test(clean(said).slice(0, at)); });
}

/** "Egg free mayonnaise" and "gluten free baking flour" are free of it, as the name says. */
const ALSO_WITHOUT = /\b(?:mayonnaise|meringues?|worcestershire|bread\s?crumbs?|flour(?!\stortillas?\b)|panko|crackers?|grahams?)\b/gi;
/** "Brown rice flour, flax, honey, butter (cream), eggs" without a heading. Not "gluten free, high protein, no added sugar", and not "for toast, soup and salad". */
const CLAIMED = /\b(?:free|vegan|organic|keto|paleo|kosher|halal|gmo|protein|carbs?|fib(?:er|re)|calories|sugar|natural)\b/i, PROSE = /\b(?:for|is|are|you|your|our|we|perfect|great|enjoy|this|it|its|with|have|has|can|will|to|that|when|how)\b/i;
function isList(block: string): boolean {
  const parts = block.split(/[,;(]/).map((part) => part.trim()).filter(Boolean);
  return parts.length > 5 && !PROSE.test(block) && !/\b(?:no|not|without|zero|free\s(?:of|from)|allergens?)\b|n't\b/i.test(block) && parts.every((part) => part.split(" ").length < 7) && parts.filter((part) => !CLAIMED.test(part)).length > 4;
}
/** A real list of a sweet has one of these; "cherry, lemon, orange" are only its flavours. */
const SET_WITH = /\b(?:pectin|agar|carrageenan|gelatine?|starch|gum|tapioca|sugar|syrup)\b/i;
/** The lists of ingredients of a page, also as bullets below a heading. */
function lists(text: string): string[] {
  return [...text.split(/\s[•|]\s/).filter(isList), ...[...text.matchAll(INGREDIENTS)].slice(0, 20).map(({ 0: head, index }) => {
    const out: string[] = [];
    for (const [at, block] of text.slice(index + head.length, index + head.length + 2_000).split(/\s[•|]\s/).slice(0, 30).entries()) {
      const stop = block.search(NEXT_PART), said = stop < 0 ? block : block.slice(0, stop);
      out.push(said);
      if (stop >= 0 || (at === 0 && block.length > 40 && !block.endsWith(":"))) break;
    }
    return out.join(", ");
  })];
}

export type OnPage = { free: readonly OpenFood[]; surely: readonly OpenFood[]; holds: readonly OpenFood[]; warned: readonly OpenFood[]; usual: readonly OpenFood[]; plants: boolean; jelly: boolean; name: string; told: readonly string[]; listed: readonly string[] };
/** `beside`: what comes with it when a person picks it, "Extra Cheese: 1". `ofAnother`: an option says that this one is of the usual kind, "Crust: Regular", so what the shop promises is not about it.
 *  `free`: what the name or the page says that it is free of. `surely`: the same, where the words can be about nothing else; only that stands against a cheese in its name. `holds`: what is in it by its list of ingredients. `warned`: what the shop warns of. `usual`: what such a food mostly has in it, when no list says otherwise. `plants`: whether it is called vegan or vegetarian. `jelly`: whether a list of ingredients says what it is set with. `told`: what the page says, without what is not in it. `name` and `listed`: what it is called and made of, without all that is called vegan. */
export function onPage(title: string, options: readonly string[], about: readonly string[], beside: readonly string[] = [], ofAnother = false, parts: readonly string[] = []): OnPage {
  const plainly = (words: string) => words.replace(/\beggless\b/gi, "egg free"), text = plainly(about.map(textOf).join(" • ")), free = new Set<OpenFood>(), holds = new Set<OpenFood>(), warned = new Set<OpenFood>(), told = new Set<OpenFood>();
  // A heading and its bullets are one sentence: "May contain: • Milk • Soy".
  const joined = text.replace(/([?:])\s•\s/g, "$1 ").replace(/,\s(?=(?:may\s)?contains?\b|free\sfrom\b)/gi, ". "), sentences = joined.split(/(?<=[.!?])\s+(?=["'(]?[\p{Lu}\d*])|(?<=\.)\s(?=(?:may\s)?contains?\b|free\sfrom\b)|\s[•|]\s/u);
  const whole = [title, ...options].map(plainly), its = [...whole, ...parts.map(plainly)], own = { own: wordsIn(whole.join(" ")), called: wordsIn(clean(whole[0])) }; let plants = false, called = false;
  const surely = new Set<OpenFood>();
  for (const said of [...whole, ...sentences]) {
    // "Gluten free oats" and "dairy free chocolate chips" in a list are only these.
    if (NOT_THIS.test(said.replace(MEANT, " ")) || said.endsWith("?") || isList(said) || /^\W*(?:\w+\s){0,3}ingredients?\s?:/i.test(said)) continue;
    for (const { 0: words, index } of said.matchAll(PLANTS_ONLY)) if (!ofAnotherThing(said, index, words.length, own, true)) { plants = true; called ||= said === whole[0]; }
    for (const form of PROMISES) for (const { 0: words, index } of said.matchAll(form)) if (!ofAnotherThing(said, index, words.length, own)) for (const { food, says } of LEFT_OPEN) if (says.test(words.replace(/\bplant[\s-]?based\b/i, "vegan")) || ALL_OF_THEM.test(words)) { free.add(food); if (form !== OF_PLANTS) told.add(food); if (!ofAnotherThing(said, index, words.length, own, true)) surely.add(food); }
  }
  const listed = lists(text), listing = [...listed, ...[...joined.matchAll(HOLDS)].map(([, one]) => one.replace(COMPARED, " ").replace(THEIR_ALLERGY, " "))];
  for (const words of [...listing, ...beside]) for (const food of namedIn(words)) holds.add(food);
  // "Pecorino", "croutons" and "udon" in a list are milk and wheat. What the product is called itself is judged below.
  for (const words of listing) for (const { food, says } of LEFT_OPEN) if (names(food, listedAs(besidesFree(words, says), own.called))) holds.add(food);
  // The page can not take back what the name says: "Almond Butter" is of almonds. Only of vegan cheese the names are those of real cheese.
  for (const words of its) for (const food of namedIn(words)) if ((!surely.has(food) || names(food, besidesFree(words, saysOf(food)).replace(ALSO_WITHOUT, " "))) && (food !== "milk" || REAL_MILK.test(besidesFree(words, /dairy|milk|vegan/i).replace(NOT_OF_MILK, " ")))) holds.add(food);
  for (const [, one, part, used, other] of joined.matchAll(MADE_WITH)) { const words = (one ?? part ?? used ?? other).replace(COMPARED, " ").replace(THEIR_ALLERGY, " "); for (const food of namedIn(words)) if (food !== "milk" || !free.has("milk") || REAL_MILK.test(besidesFree(words, /dairy|milk|vegan/i).replace(NOT_OF_MILK, " "))) holds.add(food); }
  if (ofAnother) for (const food of free) warned.add(food);
  // "Are they gluten free? No, sorry."
  for (const [asked] of joined.matchAll(NO_THEY_ARE_NOT)) for (const { food, says } of LEFT_OPEN) if (says.test(asked)) warned.add(food);
  for (const [denied] of joined.matchAll(DENIED)) for (const { food, says } of LEFT_OPEN) if (says.test(denied) && !(/^\W*(?:not\s|n't\s)?(?:\w+\s)?vegan\W*(?:no)?$/i.test(denied) && (told.has(food) || !free.has(food)))) warned.add(food);
  for (const [, who] of joined.matchAll(NOT_FOR_THEM)) for (const [whose, food] of WHOSE) if (whose.test(who)) warned.add(food);
  for (const said of sentences) {
    if (/\bcaseinates?\b|\bcasein\b|\bmilk\s(?:derivatives?|solids)\b/i.test(clean(said).replace(COMPARED, " ").replace(THEIR_ALLERGY, " "))) holds.add("milk");
    // "They are gluten free, but the maker also mentions wheat."
    const after = PROMISES.some((one) => said.match(one)) ? said.match(/\b(?:but|however|although|though|except)\b(.*)$/i)?.[1].replace(COMPARED, " ") : "";
    if (after) for (const food of [...namedIn(after), ...(LOOSE_NUTS.test(after) ? ["peanut" as const] : [])]) if (food !== "milk" || REAL_MILK.test(after.replace(NOT_OF_MILK, " "))) warned.add(food);
    const near = NEARBY.test(said) || SHARED.test(said), may = MAY.test(said), notFor = (NOT_FOR.test(said) && FOR_WHOM.test(said)) || TELL_US.test(said), noPromise = NO_PROMISE.test(said);
    if (A_ROOM.test(said) && FLOUR.test(clean(said)) && !WELL.test(said)) warned.add("wheat");
    if (near && AND_THE_USUAL.test(said) && /\b(?:our|also|other)\b/i.test(said)) for (const food of free) warned.add(food);
    if (!near && !may && !notFor && !noPromise) continue;
    // "Read the label for the latest allergen information" is what the app says too.
    if (LOOK.test(said) && !may && !near) continue;
    // "Not made in a dedicated gluten free facility" is about gluten.
    const left = clean(said), about = noPromise || (near && AND_THE_USUAL.test(said)) ? LEFT_OPEN.filter(({ says }) => (said.match(X_FREE) ?? []).some((one) => says.test(one))).map(({ food }) => food) : [], found = [...namedIn(notFor ? said : said.replace(THEIR_ALLERGY, " ")), ...(/(?<!\b(?:sunflower|pumpkin|chia|flax|hemp|poppy|sprouted)\s)\bseeds\b/i.test(left) ? ["sesame" as const] : []), ...about, ...(notFor ? WHOSE.filter(([who]) => who.test(said)).map(([, food]) => food) : []), ...(near ? ALL.filter((food) => USUAL[food]?.test(left.match(NEXT_TO_IT)?.[1] ?? "")) : []), ...(LOOSE_NUTS.test(left) ? ["peanut" as const] : [])];
    if (found.length) { for (const food of found) warned.add(food); if (!ANY_FOOD.test(left)) continue; }
    if (WELL.test(said) && !STILL.test(said)) continue;
    if (ANY_FOOD.test(left) || (may && /\ballergens?\b/i.test(left)) || /\bcross[\s-]?conta|\bcontaminat/i.test(said) || (noPromise && /free\b|allerg|gluten|vegan/i.test(said)) || (SHARED.test(said) && !WELL.test(said)) || (notFor && /\b(?:allergy\s(?:sufferers?|people)|allergies|allerg(?:y|en)[\s-](?:safe|friendly|free))\b/i.test(said))) for (const food of ALL) warned.add(food);
  }
  const usual = listed.some((words) => words.split(",").length > 2) ? [] : ALL.filter((food) => !free.has(food) && (its.some((words) => USUAL[food]?.test(words)) || (USUAL[food] && calledIn(sentences, USUAL[food]))));
  const copies = surely.has("milk") ? OF_A_COPY : /$^/;
  return { free: [...free], surely: [...surely], holds: [...holds], warned: [...warned], usual, plants, jelly: listed.some((words) => SET_WITH.test(words)), told: called ? [] : sentences.flatMap((said) => NOT_IN_IT.test(said) || NEARBY.test(said) || SHARED.test(said) || MAY.test(said) ? [] : [withoutPlants(said).replace(LIKE_IT, " ").replace(FROM_A_NO, " ").replace(copies, " ")]), name: withoutPlants(its.join(", ")).replace(copies, " "), listed: listing.map((words) => listedAs(withoutPlants(words))) };
}
