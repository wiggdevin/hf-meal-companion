/** What the words of a search, and of a product in a shop, say: what the app does not look for, and which of them the food rules can judge. */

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
export const refused = (words: string): boolean => NEVER.test(words) || (ALCOHOL.test(words.replace(NO_DRINK, " ")) && !/\b(?:alcohol[\s-]?free|non[\s-]?alcoholic)\b/i.test(words));

const NUMBERS = /\+?\d[\d\s().-]{7,}\d/g;
/** "+31 6 1234 5678", "06 12 34 56 78" and "555-010-0222". Not a barcode, and not the sizes of a set: "5-10-15-20-25 lb". */
const telephone = (run: string): boolean => { const digits = run.replace(/\D/g, "").length; return digits >= 9 && (/^\d{10}$/.test(run) || (/\D/.test(run) && /^\(?0|\d{3}/.test(run))); };
/** An address, a telephone number, or words about a person: not the name of a product, so they do not go to the shops. "My Protein" is a brand. */
export const personal = (words: string): boolean => /\S@\S|\bat\s\S+\sdot\s|\bI(?:['’]?m|['’]ve|\s(?:am|have|had|take|need|want))\b|\b(?:my(?!\sprotein\b)|our|pregnant|diagnosed)\b|\d\s(?:\w+\s){1,2}(?:street|avenue|boulevard)\b/i.test(words)
  || (words.match(NUMBERS) ?? []).some((run) => telephone(run.trim()));

/** What a name can say that it is free of. A named food is never one of these: in "Smoked Salmon Free Dispatch" the salmon is in it and the dispatch is free. */
const GROUP = "(?:gluten|dairy|lactose|(?:(?:added|artificial|refined)\\s)?sugars?)", ONE = "(?:tree\\snut|nut|peanut|egg|soya?|wheat|milk|fish|shellfish|sesame|meat|pork|alcohol|corn|yeast|onion|garlic|gelatine?)";
const MANY = "(?:tree\\snuts|nuts|peanuts|eggs|soya?|wheat|milk|fish|shellfish|sesame|meat|pork|alcohol|corn|yeast|onions?|garlic|gelatine?)";
const END = "(?=\\s*(?:[.,;:!?()|]|$)|\\sor\\s)", ANY = `(?:(?:added|any|all)\\s)?(?:${GROUP}|${MANY}|${ONE}${END})\\b`;
/** "Free from gluten, soy and peanuts." When the list ends as one, all of it counts, and nothing else: in "free from gluten, peanut & caramel" only the gluten does. */
const LIST = `${ANY}(?:(?:,\\s${ANY})*,?\\s(?:and|or|&)\\s${ANY}${END})?`;
/** After "free" these say that something costs nothing. */
const GRATIS = "(?![\\s-]+(?:(?:[\\p{L}\\d-]+\\s+){0,3}(?:ship\\w*|deliver\\w*|dispatch|postage|courier|returns?|samples?|gifts?|trials?|shakers?)|bonus|extra|with|when|over|from|of)\\b)";
/** "Egg free" is about the egg only when nothing follows, or something to eat: "Egg Free Range" and "Peanut Free Next Day Courier" are not. A word that is not here leaves the product out for the one who may not eat it. */
const HOW = "vegan|vegetarian|organic|natural|raw|crunchy|crispy|chewy|soft|mini|baked|oven|roasted|rolled|whole|dark|white|plain|salted|low|high|zero|carb|keto|paleo|protein|breakfast|school|kids?|gluten|dairy|lactose|nut|egg|soya?|wheat|sugar|free|chocolate|vanilla|fruit|oat|rice|corn|almond|coconut|and|plus";
const FOOD = "snacks?|foods?|granolas?|muesli|cereals?|oats?|oatmeal|porridge|bars?|bites?|balls?|cookies?|biscuits?|brownies?|cakes?|cupcakes?|muffins?|pancakes?|waffles?|crackers?|crisps|chips|pretzels?|popcorn|breads?|buns?|rolls?|bagels?|wraps?|tortillas?|pizzas?|pasta|noodles?|spaghetti|macaroni|flour|mix|batter|dough|crumbs|breadcrumbs|chocolates?|cand(?:y|ies)|sweets|gumm(?:y|ies)|gum|marshmallows?|desserts?|puddings?|ice cream|sorbet|yogh?urts?|cheeses?|milk|creamers?|butter|spreads?|margarine|mayo(?:nnaise)?|dressings?|sauces?|ketchup|pesto|hummus|dips?|soups?|broth|stock|seasonings?|spices?|syrups?|jams?|honey|drinks?|beverages?|juices?|smoothies|shakes?|tea|beers?|wine|powders?|supplements?|vitamins?|multivitamins?|capsules|tablets|softgels|whey|collagen|creatine|protein|omega[\\s-]3|probiotics?|fibre|fiber|formula|sausages?|burgers?|nuggets|jerky|meatballs|patties|trail mix|fruits?|raisins|dates|treats?|recipes|meals?|diets?|options?|products?|glucosamine|alternatives?|substitutes?|replace(?:r|ment)s?|facility|facilities|factory|kitchens?|bakery|environment";
const ABOUT_FOOD = `(?=(?:[\\s-]*[&+,]|[\\s-]+(?:${HOW})\\b){0,6}(?:[\\s-]+(?:${FOOD})\\b|\\s*(?:[.;:!?()|/]|$)))`;
/** What is not in it, one word at a time: "peanut-free", "no added sugar". A word next to it can be what it is made of: "Peanut & Gluten-Free Granola", "Zero Sugar/Milk Chocolate". Only "gluten and dairy free" can be read in one way. A "vegan egg replacer" has no egg, and an "egg substitute" can be egg white. */
const NOT_IN_IT = new RegExp(`(?:(?:gluten|dairy|lactose)\\s?(?:and|&|/)\\s?){0,3}\\b(?:${GROUP}[\\s-]free\\b${GRATIS}|${ONE}[\\s-]free\\b${ABOUT_FOOD})|\\bfree\\s(?:of|from):?\\s${LIST}|(?<=\\bvegan\\s(?:[\\p{L}-]+\\s){0,2})(?:eggs?|milk|cheese|butter|cream|yogh?urt|meat|beef|chicken|fish|tuna|salmon)\\s(?:replacer|replacement|substitute|alternative)\\b|\\b(?:without|no|(?:does|do)\\snot\\scontain)\\s${LIST}(?!\\s(?:like|needed|required|necessary)\\b)`, "giu");
/** "Not peanut free", "almost dairy free", "with or without nuts" and "we cannot guarantee, however, that it is free from nuts" promise nothing. "Not only", "does not contain nuts and is gluten free" and "not fried, gluten free" do. */
const NEGATED = /\b(?:not(?!\sonly\b)|cannot|never|hardly|barely|unable|non-?\s?$|no\s(?:longer|more)|used\sto|was|were|formerly|almost|nearly|virtually|practically|mostly|\d{1,2}(?:\.\d+)?\s?%|with\s?(?:\/|or|and)\s?$|available|other|looking\sfor|want|need|prefer)|n['’]t\b/i, PROMISES = /\b(?:guarante|promis|claim|certif|ensur|sure\b|call\b|say\b)/i;
function promisesNothing(before: string): boolean {
  const said = before.split(/[.!?;|]/).at(-1)!.replace(/\b(?:does|do)(?:\snot|n['’]t)\scontain\b/gi, " "), part = said.split(/[,:()–—]|\s-\s/).at(-1)!;
  return NEGATED.test(part) || (NEGATED.test(said) && PROMISES.test(said));
}
/** "Gluten free" with "not" before it speaks of gluten. */
const DENYING = /\b(?:free(?:\s(?:of|from))?|no|without|do(?:es)?\snot\scontain)\b/gi;
/** "Peanut-free: No.", "Peanut-free | No" and, from two cells of a table, "Peanut-free No". */
const SAYS_NO = /^\s*(?:[:=?(|–—-]+\s*(?:sadly\s|sorry,?\s)?(?:[Nn][Oo](?:pe)?|[Nn]ot|NOT|[Ss]oon|N|[Ff]alse|FALSE|[Nn]\/[Aa]|0|[Uu]nknown|✗|✘|❌)(?!\p{L})|(?:No|NO)(?=\s*(?:$|[.;,|]|\p{Lu})))/u;
/** "Gluten free: this one is not", "Peanut free: only the vanilla one", "Peanut free bars are also available". */
const TAKES_BACK = /^(?:\s*[:=?(|–—-]+[^.!?;]{0,60}\b(?:not|only|never|except)\b|(?:\s[\p{L}-]+){1,4}\savailable\b)/iu;
const kept = (free: string, at: number, all: string) => { const after = all.slice(at + free.length, at + free.length + 80); return promisesNothing(all.slice(Math.max(0, at - 120), at)) || SAYS_NO.test(after) || TAKES_BACK.test(after); };
/** A shop also says "cheesy" or "halloumi", and the food rules know "cheese". */
const SPOKEN: Record<string, string> = {
  peanutty: "peanut", pb: "peanut butter", pb2: "peanut butter", "monkey nuts": "peanuts", satay: "peanut satay", cheesy: "cheese", halloumi: "cheese", buttery: "butter", milky: "milk", latte: "milk", colostrum: "milk", skyr: "yogurt", eggy: "egg", aioli: "egg", hollandaise: "egg butter",
  halva: "sesame", halwa: "sesame", bonito: "fish", surimi: "fish", caviar: "fish", "marine collagen": "fish collagen", panko: "wheat", udon: "wheat", pita: "wheat", pretzels: "wheat", pretzel: "wheat", "digestive biscuits": "wheat biscuits", "soy sauce": "soy wheat",
  quark: "milk", labneh: "milk", kippers: "fish", pilchards: "fish", monkfish: "fish", whitebait: "fish", turbot: "fish", branzino: "fish", sushi: "fish", seafood: "fish shrimp", paella: "fish shrimp", bouillabaisse: "fish shrimp", scampi: "shrimp", langoustines: "shrimp", langostino: "shrimp", moules: "mussels", cuttlefish: "squid", natto: "soy", teriyaki: "soy wheat", hoisin: "soy wheat sesame", "flour tortilla": "wheat tortilla", "flour tortillas": "wheat tortillas",
};
const SPOKEN_WORD = new RegExp(`\\b(?:${Object.keys(SPOKEN).join("|")})\\b(?!\\s(?:soft|smooth)\\b)`, "gi");
const spoken = (words: string): string => words.replace(SPOKEN_WORD, (word) => SPOKEN[word.toLowerCase()]).replace(/\s+/g, " ");
/** The words that say what is in it. */
export const inIt = (words: string): string => spoken(words).replace(NOT_IN_IT, (free: string, at: number, all: string) => kept(free, at, all) ? free.replace(DENYING, " ") : " ").trim();
/** What a person asks not to have in it: every product that comes back is still judged by itself, so here all words before "free" count. */
export const wanted = (query: string): string => inIt(query.replace(new RegExp(`\\p{L}+(?:\\s(?:and|or|&)\\s\\p{L}+)*[\\s-]free\\b${GRATIS}`, "giu"), " "));

const CONTENTS = /\b(?:contains?|contents?|compos(?:ed|ition)|ingredients?|allerg\w+|suitable|made (?:with|from|of|using|in|on)|(?:packed|loaded|filled|topped|coated|covered) with|with (?:real|whole|crunchy|roasted|added|chunks|pieces|bits)|in (?:each|every) (?:bite|bar|spoon\w*|scoop|jar|serving)|traces?|process(?:es|ed)|handles|facilit(?:y|ies)|equipment|flavou?r\w*)\b/iu;
/** A sentence ends at a full stop, before a word with a capital. "Whey conc. (milk)", "Vit. C, peanut" and "Oats. Peanuts. Salt." go on. */
const ENDS = /[.!?]\s+(?=\p{Lu}[\p{L}'’-]*[\s,:](?!\p{Lu}?\p{L}*\.))/u;
/** "Mix it with water, milk or juice" names what you add yourself, and only these drinks and plain foods are taken for that, after a word that tells you to mix. All else that a shop names next to its product counts as in it: "great with tea, peanuts and dates in one bar". */
const DOSE = "\\(?(?:it|them|this|these|one|two|half|an?|the|your|or|up|\\d+(?:\\s?(?:g|grams?))?|scoops?|servings?|teaspoons?|tablespoons?|tsp|tbsp|powder|bars?|product|creatine|well|daily|once|twice|day|hot|cold|warm|as|is|together|straight|easily|instantly|perfectly|nicely|also|just)\\)?";
const DRINKS = "(?:water|ice|milks?|milkshakes?|juices?|tea|smoothies?|shakes?|drinks?|beverages?|liquids?|yogh?urts?|oatmeal|porridge|cereals?|soups?|food|meals?|breakfast)(?=\\s*(?:[,.;!?)]|$)|\\s(?:and|or|to|for|before|after|once|twice|daily|until|per|as|if|when|at|every|each|then|while)\\b)";
const ONE_DRINK = `(?:(?:\\d+\\s?(?:ml|(?:fl\\s)?oz|g|cups?)|an?|the|your|some|any|of|cold|hot|warm|iced|cool|fresh|favou?rite|glass|cup|bowl|splash|skim(?:med)?|whole|low[\\s-]?fat|plant|oat|soya?|rice|coconut|almond|nut|peanut|fruit|orange|apple)\\s){0,6}${DRINKS}`;
const LEAD = "(?:(?:^|[.!?;,]\\s|\\b(?:simply|just|then|or|and|also|you\\scan|directions?:?|use:?|suggestions?:?)\\s)(?:add|mix|blend|stir|shake|dissolve|cook|boil|simmer|enjoy|serve)|\\b(?:(?:can|may|should)\\s(?:also\\s)?be|when|best)\\s(?:mixed|stirred|blended|shaken|dissolved|added|served|enjoyed)|\\b(?:mix|blend|dissolv)(?:es|s))";
const MIXED_WITH = new RegExp(`(?<=${LEAD}(?:\\s${DOSE}){0,12}\\s(?:with|in|into|on|onto|over|to)\\s)${ONE_DRINK}(?:,?\\s(?:(?:and|or)\\s)?${ONE_DRINK})*`, "giu");
/** "Enjoy cold with whole milk and cocoa inside": what is in there already is nothing that you add. */
const IN_THERE = /\b(?:inside|included|already|built[\s-]in|needed|(?:every|each|single|one|this|our|the)\s(?:bar|can|bottle|carton|pack(?:et)?|pouch|bag|box|jar|pot|tub|mix|blend)|in\s(?:it|one))\b/i;
/** What it is compared with, or where a thing is found in nature: one food goes, and all that follows counts. "Instead of soy we use egg white" has egg. */
const NATURE = "(?:(?:red|white|lean|oily|fatty|animal|dairy)\\s)?(?:meats?|beef|pork|poultry|chicken|fish|salmon|herring|tuna|seafood|eggs?|milk|dairy|cheese|foods?|products?|sources|plants|nature)";
const BESIDES = new RegExp(`\\b(?:found|occurs?|occurring)\\s(?:\\w+\\s){0,2}?in\\s${NATURE}(?:(?:,|,?\\s(?:and|or|like|such as))\\s${NATURE})*\\b|\\b(?:instead of|unlike|alternative to|substitute for|replace(?:s|ment for)?|equivalent (?:to|of)|as much (?:protein|creatine|calcium|iron|fib(?:re|er)|omega[\\s-]3|vitamin \\w+) as)\\s(?:(?:an?|the|\\d+|two|three|four|six|half|real|whole|normal|regular|traditional|animal|cow['’]?s?)\\s){0,2}[\\p{L}\\d'’-]+`, "giu");
const apart = (said: string): string => (IN_THERE.test(said) ? said : said.replace(MIXED_WITH, " ")).replace(BESIDES, " ").trim();
const textOf = (description: string): string => description.slice(0, 50_000).replace(/<[^<>]*>/g, " ");
const CLAIM = new RegExp(`${NOT_IN_IT.source}|\\bvegan\\b(?![\\s-]+(?:customers?|friends?|people|diets?|lovers?|lifestyles?|guests?))|\\bgrain[\\s-]?(?:free|less)\\b`, "giu"), IN_A_NAME = new RegExp(`${CLAIM.source}|\\bGF\\b`, "giu");
/** "Just add water, no milk or eggs" and "no fish burps" are not about what is in it. "Contains no milk" is. */
const NOT_NEEDED = /^(?:no|without)\s(?!added\b).*\b(?:milk|eggs?|fish)\b/i, SAYS_HAS = /\b(?:contains?|made|baked|prepared)\s*$/i;
const counts = (claim: string, at: number, said: string) => !kept(claim, at, said) && (!NOT_NEEDED.test(claim) || SAYS_HAS.test(said.slice(0, at)));
/** Words that make a name speak of something else, of a choice, or of a part of it: "Bagels, Gluten Free & Regular", "Cake with Vegan Frosting", "60 Vegan Capsules". */
const ELSEWHERE = /\b(?:not|never|also|too|other|another|range|versions?|options?|optional|available|request|choose|choice|select|add(?:-?\s?ons?)?|upgrade|try|see|check|serve[ds]?|separately|sold|looking|if|can|may|might|could|soon|wish|want|need|prefer|some|most|many|few|except|only|unless|regular|classic|original|traditional|normal|instead|unlike|similar|recipes?|pairs?|goes|than|like|or|plus|unsuitable)\b|n['’]t\b|[+?✗✘❌]/i, PART_OF = /\b(?:with|using|contains?|(?:made|filled|topped|coated) (?:of|from)|on)\b/i;
const A_PART = /^[\s-]*(?:friendly\s)?(?:\w+\s){0,2}(?:frosting|icing|glaze|filling|topping|sprinkles|capsules?|caps|soft\s?gels?|tablets?|shell|leather|packaging)\b/i;
/** What its name, a flavour or an option plainly says that is not in it: "gluten free", "vegan". */
export function claimed(name: string): string {
  const said = spoken(name.slice(0, 400)), found = [...said.matchAll(IN_A_NAME)].filter((claim) => counts(claim[0], claim.index, said)); if (!found.length || name.length > 400 || ELSEWHERE.test(said.replace(IN_A_NAME, " "))) return "";
  const [first] = found, before = said.slice(0, first.index);
  return PART_OF.test(/^(?:no|without)\b/i.test(first[0]) ? before.replace(/\bcontains?\s*$/i, " ") : before) ? "" : found.filter((claim) => !A_PART.test(said.slice(claim.index + claim[0].length))).map(([claim]) => claim).join(", ");
}
/** In a description a claim counts only when its sentence says nothing else: a shop also writes "gluten free on request", "our gluten free loaf is baked in the same oven" and "the frosting is vegan". So every other word is one of these, or the name of the product. */
const PLAINLY = /(?<![\p{L}\d])(?:our|this|these|is|are|all|100(?=\s?%)|certified|(?:suitable|safe) for (?:vegans|coeliacs|celiacs)(?: and vegetarians)?|naturally|completely|totally|fully|entirely|always|guaranteed|proudly|and|:\s?yes|yes|friendly|organic|natural|raw|vegetarian|keto|paleo|kosher|halal|non-?\s?gmo|gmo[\s-]free|low[\s-](?:carb|sugar|fat)|high[\s-](?:in[\s-])?(?:protein|fib(?:er|re))|plant[\s-]based|crisp|crispy|crunchy|chewy|soft|tasty|delicious|healthy|nutritious|fresh|light|contains?|made|baked|prepared|creamy|rich|smooth|sweet|salty|in an?\s+(?:kitchen|facility|bakery)|dedicated|facility)(?![\p{L}\d'’])/giu;
const ONLY_SIGNS = /^(?:[\s,;.!()|/&•·*✓✔✅–—™®%-]|(?![❌✖🚫⛔➖👎])\p{Extended_Pictographic}|\p{Variation_Selector})*$/u;
/** Next to a list of claims these words make it a list of choices, or of other products. */
const A_CHOICE = /\b(?:classic|regular|original|traditional|normal|choose|choice|options?|versions?|variet(?:y|ies)|types?|available|menu|categor\w+|collections?|flavou?rs|shop|tags|sizes?|also|see|related|more|other)\b|:\s*$|^\W*(?:no|not|none|false|n\/a)\b|[✗✘❌]/i;
const SENTENCES = /(?<=[.!?])\s+|\s*\n\s*/, NEW_LINE = /<\/?(?:p|div|li|ul|ol|br|h\d|tr|table|section)\b[^<>]*>|\r?\n/gi, WORD = /\p{L}[\p{L}\d'’]*/gu;
const MANY_THINGS = /\b(?:kits?|bundles?|sets?|hampers?|baskets?|assort\w*|variety|samplers?|box(?:es)?|platters?|packs?|capsules?|caps|soft\s?gels?|tablets?|bags?|tins?|jars?|bottles?)\b/i;
/** The words of what it is called, before "with", and the last of them comes first: "bread" and "white" of "White Bread with Seeds". A set is more than one thing, so it has none. */
const ownWords = (title: string): string[] => MANY_THINGS.test(title) ? [] : (title.split(/[+&,(|/–—:]|\s-\s|\b(?:with|and)\b/i)[0].match(WORD) ?? []).slice(0, 12).map((word) => one(word.toLowerCase())).reverse();
/** "This granola is certified gluten free", not "our gluten free granola is delicious". After another sentence "this" and "these" can be about what that one names. */
function saysOnlyThat(said: string, own: readonly string[], first: boolean): boolean {
  const its: string[] = []; let claim = -1, last = -1;
  const rest = said.replace(CLAIM, (words, ...more) => { if (claim < 0) claim = more.find((at) => typeof at === "number")!; return " ".repeat(words.length); });
  const left = rest.replace(PLAINLY, (words) => " ".repeat(words.length)).replace(WORD, (word, at: number) => { const it = one(word.toLowerCase()); if (it !== "product" && !own.includes(it)) return word; its.push(it); last = at; return " "; });
  const verb = rest.search(/\b(?:is|are)\b/i);
  return ONLY_SIGNS.test(left) && (its.length ? (its.includes("product") || its.includes(own[0])) && last < verb && verb < claim : first || !/\b(?:this|these)\b/i.test(rest));
}
export function promised(description: string, title: string): string {
  const lines = textOf(description.slice(0, 50_000).replace(NEW_LINE, "\n")).split(SENTENCES).filter((said) => /\S/.test(said)), own = ownWords(title), out: string[] = [];
  let before = "", run: string[] = [];
  // Claims that stand together count together, by the words before and after them.
  for (const [at, line] of [...lines, ""].entries()) {
    const said = spoken(line.slice(0, 401)).replace(at ? /^$/ : /^\s*it(?: is|['’]s)\b/i, " "), found = said.length > 400 ? [] : [...said.matchAll(CLAIM)];
    if (found.length && found.every((claim) => counts(claim[0], claim.index, said)) && saysOnlyThat(said, own, at === 0)) { run.push(...found.map(([claim]) => claim)); continue; }
    if (!A_CHOICE.test(before) && !A_CHOICE.test(line)) out.push(...run);
    run = []; before = line;
  }
  return out.join(", ");
}
/** What a description says about what is in it. All of it counts, however it is said, because a shop sends no label: only what stands beside the product goes. */
export const contentsOf = (description: string): string[] =>
  inIt(textOf(description)).split(ENDS).map((said) => CONTENTS.test(said) ? said : apart(said)).filter(Boolean);

/** One form for one and for many, and for two ways to write it: "eggs" and "egg", "cherries" and "cherry", "leaves" and "leaf", "chilies" and "chilli", "yoghurt" and "yogurt". */
const one = (word: string) => word.replace(/(?<=..)(?<!s)s$/, "").replace(/ie$/, "y").replace(/(?<=..)e$/, "").replace(/(?<=..)f$/, "v").replace(/(?<=..)y$/, "i").replace(/ll/g, "l").replace(/gh/g, "g");
const plainWords = (words: string) => ` ${words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim().split(" ").map(one).join(" ")} `;
/** The foods on their Avoid list that these words name, also inside a longer name: "salmon" in "Smoked Salmon Jerky". */
export function avoidedIn(words: string, avoided: Iterable<string>): string[] {
  const text = plainWords(words);
  return [...avoided].filter((name) => text.includes(plainWords(name)));
}
