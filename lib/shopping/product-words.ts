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
const FOOD = "snacks?|foods?|granolas?|muesli|cereals?|oats?|oatmeal|porridge|bars?|bites?|balls?|cookies?|biscuits?|brownies?|cakes?|cupcakes?|muffins?|pancakes?|waffles?|crackers?|crisps|chips|pretzels?|popcorn|breads?|buns?|rolls?|bagels?|wraps?|tortillas?|pizzas?|pasta|noodles?|spaghetti|macaroni|flour|mix|batter|dough|crumbs|breadcrumbs|chocolates?|cand(?:y|ies)|sweets|gumm(?:y|ies)|gum|marshmallows?|desserts?|puddings?|ice cream|sorbet|yogh?urts?|cheeses?|milk|creamers?|butter|spreads?|margarine|mayo(?:nnaise)?|dressings?|sauces?|ketchup|pesto|hummus|dips?|soups?|broth|stock|seasonings?|spices?|syrups?|jams?|honey|drinks?|beverages?|juices?|smoothies|shakes?|tea|beers?|wine|powders?|supplements?|vitamins?|multivitamins?|capsules|tablets|softgels|whey|collagen|creatine|protein|omega[\\s-]3|probiotics?|fibre|fiber|formula|sausages?|burgers?|nuggets|jerky|meatballs|patties|trail mix|fruits?|raisins|dates|treats?|recipes|meals?|diets?|options?|products?|facility|facilities|factory|kitchens?|bakery|environment";
const ABOUT_FOOD = `(?=(?:[\\s-]*[&+,]|[\\s-]+(?:${HOW})\\b){0,6}(?:[\\s-]+(?:${FOOD})\\b|\\s*(?:[.;:!?()|/]|$)))`;
/** What is not in it, one word at a time: "peanut-free", "no added sugar". A word next to it can be what it is made of: "Peanut & Gluten-Free Granola", "Zero Sugar/Milk Chocolate". Only "gluten and dairy free" can be read in one way. */
const NOT_IN_IT = new RegExp(`(?:(?:gluten|dairy|lactose)\\s?(?:and|&|/)\\s?){0,3}\\b(?:${GROUP}[\\s-]free\\b${GRATIS}|${ONE}[\\s-]free\\b${ABOUT_FOOD})|\\bfree\\s(?:of|from):?\\s${LIST}|\\b(?:without|no|(?:does|do)\\snot\\scontain)\\s${LIST}(?!\\slike\\b)`, "giu");
/** "Not peanut free" and "we cannot guarantee, however, that it is free from nuts" promise nothing. "Not only", "does not contain nuts and is gluten free" and "not fried, gluten free" do. */
const NEGATED = /\b(?:not(?!\sonly\b)|cannot|never|unable|non-?\s?$)|n['’]t\b/i, PROMISES = /\b(?:guarante|promis|claim|certif|ensur|sure\b|call\b|say\b)/i;
function promisesNothing(before: string): boolean {
  const said = before.split(/[.!?;|]/).at(-1)!.replace(/\b(?:does|do)(?:\snot|n['’]t)\scontain\b/gi, " "), part = said.split(/[,:()–—]|\s-\s/).at(-1)!;
  return NEGATED.test(part) || (NEGATED.test(said) && PROMISES.test(said));
}
/** "Gluten free" with "not" before it speaks of gluten. */
const DENYING = /\b(?:free(?:\s(?:of|from))?|no|without|do(?:es)?\snot\scontain)\b/gi;
/** "Peanut-free: No." */
const SAYS_NO = /^\s*[:=?(–—-]+\s*(?:no|not|false|n\/a|✗|✘|❌)(?!\p{L})/iu;
/** The words that say what is in it. */
export const inIt = (words: string): string => words.replace(/\s+/g, " ").replace(NOT_IN_IT, (free: string, at: number, all: string) => promisesNothing(all.slice(Math.max(0, at - 120), at)) || SAYS_NO.test(all.slice(at + free.length, at + free.length + 12)) ? free.replace(DENYING, " ") : " ").trim();
/** What a person asks not to have in it: every product that comes back is still judged by itself, so here all words before "free" count. */
export const wanted = (query: string): string => inIt(query.replace(new RegExp(`\\p{L}+(?:\\s(?:and|or|&)\\s\\p{L}+)*[\\s-]free\\b${GRATIS}`, "giu"), " "));

const CONTENTS = /\b(?:contains?|contents?|compos(?:ed|ition)|ingredients?|allerg\w+|suitable|made (?:with|from|of|using|in|on)|(?:packed|loaded|filled|topped|coated|covered) with|with (?:real|whole|crunchy|roasted|added|chunks|pieces|bits)|in (?:each|every) (?:bite|bar|spoon\w*|scoop|jar|serving)|traces?|process(?:es|ed)|handles|facilit(?:y|ies)|equipment|flavou?r\w*)\b/iu;
/** A sentence ends at a full stop, before a word with a capital. "Whey conc. (milk)", "Vit. C, peanut" and "Oats. Peanuts. Salt." go on. */
const ENDS = /[.!?]\s+(?=\p{Lu}[\p{L}'’-]*[\s,:](?!\p{Lu}?\p{L}*\.))/u;
/** What goes with it, where else it is found and what it takes the place of is not in it: "mix it with milk", "great on toast", "found in meat and fish". */
const DOSE = "\\(?(?:it|them|this|these|one|two|half|an?|the|your|or|up|\\d+(?:\\s?(?:g|grams?))?|scoops?|servings?|teaspoons?|tablespoons?|tsp|tbsp|powder|bars?|product|creatine|whey|protein|well|daily|once|twice|day|hot|cold|warm|as|is|together|straight|easily)\\)?";
const PLACE = "(?:with|in|into|on(?!\\sthe\\s(?:go|move|road|run)\\b)|onto|over|alongside)\\b";
/** "Mix with water, milk or juice" goes on after a comma. In "great in smoothies, with milk protein" the milk is in it. */
const TO_COMMA = "[^.!?;,]*", listWith = (last: string) => `${TO_COMMA}(?:,(?!\\s(?:and\\s)?(?:with|made|plus|has|contains?|now)\\b)(?=[^.!?;]*\\s(?:${last})\\s)${TO_COMMA})*`, TO_OR = listWith("or");
const BESIDES = new RegExp([`(?:^|,\\s)\\W*(?:(?:simply|just|then|or|and|also|you can|to use|directions?|how to use|suggested use|serving suggestions?)\\W+)*(?:add\\b(?!\\sed)|(?:mix|blend|stir|shake|dissolve|enjoy|serve|pair|sprinkle|spread|take|use|try|eat|drink)(?:\\s${DOSE})*\\s(?:to\\b|${PLACE}))${TO_OR}`,
  `\\b(?:(?:(?:can|may|should)\\s(?:also\\s)?be|when)\\s(?:mixed|stirred|blended|shaken|dissolved|added)|(?:mix|blend|dissolv|work)(?:es|s)|pour)(?:\\s(?:well|easily|instantly|great|also|just))*\\s(?:to\\b|${PLACE})${TO_OR}`,
  `\\b(?:goes|go|pairs?|great|perfect|ideal|delicious|lovely|good|tasty|nice)\\s(?:(?:well|great|perfectly|nicely|mixed|stirred|blended|served|sprinkled|eaten)\\s)*(?:with\\b${listWith("and|or")}|${PLACE})`,
  "\\b(?:found|occurs?|occurring)\\s(?:\\w+\\s){0,2}?in\\b(?!\\s(?:our|this|these|every|each)\\b)", "\\b(?:foods?|sources)\\s(?:like|such as)\\b", "\\b(?:instead of|alternative to|substitute for|equivalent (?:to|of)|as much \\w+ as)\\b"].map((form) => `(?:${form})${TO_COMMA}`).join("|"), "giu");
/** What a description says about what is in it. All of it counts, however it is said, because a shop sends no label: only what stands beside the product goes. */
export const contentsOf = (description: string): string[] =>
  inIt(description.slice(0, 50_000).replace(/<[^<>]*>/g, " ")).split(ENDS).map((said) => CONTENTS.test(said) ? said : said.replace(BESIDES, " ").trim()).filter(Boolean);

/** One form for one and for many, and for two ways to write it: "eggs" and "egg", "cherries" and "cherry", "leaves" and "leaf", "chilies" and "chilli", "yoghurt" and "yogurt". */
const one = (word: string) => word.replace(/(?<=..)(?<!s)s$/, "").replace(/ie$/, "y").replace(/(?<=..)e$/, "").replace(/(?<=..)f$/, "v").replace(/(?<=..)y$/, "i").replace(/ll/g, "l").replace(/gh/g, "g");
const plainWords = (words: string) => ` ${words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim().split(" ").map(one).join(" ")} `;
/** The foods on their Avoid list that these words name, also inside a longer name: "salmon" in "Smoked Salmon Jerky". */
export function avoidedIn(words: string, avoided: Iterable<string>): string[] {
  const text = plainWords(words);
  return [...avoided].filter((name) => text.includes(plainWords(name)));
}
