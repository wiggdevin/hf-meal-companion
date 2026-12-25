/** What the words of a search, and of a product in a shop, say: what the app does not look for, and which of them the food rules can judge. */

/** Not looked for, whoever asks: medicines, drugs and pills for weight loss or muscle, drugs, tobacco. "Tablets" and "capsules" are supplements too. */
const NEVER = new RegExp(`\\b(?:${[
  "prescription", "antibiotics?", "opioids?", "laxatives?", "diuretics?", "warfarin", "metformin", "insulin(?!\\s(?:cooler|cooling|travel)\\b)", "ibuprofen", "acetaminophen", "paracetamol", "aspirin", "naproxen",
  "(?:water|diet|slimming|keto) (?:pills?|teas?|tablets?|capsules?|patch(?:es)?)", "weight[\\s-]?loss (?:\\w+ )?(?:pills?|drugs?|injections?|supplements?|gummies|teas?|tablets?|capsules?|drops|patch(?:es)?)", "fat[\\s-]?burn(?:er|ers|ing)", "appetite suppress\\w*",
  "semaglutide", "ozempic", "wegovy", "mounjaro", "zepbound", "tirzepatide", "liraglutide", "retatrutide", "glp[\\s-]?1", "saxenda", "phentermine", "adderall", "orlistat", "senna", "colon cleans\\w*", "hcg(?!\\s(?:\\w+\\s)?tests?\\b)", "dmaa", "yohimb\\w*", "ephedr\\w*", "clen(?:buterol)?", "tren(?:bolone)?", "dnp", "dinitrophenol",
  "sarms?", "ostarine", "ligandrol", "cardarine", "rad[\\s-]?140", "mk[\\s-]?677", "hgh", "growth hormones?", "steroids?", "testosterone", "melanotan", "peptides? injections?",
  "thc", "delta[\\s-]?[89]", "cannabis", "marijuana", "kratom", "kava", "cigars?", "cigarettes?", "tobacco", "vapes?", "snus", "zyn", "nicotine"].join("|")})\\b(?![\\s-]free\\b)`, "i");
const ALCOHOL = /\b(?:beers?|wines?|champagne|prosecco|hard (?:cider|seltzer|kombucha)|vodka|whiske?y|bourbon|scotch|cognac|absinthe|gin|rum|tequila|mezcal|sangria|soju|liquors?|liqueurs?|brandy|sake)\b/i;
/** "Rum raisin", "ginger beer" and "wine vinegar" are food. A word like that says nothing about a medicine. */
const STILL_FOOD = /\b(?:vinegar|extract|raisins?|cakes?|bread|batter|sauce|gums|glass(?:es)?|cups?|racks?|openers?|bonnets?|(?:root|ginger) beer|alcohol[\s-]?free|non[\s-]?alcoholic)\b/i;
export const refused = (words: string): boolean => NEVER.test(words) || (ALCOHOL.test(words) && !STILL_FOOD.test(words));

