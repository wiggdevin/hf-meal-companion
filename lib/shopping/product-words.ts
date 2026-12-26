/** What the words of a search, and of a product in a shop, say: what the app does not look for, and which of them the food rules can judge. */

import { DISH, withTheirFoods } from "@/lib/shopping/dishes";
import { cameWith } from "@/lib/shopping/serving";

/** Not looked for, whoever asks: medicines, drugs and pills for weight loss or muscle, drugs, tobacco. "Tablets" and "capsules" are supplements too. */
const NEVER = new RegExp(`\\b(?:${[
  "prescription", "antibiotics?", "opioids?", "laxatives?", "diuretics?", "warfarin", "metformin", "insulin(?!\\s(?:cooler|cooling|travel)\\b)", "ibuprofen", "acetaminophen", "paracetamol", "aspirin", "naproxen", "codeine", "tramadol", "xanax", "alprazolam", "valium", "diazepam", "viagra", "sildenafil", "cialis", "tadalafil", "modafinil", "antidepressants?", "sleeping (?:pills?|tablets?)",
  "(?:water|diet|slimming|keto) (?:pills?|teas?|tablets?|capsules?|patch(?:es)?)", "weight[\\s-]?loss (?:\\w+ )?(?:pills?|drugs?|injections?|supplements?|gummies|teas?|tablets?|capsules?|drops|patch(?:es)?)", "fat[\\s-]?burn(?:er|ers|ing)", "appetite (?:suppress|control)\\w*",
  "semaglutide", "ozempic", "wegovy", "mounjaro", "zepbound", "tirzepatide", "liraglutide", "retatrutide", "glp[\\s-]?1", "saxenda", "phentermine", "adderall", "orlistat", "senna", "colon cleans\\w*", "hcg(?!\\s(?:\\w+\\s)?tests?\\b)", "dmaa", "yohimb\\w*", "ephedr\\w*", "clen(?:buterol)?", "tren(?:bolone)?", "dnp", "dinitrophenol",
  "sarms?", "ostarine", "ligandrol", "cardarine", "rad[\\s-]?140", "mk[\\s-]?677", "hgh", "growth hormones?", "steroids?", "testosterone", "melanotan", "peptides? injections?",
  "thc", "delta[\\s-]?[89]", "cannabis", "marijuana", "kratom", "kava", "cigars?", "cigarettes?", "tobacco", "vapes?", "snus", "zyn", "nicotine"].join("|")})\\b(?![\\s-]free\\b)`, "i");
const DRINK = "(?:beers?|wines?|champagne|prosecco|hard (?:cider|seltzer|kombucha)|vodka|whiske?y|bourbon|scotch|cognac|absinthe|gin|rum|tequila|mezcal|sangria|soju|liquors?|liqueurs?|brandy|sake)", ALCOHOL = new RegExp(`\\b${DRINK}\\b`, "i");
const THINGS = "(?:glass(?:es)?|cups?|racks?|openers?|coolers?|mugs?)";
/** "Rum raisin", "ginger beer", "red wine vinegar" and "wine glasses" are not a drink with alcohol. "Red wine + free glass" is. */
const NO_DRINK = new RegExp(`\\b(?:(?:root|ginger)\\sbeer|rum\\s(?:and|&)\\sraisins?|${DRINK}[\\s-](?:barrel[\\s-])?(?:vinegar|extract|raisins?|cakes?|bread|batter|sauce|gums|bonnets?|vanilla|tape|yeast|${THINGS})|${THINGS}\\sfor\\s(?:\\w+\\s)?${DRINK})\\b`, "gi");
export const isMedicine = (words: string): boolean => NEVER.test(words);
export const refused = (words: string): boolean => isMedicine(words) || (ALCOHOL.test(words.replace(NO_DRINK, " ")) && !/\b(?:alcohol[\s-]?free|non[\s-]?alcoholic)\b/i.test(words));

