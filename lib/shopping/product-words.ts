/** What the words of a search, and of a product in a shop, say: what the app does not look for, and which of them the food rules can judge. */

/** Not looked for, whoever asks: medicines, drugs and pills for weight loss or muscle, drugs, tobacco. "Tablets" and "capsules" are supplements too. */
const NEVER = new RegExp(`\\b(?:${[
  "prescription", "antibiotics?", "opioids?", "laxatives?", "diuretics?", "warfarin", "metformin", "insulin", "ibuprofen", "acetaminophen", "paracetamol", "aspirin", "naproxen",
  "(?:water|diet|slimming) (?:pills?|teas?|tablets?|capsules?|patch(?:es)?)", "weight[\\s-]?loss (?:\\w+ )?(?:pills?|drugs?|injections?|supplements?|gummies|teas?|tablets?|capsules?|drops|patch(?:es)?)", "fat[\\s-]?burn(?:er|ers|ing)", "appetite suppress\\w*",
  "semaglutide", "ozempic", "wegovy", "mounjaro", "zepbound", "tirzepatide", "liraglutide", "retatrutide", "glp[\\s-]?1", "saxenda", "phentermine", "adderall", "orlistat", "senna", "hcg", "dmaa", "ephedr\\w*", "clenbuterol", "dnp", "dinitrophenol",
  "sarms?", "ostarine", "ligandrol", "cardarine", "rad[\\s-]?140", "mk[\\s-]?677", "hgh", "growth hormones?", "steroids?", "testosterone", "melanotan", "peptides? injections?",
  "thc", "delta[\\s-]?[89]", "cannabis", "marijuana", "kratom", "kava", "cigars?", "cigarettes?", "tobacco", "vapes?", "snus", "zyn", "nicotine"].join("|")})\\b(?![\\s-]free\\b)`, "i");
const ALCOHOL = /\b(?:beers?|wines?|champagne|prosecco|hard (?:cider|seltzer)|vodka|whiske?y|gin|rum|tequila|liquors?|liqueurs?|brandy|sake)\b/i;
/** "Rum raisin", "ginger beer" and "wine vinegar" are food. A word like that says nothing about a medicine. */
const STILL_FOOD = /\b(?:vinegar|extract|raisins?|cakes?|bread|batter|sauce|gums|glass(?:es)?|(?:root|ginger) beer|alcohol[\s-]?free|non[\s-]?alcoholic)\b/i;
export const refused = (words: string): boolean => NEVER.test(words) || (ALCOHOL.test(words) && !STILL_FOOD.test(words));

/** An address, a telephone number, or a sentence about a person: not the name of a product, so it does not go to the shops. */
export const personal = (words: string): boolean => /\S@\S|\bI(?:['’]m|['’]ve|\s(?:am|have|had|take|need|want))\b/i.test(words) || (words.match(/\+?\d[\d\s().-]{7,}\d/g) ?? []).some((run) => /\D/.test(run.trim()) && run.replace(/\D/g, "").length >= 9);

const PAIR = "\\p{L}+(?:(?:\\s+(?:and|or|&)\\s+|\\s?/\\s?)\\p{L}+)*", LIST = `${PAIR}(?:,\\s*(?:(?:and|or)\\s+)?${PAIR})*`;
/** "Peanut-free", "free from milk, soy and wheat", "without gluten", "contains no egg": what is not in it. After "no" a comma ends it: "no added sugar, peanut taste". */
const NOT_IN_IT = new RegExp(`\\b${PAIR}[\\s-]free\\b|\\bfree\\s(?:of|from)\\s${LIST}|\\b(?:without|no|zero)\\s(?:(?:added|artificial|any)\\s)?${PAIR}`, "giu");
/** The words that say what is in it. */
export const inIt = (words: string): string => words.replace(/\s+/g, " ").replace(NOT_IN_IT, " ").trim();

/** Of a description only what it says about its contents: "mix it with milk" is no reason to leave a powder out. */
export const contentsOf = (description: string): string[] =>
  (inIt(description.slice(0, 5_000).replace(/<[^>]*>/g, " ")).match(/\b(?:contains?|ingredients?|allergens?(?: information)?|made (?:with|from)|processes)\b(?:[^.]|\.(?=\d))*/giu) ?? []).slice(0, 8);

const plainWords = (words: string) => ` ${words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim()} `;
/** The foods on their Avoid list that these words name, also inside a longer name: "salmon" in "Smoked Salmon Jerky". */
export function avoidedIn(words: string, avoided: Iterable<string>): string[] {
  const text = plainWords(words);
  return [...avoided].filter((name) => { const one = plainWords(name).trim(); return one !== "" && ["", "s", "es"].some((end) => text.includes(` ${one}${end} `)); });
}
