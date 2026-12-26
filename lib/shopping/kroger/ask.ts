/** What of a line on the list a store is asked. Pure. The search carries no name and no account, and what tells something about the person stays here. */
import { personal, refused } from "@/lib/shopping/product-words";

/** "Milk for the cake": what it is for, up to the next comma. */
const PURPOSE = /\bfor\s[^,;()]*/gi;
/** Outside of brackets it is cut off. */
export const withoutPurpose = (text: string): string => text.split(/(\([^)]*\)?)/).map((part) => (part.startsWith("(") ? part : part.replace(PURPOSE, " "))).join("");
export const purposesOf = (text: string): string[] => text.match(PURPOSE) ?? [];

/** Words of an illness or a treatment. Without a word that is food too: kidney beans, blood oranges, palm hearts, "heart healthy", "digestive biscuits". */
const ILL = new RegExp(`\\b(?:${[
  "(?:pre-?)?diabet\\w*", "(?:hyper|hypo)(?:tens|glyc|thyr)\\w*", "thyroid\\w*", "hashimoto\\w*", "high cholesterol", "triglycerides", "blood (?:pressure|sugar|clots?|thinners?|test|type|work)", "kidney (?:disease|failure|stones?|diet|problems?|patients?|function|infection)",
  "kidneys", "renal", "dialysis", "transplant", "(?:heart|liver) (?:disease|failure|attack|problems?|condition|surgery|patients?)", "fatty liver", "heartburn", "gout", "pcos", "pms", "ib[sd]", "crohn\\w*", "divertic\\w*", "gerd", "reflux", "ulcers?", "gastro\\w*", "gallstones?", "an?emi[ac]", "leuk\\w*emia",
  "constipat\\w*", "diarrh\\w*", "bloating", "migraines?", "headaches?", "epilep\\w*", "seizures?", "depress(?:ed|ion)", "antidepress\\w*", "anxiety", "adhd", "autis\\w*", "insomnia", "cancer", "tumou?rs?", "chemo\\w*", "copd", "stroke", "lupus", "psoriasis", "eczema", "menopaus\\w*", "pregnan\\w*",
  "breast-?\\s?feed\\w*", "lactating", "obes\\w*", "overweight", "underweight", "hiv", "utis?", "covid", "flu", "infections?", "nause\\w*", "vomit\\w*", "sick(?:ness)?", "meds?", "medicines?", "medications?", "pills?", "rx", "doctors?", "dieti[ct]ians?", "nutritionists?", "physicians?", "therap(?:y|ist)\\w*", "hospital\\w*",
  "surger\\w*", "insulin", "statins?", "injur\\w*", "disorders?", "syndrome", "diseases?", "diagnos\\w*", "symptoms?", "anorexi\\w*", "bulimi\\w*", "fibromyalgia", "neur(?:algia|opathy)", "\\w{3,}itis"].join("|")})\\b`, "i");
/** "555-0199" and "12 Main St", which the rule of the product search reads as sizes and names. */
const PHONE = /(?<![\d-])\d{3}[-.]\d{4}(?![\d-])/, ADDRESS = /\b\d+\s+(?:[nsew]\.?\s+)?(?:[a-z]+\s+){1,3}(?:street|st|avenue|ave|road|rd|drive|lane|ln|boulevard|blvd|court)\b\.?(?=\s*(?:$|[,;()#]|\bapt\b|\bunit\b))/i;
/** "My favorite", "our usual" and "street tacos" say nothing about a person. */
const SAYS_NOTHING = /\b(?:my|our)\b|\bstreet(?=\s(?:tacos?|corn|food)\b)/gi;
/** Alcohol in a dish or in its name is food. */
const IN_FOOD = /\b(?:beer|wine|vodka|bourbon|champagne|rum|tequila|whiske?y|brandy)(?=[\s-](?:batter\w*|brats?|bratwursts?|chicken|bbq|pasta|mango(?:e?s)?|grapes?|cheese|crackers?|nuts|mustard|beans|glazed?|marinades?)\b)|\b(?:cooking|rice) wine\b|\balla vodka\b/gi;

/** Never asked: a line with an illness, an address or a telephone number in it, and what the app does not look for (medicines, alcohol, tobacco). The person looks for it.
 *  What a line is for is in no search (`words.ts` cuts it off), so "for my kidney" is not looked at. */
export function mayAsk({ name, note }: { name: string; note: string | null }): boolean {
  if (refused(withoutPurpose(name).replace(IN_FOOD, " "))) return false;
  return ![name, note ?? ""].some((text) => { const asked = text.replace(PURPOSE, " ").replace(SAYS_NOTHING, " "); return personal(asked) || ILL.test(asked) || PHONE.test(asked) || ADDRESS.test(asked); });
}