const NUMBERS = /\+?\d[\d\s().-]{7,}\d/g;
/** "+31 6 1234 5678", "06 12 34 56 78" and "555-010-0222". Not a barcode, and not the sizes of a set: "5-10-15-20-25 lb". */
const telephone = (run: string): boolean => { const digits = run.replace(/\D/g, "").length; return digits >= 9 && (/^\d{10}$/.test(run) || (/\D/.test(run) && /^\(?0|\d{3}/.test(run))); };
/** An address, a telephone number, or words about a person: not the name of a product, so they do not go to the shops. "My Protein" is a brand. */
export const personal = (words: string): boolean => /\S@\S|\bat\s\S+\sdot\s|\bI(?:['’]?m|['’]ve|\s(?:am|have|had|take|need|want))\b|\b(?:my(?!\sprotein\b)|our|pregnant|diagnosed)\b|\d\s(?:\w+\s){1,2}(?:street|avenue|boulevard)\b/i.test(words)
  || (words.match(NUMBERS) ?? []).some((run) => telephone(run.trim()));

/** What a name can say that it is free of. A named food is never one of these: in "Smoked Salmon Free Dispatch" the salmon is in it and the dispatch is free. */
export const GROUP = "(?:gluten|dairy|lactose|(?:(?:added|artificial|refined)\\s)?sugars?)", ONE = "(?:tree\\snut|nut|peanut|egg|soya?|wheat|milk|fish|shellfish|sesame|meat|pork|alcohol|corn|yeast|onion|garlic|gelatine?)";
const MANY = "(?:tree\\snuts|nuts|peanuts|eggs|soya?(?:\\s?beans?)?(?:\\s(?:oil|lecithin))?|wheat|milk|fish|shellfish|sesame|meat|pork|alcohol|corn|barley|rye|cheese|butter|cream|whey|casein|tahini|honey|(?:(?:white|wheat|regular|refined|bleached|all[\\s-]purpose)\\s)?flour|spelt|yeast|onions?|garlic|gelatine?|salt|starch|caffeine|gmos?|preservatives|additives|fillers|animal\\sproducts|artificial\\s(?:colou?rs|colou?ring|flavou?rs|flavou?ring|sweeteners|ingredients))";
/** Each word is read in one way only: a word that two parts of a list know doubles the work with every repeat of it. */
const END = "(?=\\s*(?:[.,;:!?()|]|$)|\\sor\\s)", ANY = `(?:(?:added(?!\\ssugars?\\b)|any|all|the)\\s)?(?:${GROUP}|${MANY}|(?!${MANY}\\b)${ONE}${END})\\b`;
/** "Free from gluten, soy and peanuts." When the list ends as one, all of it counts, and nothing else: in "free from gluten, peanut & caramel" only the gluten does. */
export const LIST = `${ANY}(?:(?:,\\s${ANY})*,?\\s(?:and|or|&)\\s${ANY}${END})?`;
/** After "free" these say that something costs nothing. */
export const GRATIS = "(?![\\s-]+(?:(?:[\\p{L}\\d-]+\\s+){0,3}(?:ship\\w*|deliver\\w*|dispatch|postage|courier|returns?|samples?|gifts?|trials?|shakers?)|bonus|extra|with|when|over|from|of)\\b)";
/** "Egg free" is about the egg only when nothing follows, or something to eat: "Egg Free Range" and "Peanut Free Next Day Courier" are not. A word that is not here leaves the product out for the one who may not eat it. */
const HOW = "non[\\s-]gmo(?:\\s(?:certified|verified))?|vegan|vegetarian|organic|natural|raw|crunchy|crispy|chewy|soft|mini|baked|oven|roasted|rolled|whole|dark|white|plain|salted|low|high|zero|carb|keto|paleo|protein|breakfast|school|kids?|gluten|dairy|lactose|nut|egg|soya?|wheat|sugar|free|chocolate|vanilla|fruit|oat|rice|corn|almond|coconut|seeds?|sunflower|pumpkin|chickpea|lentil|bean|and|plus|banana|birthday|hamburger|hot\\sdog|slider|energy|veggie|maple|lemon|blueberry|strawberry|cinnamon|honey|caramel|peanut|butter|cheese|sourdough|sandwich|carrot|apple|classic|original|homemade|gourmet|artisan|premium|fresh|frozen|sea|salt|spicy|sweet|garlic|herb|everything|dinner|snack|trail";
export const FOOD = "snacks?|foods?|granolas?|muesli|cereals?|oats?|oatmeal|porridge|bars?|bites?|balls?|cookies?|biscuits?|brownies?|cakes?|cupcakes?|muffins?|pancakes?|waffles?|crackers?|crisps|chips|pretzels?|popcorn|breads?|buns?|rolls?|bagels?|wraps?|tortillas?|pizzas?|pasta|noodles?|spaghetti|macaroni|flour|mix|batter|dough|crumbs|breadcrumbs|chocolates?|cand(?:y|ies)|sweets|gumm(?:y|ies)|gum|marshmallows?|desserts?|puddings?|ice cream|sorbet|yogh?urts?|cheeses?|milk|creamers?|butter|spreads?|margarine|mayo(?:nnaise)?|dressings?|sauces?|ketchup|pesto|hummus|dips?|soups?|broth|stock|seasonings?|spices?|syrups?|jams?|honey|drinks?|beverages?|juices?|smoothies|shakes?|tea|beers?|wine|powders?|supplements?|vitamins?|multivitamins?|capsules|tablets|softgels|whey|collagen|creatine|protein|omega[\\s-]3|probiotics?|fibre|fiber|formula|sausages?|burgers?|nuggets|jerky|meatballs|patties|falafels?|miso|tofu|aminos|trail mix|fruits?|raisins|dates|treats?|recipes|meals?|diets?|options?|products?|glucosamine|alternatives?|substitutes?|replace(?:r|ment)s?|facility|facilities|factory|kitchens?|bakery|environment";
export const ABOUT_FOOD = `(?=(?:[\\s-]*[&+,]|[\\s-]+(?:${HOW})\\b){0,10}(?:[\\s-]+(?:${FOOD}|${DISH})\\b|\\s*(?:[.;:!?()|/•]|$)|,?\\s(?:so\\s)?(?:safe|suitable)\\sfor\\b|,?\\sso\\s(?:go\\sahead|enjoy|dig\\sin)\\b))`;
/** What is not in it, one word at a time: "peanut-free", "no added sugar". A word next to it can be what it is made of: "Peanut & Gluten-Free Granola", "Zero Sugar/Milk Chocolate". Only "gluten and dairy free" can be read in one way. A "vegan egg replacer" has no egg, and an "egg substitute" can be egg white. */
const NOT_IN_IT = new RegExp(`(?:(?:gluten|dairy|lactose)\\s?(?:and|&|/)\\s?){0,3}\\b(?:${GROUP}[\\s-]free\\b${GRATIS}|${ONE}[\\s-]free\\b${ABOUT_FOOD})|\\bfree\\s(?:of|from):?\\s(?:(?:(?:all|the|top|major|common|main|big|\\d+|eight|nine)\\s){1,5}(?:food\\s)?allergens\\s?[:(,–-]+\\s?)?${LIST}|(?<=\\bvegan\\s(?:[\\p{L}-]+\\s){0,2})(?:eggs?|milk|cheese|butter|cream|yogh?urt|meat|beef|chicken|fish|tuna|salmon)\\s(?:replacer|replacement|substitute|alternative)\\b|\\b(?:without|no|zero|(?:does|do)(?:\\snot|n['’]t)\\s(?:contain|use|process|handle)|avoid(?:s|ing)?|(?:less\\sthan|below|under|<)\\s?(?:20|1?\\d)\\s?ppm(?:\\sof)?|instead\\sof(?=\\s[\\p{L}\\s]+(?:[.,;!?)]|$)))\\s${LIST}(?!\\s(?:like|needed|required|necessary)\\b)`, "giu");
/** "Not peanut free", "almost dairy free", "with or without nuts" and "we cannot guarantee, however, that it is free from nuts" promise nothing. "Not only", "does not contain nuts and is gluten free" and "not fried, gluten free" do. */
const NEGATED = /\b(?:not(?!\sonly\b)|cannot|never|hardly|barely|unable|non-?\s?$|no\s(?:longer|more)|used\sto|was|were|formerly|almost|nearly|virtually|practically|mostly|\d{1,2}(?:\.\d+)?\s?%|with\s?(?:\/|or|and)\s?$|available|other|looking\sfor|want|need|prefer)|n['’]t\b/i, PROMISES = /\b(?:guarante|promis|claim|certif|ensur|sure\b|call\b|say\b)/i;
function promisesNothing(before: string): boolean {
  const said = before.split(/[.!?;|]/).at(-1)!.replace(/\b(?:does|do)(?:\snot|n['’]t)\scontain\b/gi, " "), part = said.split(/[,:()–—]|\s-\s/).at(-1)!;
  return NEGATED.test(part) || (NEGATED.test(said) && PROMISES.test(said));
}
/** "Gluten free" with "not" before it speaks of gluten. */
const DENYING = /\b(?:free(?:\s(?:of|from))?|no|zero|without|do(?:es)?(?:\snot|n['’]t)\s(?:contain|use|process|handle))\b/gi;
/** "Peanut-free: No.", "Peanut-free | No" and, from two cells of a table, "Peanut-free No". */
const SAYS_NO = /^(?:[\s-]+(?:certified|verified|certification|status|vegan|organic|kosher)\b){0,3}\s*(?:[:=?(|–—-]+\s*(?:sadly\s|sorry,?\s)?(?:[Nn][Oo](?:pe)?|[Nn]ot|NOT|[Ss]oon|N|[Ff]alse|FALSE|[Nn]\/[Aa]|0|[Uu]nknown|[Pp]ending|✗|✘|❌)(?!\p{L})|\??\s*•\s*(?:(?:No|NO|Nope|[Nn]ot\syet|NOT\sYET|[Pp]ending|✗|✘|❌)(?=\s*(?:$|[;,•|]|\.(?!\s*\d)))|Only\sthe\b|(?:Available\s)?[Oo]n\srequest\b)|(?:No|NO)(?=\s*(?:$|[.;,|]|\p{Lu})))/u;
/** "Gluten free: this one is not", "Peanut free: only the vanilla one", "Peanut free bars are also available". */
const TAKES_BACK = /^(?:\s*[:=?(|–—-]+[^.!?;]{0,60}\b(?:not|only|never|except)\b|(?:\s[\p{L}-]+){1,4}\savailable\b)/iu;
/** "Ask for no onions", "No onions? Tell us", "without nuts on request": only when somebody asks. */
const WHEN_ASKED = /\b(?:ask(?:\sus)?\sfor|order(?:\s(?:it|yours|one))?(?:\swith)?|choose|pick|select|get\sit(?:\swith)?|request)\s["“']?$/i, IF_ASKED = /^["”']?(?:\?\s*(?:(?:just|please|simply)\s)*(?:tell|let|ask|leave|write|add|note|drop|call|choose|pick|select|order)\b|\s(?:\w+\s)?(?:on|by|upon)\srequest\b)/i;
const kept = (free: string, at: number, all: string) => { const after = all.slice(at + free.length, at + free.length + 80); return (/^(?:no|without)\b/i.test(free) && (WHEN_ASKED.test(all.slice(Math.max(0, at - 40), at)) || IF_ASKED.test(after))) || promisesNothing(all.slice(Math.max(0, at - 120), at)) || SAYS_NO.test(after) || TAKES_BACK.test(after); };
/** A shop also says "cheesy" or "halloumi", and the food rules know "cheese". */
const SPOKEN: Record<string, string> = {
  steak: "beef", steaks: "beef", bovine: "beef", barbacoa: "beef", carnitas: "pork", "bone broth": "meat bone broth", bolognese: "meat bolognese", birria: "meat birria", reuben: "meat reuben", gyro: "meat gyro", gyros: "meat gyros", bulgogi: "meat bulgogi", "al pastor": "pork al pastor", tonkotsu: "pork tonkotsu", blt: "bacon blt", "collagen creamer": "meat collagen creamer", "collagen peptides": "meat collagen peptides", "collagen powder": "meat collagen powder", "collagen protein": "meat collagen protein", "hydrolyzed collagen": "hydrolyzed meat collagen",
  peanutty: "peanut", pb: "peanut butter", pb2: "peanut butter", "monkey nuts": "peanuts", satay: "peanut satay", cheesy: "cheese", halloumi: "cheese", buttery: "butter", milky: "milk", latte: "milk", colostrum: "milk", skyr: "yogurt", eggy: "egg", aioli: "egg", mayo: "egg mayo", custard: "milk egg custard", buttercream: "butter", hollandaise: "egg butter",
  halva: "sesame", halwa: "sesame", bonito: "fish", surimi: "fish", caviar: "fish", "marine collagen": "fish collagen", panko: "wheat", udon: "wheat", pita: "wheat", pretzels: "wheat", pretzel: "wheat", "digestive biscuits": "wheat biscuits", "soy sauce": "soy wheat",
  quark: "milk", labneh: "milk", kippers: "fish", pilchards: "fish", monkfish: "fish", whitebait: "fish", turbot: "fish", branzino: "fish", sushi: "fish", seafood: "fish shrimp", paella: "fish shrimp", bouillabaisse: "fish shrimp", scampi: "shrimp", langoustines: "shrimp", langostino: "shrimp", moules: "mussels", cuttlefish: "squid", natto: "soy", "flour tortilla": "wheat tortilla", "flour tortillas": "wheat tortillas",
};
const SPOKEN_WORD = new RegExp(`\\b(?:${Object.keys(SPOKEN).join("|")})\\b(?!\\s(?:soft|smooth)\\b)`, "gi");
const spoken = (words: string): string => words.replace(SPOKEN_WORD, (word) => { const foods = SPOKEN[word.toLowerCase()]; return foods.includes(word.toLowerCase()) ? foods : `${word} ${foods}`; }).replace(/\s+/g, " ");
/** The words that say what is in it. */
export const inIt = (words: string): string => spoken(withTheirFoods(named(words))).trim();
/** The foods behind the words of a list, when what it is free of is already taken out. */
export const withFoods = (words: string): string => spoken(withTheirFoods(words)).trim();
/** The same without the foods of a dish: "mayo" stays "mayo". */
export const named = (words: string): string => words.replace(/[\u2010\u2011]/g, "-").replace(NOT_IN_IT, (free: string, at: number, all: string) => kept(free, at, all) ? free.replace(DENYING, " ") : " ").replace(/\s+/g, " ");
/** What a person asks not to have in it: every product that comes back is still judged by itself, so here all words before "free" count. */
export const wanted = (query: string): string => inIt(query.replace(new RegExp(`\\p{L}+(?:\\s(?:and|or|&)\\s\\p{L}+)*[\\s-]free\\b${GRATIS}`, "giu"), " "));

const CONTENTS = /\b(?:contains?|contents?|compos(?:ed|ition)|ingredients?|allerg\w+|suitable|made (?:with|from|of|using|in|on)|(?:packed|loaded|filled|topped|coated|covered) with|with (?:real|whole|crunchy|roasted|added|chunks|pieces|bits)|in (?:each|every) (?:bite|bar|spoon\w*|scoop|jar|serving)|traces?|process(?:es|ed)|handles|facilit(?:y|ies)|equipment|flavou?r\w*)\b/iu;
/** A sentence ends at a full stop, before a word with a capital. "Whey conc. (milk)", "Vit. C, peanut" and "Oats. Peanuts. Salt." go on. */
const ENDS = /\s•\s|[.!?]\s+(?=\p{Lu}[\p{L}'’-]*[\s,:](?!\p{Lu}?\p{L}*\.))/u;
/** "Mix it with water, milk or juice" names what you add yourself, and only these drinks and plain foods are taken for that, after a word that tells you to mix. All else that a shop names next to its product counts as in it: "great with tea, peanuts and dates in one bar". */
const DOSE = "\\(?(?:it|them|this|these|one|two|half|an?|the|your|or|up|\\d+(?:\\s?(?:g|grams?))?|scoops?|servings?|teaspoons?|tablespoons?|tsp|tbsp|powder|bars?|product|creatine|well|daily|once|twice|day|hot|cold|warm|as|is|together|straight|easily|instantly|perfectly|nicely|also|just)\\)?";
const DRINKS = "(?:(?:vanilla\\s)?ice\\scream|whipped\\scream|custard|water|ice|milks?|milkshakes?|juices?|tea|smoothies?|shakes?|drinks?|beverages?|liquids?|yogh?urts?|oatmeal|porridge|cereals?|soups?|food|meals?|breakfast)(?=\\s*(?:[,.;!?)]|$)|\\s(?:and|or|to|for|before|after|once|twice|daily|until|per|as|if|when|at|every|each|then|while)\\b)";
const ONE_DRINK = `(?:(?:\\d+\\s?(?:ml|(?:fl\\s)?oz|g|cups?)|an?|the|your|some|any|of|cold|hot|warm|iced|cool|fresh|favou?rite|scoop|dollop|glass|cup|bowl|splash|skim(?:med)?|whole|low[\\s-]?fat|plant|oat|soya?|rice|coconut|almond|nut|peanut|fruit|orange|apple)\\s){0,6}${DRINKS}`;
const LEAD = "(?:(?:^|[.!?;,]\\s|\\b(?:simply|just|then|or|and|also|you\\scan|directions?:?|use:?|suggestions?:?)\\s)(?:add|mix|blend|stir|shake|dissolve|cook|boil|simmer|enjoy|serve)|\\b(?:(?:can|may|should)\\s(?:also\\s)?be|when|best)\\s(?:mixed|stirred|blended|shaken|dissolved|added|served|enjoyed)|\\b(?:mix|blend|dissolv)(?:es|s))";
const MIXED_WITH = new RegExp(`(?<=${LEAD}(?:\\s${DOSE}){0,12}\\s(?:with|in|into|on|onto|over|to)\\s)${ONE_DRINK}(?:,?\\s(?:(?:and|or)\\s)?${ONE_DRINK})*`, "giu");
/** "Enjoy cold with whole milk and cocoa inside": what is in there already is nothing that you add. */
const IN_THERE = /\b(?:inside|included|already|built[\s-]in|needed|(?:every|each|single|one|this|our|the)\s(?:bar|can|bottle|carton|pack(?:et)?|pouch|bag|box|jar|pot|tub|mix|blend)|in\s(?:it|one))\b/i;
/** What it is compared with, or where a thing is found in nature: one food goes, and all that follows counts. "Instead of soy we use egg white" has egg. */
const NATURE = "(?:(?:red|white|lean|oily|fatty|animal|dairy)\\s)?(?:meats?|beef|pork|poultry|chicken|fish|salmon|herring|tuna|seafood|eggs?|milk|dairy|cheese|foods?|products?|sources|plants|nature)";
const BESIDES = new RegExp(`\\b(?:found|occurs?|occurring)\\s(?:\\w+\\s){0,2}?in\\s${NATURE}(?:(?:,|,?\\s(?:and|or|like|such as))\\s${NATURE})*\\b|\\b(?:instead of|unlike|alternative to|substitute for|replace(?:s|ment for)?|equivalent (?:to|of)|as much (?:protein|creatine|calcium|iron|fib(?:re|er)|omega[\\s-]3|vitamin \\w+) as)\\s(?:(?:an?|the|\\d+|two|three|four|six|half|real|whole|normal|regular|traditional|animal|cow['’]?s?)\\s){0,2}[\\p{L}\\d'’-]+`, "giu");
const apart = (said: string): string => (IN_THERE.test(said) ? said : said.replace(MIXED_WITH, " ")).replace(BESIDES, " ").trim();
const LETTERS: Record<string, string> = { nbsp: " ", amp: "&", apos: "'", lsquo: "'", rsquo: "'", quot: '"', ldquo: '"', rdquo: '"', ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "•", lt: " ", gt: " ", frac12: "1/2", deg: "°", trade: "", reg: "", copy: "" };
const letter = (all: string, code: string): string => {
  const at = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : code.startsWith("#") ? Number(code.slice(1)) : NaN;
  return at > 0 && at < 0x10ffff ? String.fromCodePoint(at) : LETTERS[code.toLowerCase()] ?? (/^[a-z](?:acute|grave|circ|uml|cedil|tilde|ring)$/i.test(code) ? code[0] : all);
};
/** The plain words of a description. A paragraph, a line and a bullet end what was said, and so does a cell of a table: "No preservatives" says nothing of the noodles in the next bullet. */
export const textOf = (description: string): string => {
  // The styles of a long page go first: its warning stands at the end.
  const text = description.slice(0, 500_000).replace(/<!--[^<>]*>/g, " ").replace(/(<|&lt;)(\/?[a-z][a-z\d]*)\b[^<>&]*(?:&(?!lt;|gt;)[^<>&]*)*(>|&gt;)/gi, "$1$2$3").slice(0, 50_000), html = /<\/?[a-z][^<>]*>/i.test(text);
  return (html ? text : text.replace(/[^\S\n]+/g, " ").replace(/ ?\n[ \n]*(?:(?<=\n ?)\n ?|(?=[\p{Lu}\d•*✓✔–-]))/gu, " • "))
    .replace(/<\/?t[dh]\b[^<>]*>/gi, " | ").replace(/<\/?(?:p|li|ul|ol|br|hr|div|h[1-6]|tr|table|section|dd|dt|dl|blockquote)\b[^<>]*>/gi, " • ").replace(/<[!/]?[a-z-][^<>]*>/gi, " ")
    .replace(/&(#x?[\da-f]{1,6}|[a-z]+\d*);/gi, letter).replace(/[‘’ʼ´`]/g, "'").replace(/[™℠]/g, "").normalize("NFKD").replace(/\p{M}/gu, "").replace(/[<>]/g, " ").replace(/[\u2010-\u2012]/g, "-")
    .replace(/\s'?n'?\s(?=\p{L})/giu, " and ").replace(/(?<=\p{L})-and-(?=\p{L})/giu, " and ").replace(/\b(is|are|do|does|ca|wo|was|should)nt\b/gi, "$1n't").replace(/\s+/g, " ").replace(/ ?•[ •]*/g, " • ").replace(/ ?\|[ |]*/g, " | ").trim().replace(/^[ •|]+|[ •|]+$/g, "");
};
/** Words of a label that the food rules do not know, and the food that they name. */
const ON_A_LABEL: readonly (readonly [RegExp, string])[] = [
  [/\b(?:gluten|wheat|lactose|dairy|milk|eggs?|(?:tree\s)?nuts?|peanuts?|soya?|sesame|fish|shellfish)[\s-](?:(?:sensitiv|intoleran)\w+|allerg(?:y|ies|ic)\b)/gi, " "], [/\bcrustacean shellfish\b/gi, "shellfish"], [/\bsoy\s?beans\b/gi, "soy"],
  [/\b(traces? of|may contain|contains?) (?:stray |other )?(?:cereals?|(?:cereal )?grains?)\b/gi, "$1 wheat"], [/\bwheat-?\s?grass\b|\btriticum\b/gi, "wheat"], [/\b(?:enriched|(?:un)?bleached)\s(?:\w+\s)?flour\b/gi, "wheat flour"], [/\bhordeum\b/gi, "barley"], [/\bhydroly[sz]ed vegetable protein\b/gi, "wheat soy"], [/\b(?:textured )?vegetable protein\b/gi, "wheat soy"], [/\bfrom cereals?\b|\bbrewer['’]?s'? yeast\b|\bmodified (?:food )?starch\b(?!\s?\((?:corn|maize|tapioca|potato|rice)\b)|\boat (?:fib(?:er|re)|bran|beta)\b/gi, "wheat"], [/\bglycine max\b/gi, "soy"], [/\bisinglass\b/gi, "fish"],
  [/\bmollus[ck]s?\b/gi, "mussels"], [/\bcrustacean?s?\b|\bchitosan\b|\bchitin\b/gi, "shrimp"], [/\boyster-?shells?\b|\bsea\s?shells?\b/gi, "oyster"], [/\bglucosamine\b|\bchondroitin\b/gi, "fish shrimp"], [/\bmarine\b/gi, "fish"], [/\begg-?shells?\b/gi, "egg"],
  [/\blactoferrin\b|\blactium\b|\bglycomacropeptides?\b|\bmfgm\b|\blactoglobulins?\b|\bblg\b|\bprecision ferment\w*/gi, "milk"], [/(?<!\bsunflower )\b(?:lecithins?|e\s?322)\b|\bphosph(?:olipids?|atidyl\w+)\b|\bphytosomes?\b|\bmenaquinone\b|\bmk-?\s?7\b|\bisoflavones?\b|\bsoja\w*/gi, "soy"],
];
/** What a description says about what is in it. All of it counts, however it is said, because a shop sends no label: only what stands beside the product goes. */
export const contentsOf = (description: string): string[] =>
  inIt(ON_A_LABEL.reduce((said, [words, food]) => said.replace(words, food), cameWith(textOf(description)))).split(ENDS).map((said) => CONTENTS.test(said) ? said : apart(said)).filter(Boolean);

/** One form for one and for many, and for two ways to write it: "eggs" and "egg", "cherries" and "cherry", "leaves" and "leaf", "chilies" and "chilli", "yoghurt" and "yogurt". */
const one = (word: string) => word.replace(/(?<=..)(?<!s)s$/, "").replace(/ie$/, "y").replace(/(?<=..)e$/, "").replace(/(?<=..)f$/, "v").replace(/(?<=..)y$/, "i").replace(/ll/g, "l").replace(/gh/g, "g");
/** Every kind of it: with cheese on their Avoid list, "cheddar" is one. */
const KINDS_OF: readonly (readonly [string, RegExp])[] = [["cheese", /\b(?:cheddar|mozzarella|parmesan|feta|ricotta|brie|gouda|halloumi|provolone|swiss(?=\s*(?:,|and\b|on\b|&|slices?)))\b/gi], ["bread", /\b(?:bagels?|buns?|toast|baguettes?|sourdough|ciabatta|focaccia|brioche|loaf|loaves|naan|pitas?)\b/gi], ["pasta", /\b(?:spaghetti|penne|fusilli|macaroni|linguine|fettuccine|rigatoni|lasagn[ae]|ravioli|tortellini)\b/gi], ["nuts", /\b(?:peanuts?|almonds?|cashews?|walnuts?|pecans?|pistachios?|hazelnuts?|macadamias?)\b/gi]];
const plainWords = (words: string) => ` ${words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim().split(" ").map(one).join(" ")} `;
/** "No mushrooms.", "Made without cilantro", "No onions or garlic", when nothing else is said there. Not "No | Mushrooms", "No - turkey", "No mushrooms?" and "No mushrooms on request". */
const SAYS_NONE = /^[^\p{L}]*(?:(?:it|they|(?:these|this|our)(?:\s\p{L}+)?)\s)?(?:(?:made|contains?|has|have|there\s(?:is|are))\s)?(?:with\s)?(?:no|without)\s(?=(?:[\p{L}\d\s'’-]|,\s(?=(?:and\s|or\s)?no\s))+[\s,.!•|]*$)(?![-–]|.*\s[-–]\s)/iu;
/** The foods on their Avoid list that these words name, also inside a longer name: "salmon" in "Smoked Salmon Jerky". */
export function avoidedIn(said: readonly string[], avoided: Iterable<string>): string[] {
  const told = said.flatMap((one) => one.split(/(?<=[.!?;|•])\s+/)).map((one) => ({ none: SAYS_NONE.test(one) ? one.replace(SAYS_NONE, "").replace(/\sin\s(?:it|them|here)\W*$/i, "").split(/,?\s(?:(?:and|or)\s)?no\s|\sor\s(?=\p{L}+(?:\s\p{L}+)?\W*$)/iu).map(plainWords) : [], words: plainWords(one), kinds: plainWords(KINDS_OF.reduce((all, [kind, its]) => all.replace(its, `$& ${kind}`), one)) }));
  return [...avoided].filter((name) => { const food = plainWords(name), left = told.filter(({ none }) => !none.includes(food)), has = (all: string[]) => all.join("").replace(/\s+/g, " ").includes(food); return has(left.map(({ words }) => words)) || has(left.map(({ kinds }) => kinds)); });
}
