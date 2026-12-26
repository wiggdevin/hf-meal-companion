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
  "cancer", "tumou?rs?", "chemo\\w*", "copd", "stroke", "lupus", "psoriasis", "eczema", "menopaus\\w*", "pregnan\\w*", "breast-?\\s?feed\\w*", "lactating", "obes\\w*", "overweight", "underweight", "hiv", "utis?", "covid", "flu", "fevers?(?!.?tree\\b)", "sore throat", "infections?", "nause\\w*", "vomit\\w*", "sick(?:ness)?(?!\\sof\\b)",
  "meds", "medicines?", "medications?", "pills?", "rx(?!\\s(?:bars?|nut)\\b)", "statins?", "prednisone", "lipitor", "zoloft", "prozac", "lexapro", "sertraline", "tylenol", "advil", "\\w{2,}(?:prazole|statin|oxetine|sartan|inopril|olol|formin|gliptin|gliflozin|glutide|cillin|thyroxine)", "(?:low|need|more) iron", "cirrhosis", "ptsd", "bipolar", "endometriosis", "doctors?", "dieti[ct]ians?", "nutritionists?", "physicians?", "therap(?:y|ist)\\w*", "hospital\\w*", "surger\\w*", "injur\\w*", "disorders?", "syndrome", "diseases?", "diagnos\\w*", "symptoms?",
  "anorexi\\w*", "bulimi\\w*", "fibromyalgia", "neur(?:algia|opathy)", "\\w{3,}itis"].join("|")})\\b`, "i");
/** "555-0199", which the rule of the product search reads as a size. */
const PHONE = /(?<![\d-])\d{3}[-.\s]\d{4}(?![\d-])/;
const STATE = "(?:a[klrz]|c[aot]|d[ce]|fl|ga|hi|i[adln]|k[sy]|la|m[adeinost]|n[cdehjmvy]|o[hkr]|pa|ri|s[cd]|t[nx]|ut|v[at]|w[aivy])";
/** "12 Main St Denver", "200 5th Ave", "1450 Pearl Dr Boulder CO". Short words such as "ct" and "way" only count at the end, or before a state or a postcode. */
const NUMBER_AND_NAME = "\\b\\d+[a-z]?\\s+(?:[nsew]\\.?\\s+)?(?:(?:[a-z'’]+\\.?|\\d+(?:st|nd|rd|th))\\s+){1,4}", ADDRESS = new RegExp(
  `${NUMBER_AND_NAME}(?:(?:street|avenue|ave|road|rd|boulevard|blvd|lane|parkway|pkwy|hwy)\\b|st\\b(?!\\.?\\s(?:louis|dalfour|andr[eé]|agur|pierre)\\b)|(?:dr|drive|ln|way|court|ct|circle|cir|place|pl|terrace|ter|trail)\\b\\.?(?=\\s*(?:$|[,;()#]|(?:apt|unit)\\b|(?:[a-z.]+\\s+){1,3}${STATE}\\s*$|.*\\b\\d{5}\\b)))`
  + `|\\b\\d+\\s+(?:[nsew]\\.?\\s+)?broadway\\b|\\b${STATE}\\s+\\d{5}\\b|\\bp\\.?\\s?o\\.?\\s?box\\b`, "i");
/** Said to somebody, and nothing to look for: "ask Anna", "call me", "deliver to the back door". */
const TOLD = /\b(?:(?:ask|call|text|tell|e-?mail|phone|contact)\s+(?!for\b)\S|(?:deliver|bring|take)(?:\s+it)?\s+to\b|drop\s+(?:it\s+)?off\b|leave\s+(?:it\s+)?(?:at|with|by)\b)/i;
/** These say nothing about a person: "my favorite", "our usual", street tacos, Rocky Road, Milky Way and Nature's Way. */
const SAYS_NOTHING = /\b(?:my|our)\b|\bstreet(?=\s(?:tacos?|corn|food)\b)|\brocky road\b|\b(?:milky|nature['’]?s) ways?\b/gi;
/** Alcohol in a dish or in its name is food. */
const IN_FOOD = /\b(?:beer|wine|vodka|bourbon|champagne|rum|tequila|whiske?y|brandy)(?=[\s-](?:batter\w*|brats?|bratwursts?|can chicken|chicken|bbq|pasta|mango(?:e?s)?|grapes?|cheese|crackers?|nuts|mustard|beans|glazed?|marinades?|(?:maple )?syrup|balls|pecans|lime|ham|salami|sticks)\b)|\b(?:cooking|rice|shaoxing) wine\b|\bbirch beer\b|\balla vodka\b/gi;

/** Never asked: a line with an illness, an address or a telephone number in it, and what the app does not look for (medicines, alcohol, tobacco). The person looks for it.
 *  What a line is for is in no search (`words.ts` cuts it off), so "for my kidney" is not looked at. */
export function mayAsk({ name, note }: { name: string; note: string | null }): boolean {
  if (refused(withoutPurpose(name).replace(IN_FOOD, " ")) || isMedicine(note ?? "")) return false;
  return ![name, note ?? ""].some((text) => { const asked = text.replace(PURPOSE, " ").replace(SAYS_NOTHING, " "); return personal(asked) || ILL.test(asked) || PHONE.test(asked) || ADDRESS.test(asked) || TOLD.test(asked); });
}