const NUMBERS = /\+?\d[\d\s().-]{7,}\d/g;
/** "+31 6 1234 5678", "06 12 34 56 78" and "555-010-0222". Not a barcode, and not the sizes of a set: "5-10-15-20-25 lb". */
const telephone = (run: string): boolean => { const digits = run.replace(/\D/g, "").length; return digits >= 9 && (/^\d{10}$/.test(run) || (/\D/.test(run) && /^\(?0|\d{3}/.test(run))); };
/** An address, a telephone number, or words about a person: not the name of a product, so they do not go to the shops. "My Protein" is a brand. */
export const personal = (words: string): boolean => /\S@\S|\bat\s\S+\sdot\s|\bI(?:['’]?m|['’]ve|\s(?:am|have|had|take|need|want))\b|\b(?:my(?!\sprotein\b)|our|pregnant|diagnosed)\b|\d\s(?:\w+\s){1,2}(?:street|avenue|boulevard)\b/i.test(words)
  || (words.match(NUMBERS) ?? []).some((run) => telephone(run.trim()));

const WORD = "(?:(?:added|artificial|any|refined|tree)\\s)?\\p{L}+", AFTER = "(?=\\s*(?:[.,;:!?()|]|$))";
/** After "free" these say that something costs nothing, or how an animal lived: "Smoked Salmon Free Shipping", "Egg Free Range". */
const GRATIS = "(?![\\s-]+(?:(?:[\\p{L}\\d-]+\\s+){0,3}(?:ship\\w*|deliver\\w*|postage|returns?|samples?|gifts?|trials?|shakers?)|range|roam\\w*|run|bonus|extra|bottles?|cups?|mugs?|bags?|totes?|scoops?|spoons?|recipes?|e-?books?|guides?|flow\\w*|form|with|when|over|from|of)\\b)";
/** What is not in it, one word at a time: "peanut-free", "no added sugar". A word next to it can be what it is made of: "Peanut & Gluten-Free Granola", "Zero Sugar/Milk Chocolate".
 *  Only "gluten and dairy free" can be read in one way. After "free from" a list counts when it ends as one: "free from gluten, soy and peanuts." */
const NOT_IN_IT = new RegExp(`(?:(?:gluten|dairy|lactose)\\s?(?:and|&|/)\\s?)*\\p{L}+[\\s-]free\\b${GRATIS}|\\bfree\\s(?:of|from)\\s${WORD}(?:(?:,\\s${WORD})*,?\\s(?:and|or|&)\\s${WORD}${AFTER})?|\\b(?:without|no)\\s${WORD}`, "giu");
/** The words that say what is in it. */
export const inIt = (words: string): string => words.replace(/\s+/g, " ").replace(NOT_IN_IT, " ").trim();
/** The same for what a person asks. "Nut and egg free cookies" means both here: every product that comes back is still judged by itself. */
export const wanted = (query: string): string => inIt(query.replace(/\p{L}+(?:\s(?:and|or|&)\s\p{L}+)+[\s-]free\b/giu, " "));

const CONTENTS = /\b(?:contains?|ingredients?|allerg(?:ens?|y)(?:\s(?:information|advice))?|made (?:with|from)|(?:packed|loaded|filled|topped|coated|covered) with|traces?|processes|handles|facilit(?:y|ies)|equipment)\b/giu;
/** A sentence ends at a full stop, before a word with a capital. "Whey conc. (milk)", "Vit. C, peanut" and "Oats. Peanuts. Salt." go on. */
const ENDS = /[.!?]\s+(?=\p{Lu}[\p{L}'’-]+[\s,:](?!\p{Lu}?\p{L}*\.))/u;
/** Of a description only what it says about its contents and its flavour: "mix it with milk" is no reason to leave a powder out. */
export function contentsOf(description: string): string[] {
  const text = inIt(description.slice(0, 20_000).replace(/<[^>]*>/g, " ")), from = [...text.matchAll(CONTENTS)].map((found) => text.slice(found.index).split(ENDS)[0]);
  return [...from.slice(0, 12), ...text.split(ENDS).filter((sentence) => /\bflavou?r/i.test(sentence)).slice(0, 6)];
}

/** One form for one and for many: "eggs" and "egg", "cherries" and "cherry", "tomatoes" and "tomato". */
const one = (word: string) => word.replace(/(?<=..)(?<!s)s$/, "").replace(/ie$/, "y").replace(/(?<=..)e$/, "");
const plainWords = (words: string) => ` ${words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim().split(" ").map(one).join(" ")} `;
/** The foods on their Avoid list that these words name, also inside a longer name: "salmon" in "Smoked Salmon Jerky". */
export function avoidedIn(words: string, avoided: Iterable<string>): string[] {
  const text = plainWords(words);
  return [...avoided].filter((name) => text.includes(plainWords(name)));
}
