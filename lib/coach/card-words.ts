/**
 * Reads what Dash wrote on a generated card, for the food check. A chat reply may skip a word that names no known food; a card may not:
 * each word is a plain one (`plain-words.ts`), or it belongs to a food that is looked up, or the card is not shown.
 */
import { CUISINES, DISH_SHAPES, isFoodToo, isPlainWord } from "@/lib/coach/plain-words";
import { lexiconSpans } from "@/lib/coach/reply-mentions";

/**
 * What one card says: the words that Dash wrote, those of them that are a choice, the texts that are read one after the other ("Want a flat",
 * "white"), and the names on a planned meal, which the plan has checked food by food.
 */
export type CardTexts = { said: string[]; choices: string[]; joined: string[]; planned: string[] };
type Span = { from: number; through: number };
/**
 * A piece of text between two punctuation marks: the foods of the word list in it, the names in it that are checked already, the places of words
 * that nobody knows yet, and the everyday words that are a food too ("sugar").
 */
export type CardLine = { tokens: string[]; foods: string[]; held: Span[]; open: number[]; also: string[] };

/** Short names that a word search cannot find. */
const SHORT_NAMES: Readonly<Record<string, string>> = {
  pb: "peanut butter", pbj: "peanut butter", pbjs: "peanut butter", oj: "orange juice",
  blt: "bacon sandwich", blts: "bacon sandwich", evoo: "olive oil", alcoholic: "alcohol", spirits: "alcohol",
};
const LIFTS = "squat|bench|deadlift|press|lift|clean|snatch|jerk|row|run|race|ride|swim|mile|marathon|\\d+ ?k|\\d+ ?rm|strength|training";
const RECORD = "new|(?:beat|chase|chasing|hit|hitting|set|towards?) (?:a|another|my|the|your)";
const SOON = "again|in|last|next|soon|this|today|tomorrow|tonight|yesterday|yet";
/** Said in training or about health, and not a food. A new PB is a record when no food follows it. "Boost" and "Ensure" are also drinks. */
const NOT_A_FOOD: readonly [RegExp, string][] = [
  [new RegExp(`(?<!\\b(?:pre|post) )\\b(${LIFTS}) pbs?\\b`, "g"), "$1"],
  [new RegExp(`(?<=\\b(?:${RECORD}) )pbs?\\b(?! (?!(?:${SOON})\\b|(?:at|for|in|on) (?:my |the |your )?(?:${LIFTS})(?:e?s)?\\b))`, "g"), " "],
  [/\b(good|great|high|low|(?:boost|keep|lift|raise)(?:ed|ing|s)? (?:my|our|the|their|your)) spirits\b/g, "$1"], [/\bblood sugar\b/g, " "], [/\bvo2 ?max\b/g, " "],
  
  [/(?<!\b(?:a|add|an|another|drink|have|of|one|sip|some|the|with|your) )\b(?:boost|ensure) (?=(?:energy|enough|fib(?:er|re)|hydration|it|my|protein|recovery|sleep|steps|that|the|this|you|your)\b(?! (?:drink|shake)))/g, " "],
  [/\broast (?=(?:a|it|some|the|them|your) )/g, " "],
  [/\bpull ?up bars?\b|\bthe bar (?=(?:close|fast|feels|felt|moved|moves|path|slow|speed)\b)/g, " "], [/\bo'clock\b/g, " "], [/\bmac (?=and cheese\b)/g, "macaroni "],
  [/\bhalf ?\/ ?half\b|\b1[\/\u2044]2 and 1[\/\u2044]2\b/g, "half and half"],
];
/** Foods and drinks whose names are made of plain words. A brand that is one plain word ("Life") cannot be told from the word. */
const DISGUISED = new RegExp(`\\b(?:${[
  "flat whites?", "long black", "old fashioned", "southern comfort", "fat tire", "yellow tail", "core power", "meal replacements?", "serious mass",
  "happy meals?", "animal style", "garbage plate", "hot brown", "happy family", "surf (?:and|n) turf", "double double", "floating islands?",
  "sunny side up", "over easy", "cold cuts?", "flat iron", "(?:eye of|top|bottom|ground) round", "thousand island", "hidden valley",
  "nature valley", "nature's own", "organic valley", "horizon organic", "smart balance", "earth balance", "garden of life", "smart start",
  "magic spoon", "magic stars", "three wishes", "thin mints?", "good and plenty", "(?:100|hundred) grand", "fast break", "half baked",
  "funny bones", "party rings", "quality street", "(?:baking|drink|party|protein|recovery|snack) mix", "pot stickers?", "hot pots?",
  "low country boil", "(?:boiled|shore|girl) dinner", "catch of the day", "sea ?food", "soft serve", "instant breakfast", "(?:protein|whey) (?:isolate|concentrate)",
  "mixed grill", "turkish delight", "^take 5$", "french 75", "long island", "sea breeze", "fruit loops", "fair life", "carb master", "light and fit",
  "fruit on the bottom", "american singles", "silver dollars?", "muddy buddies", "white trash", "sea foam", "fry ups?", "country captain", "land and sea",
  "(?:little|top) necks?", "peel and eat", "(?:sea|ocean) (?:legs|sticks)", "baby backs", "poor boys?", "italian (?:combo|wedding)", "snack board", "grand slam",
  "trash plate", "white castle", "famous bowl", "fat back", "rusty nail", "blood and sand", "black label", "jungle bird", "dirty mother", "shock top",
  "(?:hard|soft) boiled(?! eggs?\\b)", "cal(?:f's|ves'?) (?:brains?|cheeks?|feet|foot|heads?|hearts?|kidneys?|livers?|tongues?)", "(?:cooked|crispy|pulled|roast|smoked) (?:belly|legs?|neck|shoulder)",
].join("|")})\\b`);
const COOKED = /^(?:baked|boiled|chopped|crisp|crispy|diced|fried|grated|grilled|minced|roasted|shredded|sliced|steamed|toasted)$/;
/** Plain words that name a food after a way to cook ("crispy skin"), or after a food that is breaded or baked ("chicken strips"). */
const CUTS = /^(?:bell(?:y|ies)|cheeks?|ears?|feet|fingers?|hearts?|legs?|necks?|ribs?|rings?|rounds?|shoulders?|skins?|sticks?|strips?|tails?|tips?)$/;
const SHAPES = /^(?:crisps?|curls?|fingers?|pockets?|pops?|puffs?|rings?|sticks?|straws?|strips?|tenders?)$/;
const SHAPED = /^(?:beef|cheese|chicken|cod|corn|fish|halloumi|mozzarella|onion|pork|potato|prawn|shrimp|tofu|turkey|veggie)$/;
/** A plain word that is a food with the word before it: "protein drink", "frozen dessert", "passion fruit", "fried shoulder". To drink is not one. */
const isProduct = (tokens: readonly string[], at: number) => {
  const word = tokens[at], before = tokens[at - 1] ?? "";
  return (/^drinks?$/.test(word) && /^(?:protein|energy|sports?|recovery|soft|fizzy|hot|iced|mixed)$/.test(before))
    || (/^(?:blends?|desserts?|spreads?)$/.test(word) && /^(?:frozen|protein|vegetable|veggie)$/.test(before))
    || (/^fruits?$/.test(word) && /^(?:passion|star)$/.test(before)) || (SHAPES.test(word) && SHAPED.test(before)) || (COOKED.test(before) && CUTS.test(word));
};
const UNITS = "k|x|g|kg|mg|lbs?|oz|ml|l|km|mi|m|cm|in|ft|am|pm|h|hrs?|mins?|s|secs?|st|nd|rd|th|rm|kcal|cals?|bpm|w";
const NUMBER = new RegExp(`(?<![a-z\\d])x?\\d+(?:[.,:/x×]\\d+)*(?:${UNITS})?(?![a-z\\d])`, "g");
const EMOJI = new Set("👍👎👏🙌🙏👋👉👇💪✅☑✔❌✖⭐🌟✨🎯🔥🏆🥇🎉🎊❤💚💙💛🧡💜🙂😀😃😄😁😊😉😎🤔😴💤🏃🚶🚴🏊🧘⚽🏀🎾🥾🛌🛒🗓📅📆⏰⏱⏳📈📉📊📋📝💡🔁🔄➡⬅⬆⬇☀🌙🌅🌧❄💧🩹😌🏋♀♂");

/** With its hyphen only: "Get peanut free today" may offer the peanut. */
const FREE_OF = /[a-z]+-free\b/g;
const fold = (value: string) => value.replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'").replace(/[\u2010-\u2015\u2212]/g, "-")
  .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** The text in plain letters, cut at its punctuation. `clear` is false when some of it cannot be read as words: "M&Ms", "V8", "🥜", "花生". */
export function readText(text: string): { clauses: string[]; clear: boolean } {
  let said = fold(text)
    .replace(/\bpb ?(?:&|\+|and|n|'n'?) ?js?\b/g, "peanut butter").replace(/&| '?n'? /g, " and ")
    .replace(/\bw\/o\b/g, "without").replace(/\bw\/ ?/g, "with ")
    .replace(FREE_OF, " ").replace(/\b(?:low|lower|no|reduced|zero)-(?:alcohol|salt|sugar)\b|\bnon[ -]?alcoholic\b/g, " ")
    .replace(/-/g, " ").replace(/\s+/g, " ").trim();
  for (const [phrase, instead] of NOT_A_FOOD) said = said.replace(phrase, instead);
  // Without its punctuation too: "Flat, white".
  const disguised = DISGUISED.test((said.match(/[a-z0-9]+(?:'[a-z]+)*/g) ?? []).join(" "));
  said = said.replace(NUMBER, " ");
  // Letters in a circle or a square, and Braille, are read by people only.
  const clear = !/[^\P{L}a-z]|\d|[\u2800-\u28ff\u{1f110}-\u{1f1ff}]/u.test(said) && !disguised && !/\bPayDay\b/.test(text)
    && (said.match(/\p{Extended_Pictographic}|\p{Regional_Indicator}/gu) ?? []).every((sign) => EMOJI.has(sign));
  const clauses = said.split(/[^a-z' ]+/).map((part) => (part.match(/[a-z]+(?:'[a-z]+)*/g) ?? []).map((w) => SHORT_NAMES[w] ?? w).join(" "));
  return { clauses: clauses.filter(Boolean), clear };
}

const timesIn = (text: string, name: string) => name ? ` ${text.replace(/ /g, "  ")} `.split(` ${name.replace(/ /g, "  ")} `).length - 1 : 0;

/**
 * The lines to look foods up in, or null when the text cannot be read as words. A name in `checked` needs no lookup, but a longer name
 * around it does: "fried rice" is not the rice.
 */
export function cardLines(text: string, checked: readonly string[]): CardLine[] | null {
  const { clauses, clear } = readText(text);
  if (!clear) return null;
  const asRead = (value: string) => readText(value).clauses.join(" ").replace(/'/g, ""), all = asRead(text), said = spoken(text);
  // The text has to say all of a name: "Gluten-free bread" and "2% milk" read as bread and milk, and say nothing about the bread beside them.
  const names = checked.filter((name) => timesIn(said, spoken(name)) >= timesIn(all, asRead(name))).map((name) => asRead(name).split(" ")).filter(([first]) => first);
  const lines = clauses.map((clause) => {
    const tokens = clause.split(" ");
    return { tokens, held: names.flatMap((name) => tokens.flatMap((_, from) => name.every((w, i) => tokens[from + i]?.replace(/'/g, "") === w) ? [{ from, through: from + name.length }] : [])) };
  });
  const inside = (at: number, spans: readonly Span[]) => spans.some(({ from, through }) => at >= from && at < through);
  if (lines.some(({ tokens, held }) => tokens.some((w, at) => !inside(at, held) && w.replace(/'.*$/, "").length <= 2 && !isPlainWord(w)))) return null;
  return lines.map(({ tokens, held }) => {
    const spans = lexiconSpans(tokens).filter((span) => !held.some(({ from, through }) => from <= span.from && through >= span.through));
    const rest = tokens.flatMap((_, i) => inside(i, held) || inside(i, spans) ? [] : [i]);
    const products = rest.filter((i) => isProduct(tokens, i));
    const also = rest.filter((i) => !products.includes(i) && isFoodToo(tokens[i]));
    const unknown = rest.filter((i) => !products.includes(i) && !also.includes(i) && !CUISINES.has(tokens[i]) && !isPlainWord(tokens[i]));
    const onADish = rest.length < tokens.length || products.length > 0 || unknown.length > 0 || tokens.some((w) => DISH_SHAPES.has(w));
    return { tokens, held, foods: [...spans.map((span) => span.name), ...products.map((i) => `${tokens[i - 1]} ${tokens[i]}`)],
      open: rest.filter((i) => unknown.includes(i) || (onADish && CUISINES.has(tokens[i]))),
      also: also.map((i) => tokens[i]) };
  });
}

/** The names of two and three words that the word at `at` can be a part of: "rice krispies" for "krispies". */
export function namesAround({ tokens }: CardLine, at: number): string[] {
  const joins = (w: string) => /^(?:a|an|the|and|or|with|of|for|to|in|on|your|my|some|is|are)$/.test(w);
  return [2, 3].flatMap((n) => Array.from({ length: n }, (_, back) => tokens.slice(Math.max(0, at - back), at - back + n))
    .filter((gram) => gram.length === n && !joins(gram[0]) && !joins(gram[n - 1])).map((gram) => gram.join(" ")));
}

/** A checked name together with the food beside it: a "caesar salad" that is fine says nothing about a "chicken caesar salad". */
export const longerNames = ({ tokens, held }: CardLine): string[] => held.flatMap(({ from, through }) => {
  const before = tokens.slice(Math.max(0, from - 1), from).filter((word) => !isPlainWord(word)), after = tokens.slice(through, through + 1).filter((word) => !isPlainWord(word)), name = tokens.slice(from, through);
  return [...(before.length ? [[...before, ...name]] : []), ...(after.length ? [[...name, ...after], [...before, ...name, ...after]] : [])].map((words) => words.join(" "));
});

/** What a word like "salty" says about a food, and another way to say it. */
const TASTES: Readonly<Record<string, string>> = { alcoholic: "alcohol", salted: "salt", salty: "salt", sugared: "sugar", sugary: "sugar", skimmed: "skim", mac: "macaroni" };
/** A name or a text as somebody says it, with its numbers, so that both sides read the same: "Grab & Go Mix", "5-Hour Energy", "7UP". "Low-salt" does not name the salt. */
export const spoken = (value: string): string => fold(value).replace(/[&+]| '?n'? /g, " and ").replace(/'/g, "")
  .replace(/\b(low|lower|no|reduced|zero)[- ](?=(?:alcohol|salt|sugar)\b)/g, "$1").replace(/(\d)(?=[a-z])|([a-z])(?=\d)/g, "$1$2 ")
  .split(/[^a-z0-9]+/).filter(Boolean).map((word) => TASTES[word] ?? word).join(" ");
/** A name by itself, also a short one: "BLT" is the bacon sandwich that a line reads it as. */
export const spokenName = (name: string): string => SHORT_NAMES[spoken(name)] ?? spoken(name);

const PREPARED = new Set(("baked battered bbq blackened boiled braised breaded broiled canned charred chopped cooked crisp crispy cured deep diced dried fresh fried frozen glazed grated grilled marinated "
  + "mashed minced pan percent pickled poached raw roast roasted sauteed seared shredded sliced smoked steamed stuffed tempura toasted uncooked").split(" "));
/** Everyday words, and how a food is made: they name no food by themselves. */
export const namesNoFood = (name: string): boolean => name.split(" ").every((word) => isPlainWord(word) || CUISINES.has(word) || PREPARED.has(word));
/** A catalog name without the parts that only say how the food is made: "Shrimp, cooked" is the shrimp. "Fried rice" stays, because avoiding it is not avoiding rice. */
export const withoutHow = (name: string): string => name.split(",").filter((part) => !part.trim().toLowerCase().split(" ").every((word) => PREPARED.has(word))).join(",");
/** One form for "cookie" and "cookies", "tomato" and "tomatoes", "berry" and "berries". Cod is not a code, and wine is not a win. */
const singular = (word: string) => word.replace(/(?<!s)s$/, "").replace(/(?<=ch|sh|ss|x|z|o)e$/, "").replace(/(?:ie|y)$/, "i");
const inOrder = (words: string[]) => words.map(singular).sort().join(" ");
/** The words of a name in one order and without their endings: "Milk, 2%" is the 2% milk. */
export const wordKey = (name: string): string => inOrder(spokenName(name).split(" "));
/** The same for what a card says, and once more without the way that the food is made: a "grilled shrimp" is a shrimp too. */
export const wordKeys = (said: string): string[] => [wordKey(said), inOrder(spokenName(said).split(" ").filter((word) => !PREPARED.has(word)))];

/** Every name of two words and more that stands in a text, up to the length of the longest known one. */
export function spokenNames(text: string, known: ReadonlySet<string>): string[] {
  const tokens = spoken(text).split(" "), longest = Math.min(tokens.length, [...known].reduce((most, name) => Math.max(most, name.split(" ").length), 0));
  return Array.from({ length: Math.max(0, longest - 1) }, (_, i) => i + 2)
    .flatMap((n) => Array.from({ length: tokens.length - n + 1 }, (_, from) => tokens.slice(from, from + n).join(" ")));
}
