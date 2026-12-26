/** What of a line on the list a store is asked. Pure. The search carries no name and no account, and what tells something about the person stays here. */
import { isMedicine, personal, refused } from "@/lib/shopping/product-words";

/** "Milk for the cake": what it is for, up to the next comma. */
const PURPOSE = /\bfor\s[^,;()]*/gi;
/** Outside of brackets it is cut off. */
export const withoutPurpose = (text: string): string => text.split(/(\([^)]*\)?)/).map((part) => (part.startsWith("(") ? part : part.replace(PURPOSE, " "))).join("");
export const purposesOf = (text: string): string[] => text.match(PURPOSE) ?? [];

/** Words of an illness or a treatment. Without a word that is food too: kidney beans, blood oranges, palm hearts, "heart healthy", "digestive biscuits". */
const ILL = new RegExp(`\\b(?:${[
  "(?:pre-?)?diabet\\w*", "t[12]d", "a1c", "[lh]dl", "(?:hyper|hypo)(?:tens|glyc|thyr)\\w*", "thyroid\\w*", "hashimoto\\w*", "high (?:cholesterol|bp|sugar)", "triglycerides", "blood (?:pressure|sugar|clots?|thinners?|test|type|work)", "kidney (?:disease|failure|stones?|diet|problems?|patients?|function|infection)",
  "(?<!\\b(?:lamb|veal|calf|pork|beef|ox)\\s)kidneys", "ckd", "renal", "dialysis", "transplant", "(?:heart|liver) (?:disease|failure|attack|problems?|condition|surgery|patients?)", "fatty liver", "heartburn", "gout", "pcos", "pms", "pku", "ib[sd]", "sibo", "crohn\\w*", "divertic\\w*", "gerd", "reflux", "ulcers?", "gastr(?:ic|o)\\w*", "gallstones?",
  "stomach (?:bug|flu|ache|pain|virus)", "ana?emi[ac]", "deficien\\w*", "leuk\\w*emia", "constipat\\w*", "diarrh\\w*", "bloating", "migraines?", "headaches?", "epilep\\w*", "seizures?", "depress(?:ed|ion)", "antidepress\\w*", "anxiety", "adhd", "autis\\w*", "alzheimer\\w*", "parkinson\\w*", "dementia", "insomnia", "asthma\\w*", "osteopor\\w*",
  "cancer", "tumou?rs?", "chemo\\w*", "copd", "stroke", "lupus", "psoriasis", "eczema", "menopaus\\w*", "pregnan\\w*", "breast-?\\s?feed\\w*", "lactating", "obes\\w*", "overweight", "underweight", "hiv", "utis?", "covid", "flu", "fevers?", "sore throat", "infections?", "nause\\w*", "vomit\\w*", "sick(?:ness)?(?!\\sof\\b)",
  "meds?", "medicines?", "medications?", "pills?", "rx(?!\\s(?:bars?|nut)\\b)", "statins?", "prednisone", "lisinopril", "lipitor", "atorvastatin", "doctors?", "dieti[ct]ians?", "nutritionists?", "physicians?", "therap(?:y|ist)\\w*", "hospital\\w*", "surger\\w*", "injur\\w*", "disorders?", "syndrome", "diseases?", "diagnos\\w*", "symptoms?",
  "anorexi\\w*", "bulimi\\w*", "fibromyalgia", "neur(?:algia|opathy)", "\\w{3,}itis"].join("|")})\\b`, "i");
/** "555-0199", which the rule of the product search reads as a size. */
const PHONE = /(?<![\d-])\d{3}[-.\s]\d{4}(?![\d-])/;
/** "12 Main St", "200 5th Ave", "1450 Pearl St Denver CO 80202". Short words such as "ct" and "way" only count at the end, or before a postcode. */
const NUMBER_AND_NAME = "\\b\\d+[a-z]?\\s+(?:[nsew]\\.?\\s+)?(?:(?:[a-z'’]+|\\d+(?:st|nd|rd|th))\\s+){1,3}", ADDRESS = new RegExp(
  `${NUMBER_AND_NAME}(?:(?:street|avenue|ave|road|rd|boulevard|blvd|lane|parkway|pkwy)\\b|(?:st|dr|drive|ln|way|court|ct|circle|cir|place|pl|terrace|ter|trail)\\b\\.?(?=\\s*(?:$|[,;()#]|(?:apt|unit)\\b|.*\\b\\d{5}\\b)))`, "i");
/** These say nothing about a person: "my favorite", "our usual", street tacos, Rocky Road and Milky Way. */
const SAYS_NOTHING = /\b(?:my|our)\b|\bstreet(?=\s(?:tacos?|corn|food)\b)|\brocky road\b|\bmilky ways?\b/gi;
/** Alcohol in a dish or in its name is food. */
const IN_FOOD = /\b(?:beer|wine|vodka|bourbon|champagne|rum|tequila|whiske?y|brandy)(?=[\s-](?:batter\w*|brats?|bratwursts?|can chicken|chicken|bbq|pasta|mango(?:e?s)?|grapes?|cheese|crackers?|nuts|mustard|beans|glazed?|marinades?|(?:maple )?syrup|balls|pecans|lime|ham|salami|sticks)\b)|\b(?:cooking|rice|shaoxing) wine\b|\bbirch beer\b|\balla vodka\b/gi;

/** Never asked: a line with an illness, an address or a telephone number in it, and what the app does not look for (medicines, alcohol, tobacco). The person looks for it.
 *  What a line is for is in no search (`words.ts` cuts it off), so "for my kidney" is not looked at. */
export function mayAsk({ name, note }: { name: string; note: string | null }): boolean {
  if (refused(withoutPurpose(name).replace(IN_FOOD, " ")) || isMedicine(note ?? "")) return false;
  return ![name, note ?? ""].some((text) => { const asked = text.replace(PURPOSE, " ").replace(SAYS_NOTHING, " "); return personal(asked) || ILL.test(asked) || PHONE.test(asked) || ADDRESS.test(asked); });
}
