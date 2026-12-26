/**
 * Reads what Dash wrote on a generated card, for the food check. A chat reply may skip a word that names no known food; a card may not:
 * each word is a plain one (`plain-words.ts`), or it belongs to a food that is looked up, or the card is not shown.
 */
import { CUISINES, DISH_SHAPES, isFoodToo, isPlainWord } from "@/lib/coach/plain-words";
import { lexiconSpans } from "@/lib/coach/reply-mentions";

/** What one card says: the words that Dash wrote, and the names on a planned meal, which the plan has checked food by food. */
export type CardTexts = { said: string[]; planned: string[] };
/**
 * A piece of text between two punctuation marks: the foods of the word list in it, the places of words that nobody knows yet, its everyday
 * words, and those of them that are a food too ("sugar").
 */
export type CardLine = { tokens: string[]; foods: string[]; open: number[]; plain: string[]; also: string[] };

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
/** A plain word that is a food with the word before it: "protein drink", "passion fruit", "fried shoulder". To drink is not one. */
const isProduct = (tokens: readonly string[], at: number) => {
  const word = tokens[at], before = tokens[at - 1] ?? "";
  return (/^drinks?$/.test(word) && /^(?:protein|energy|sports?|recovery|soft|fizzy|hot|iced|mixed)$/.test(before))
    || (/^fruits?$/.test(word) && /^(?:passion|star)$/.test(before)) || (SHAPES.test(word) && SHAPED.test(before)) || (COOKED.test(before) && CUTS.test(word));
};
const UNITS = "k|x|g|kg|mg|lbs?|oz|ml|l|km|mi|m|cm|in|ft|am|pm|h|hrs?|mins?|s|secs?|st|nd|rd|th|rm|kcal|cals?|bpm|w";
const NUMBER = new RegExp(`(?<![a-z\\d])x?\\d+(?:[.,:/x×]\\d+)*(?:${UNITS})?(?![a-z\\d])`, "g");
const EMOJI = new Set("👍👎👏🙌🙏👋👉👇💪✅☑✔❌✖⭐🌟✨🎯🔥🏆🥇🎉🎊❤💚💙💛🧡💜🙂😀😃😄😁😊😉😎🤔😴💤🏃🚶🚴🏊🧘⚽🏀🎾🥾🛌🛒🗓📅📆⏰⏱⏳📈📉📊📋📝💡🔁🔄➡⬅⬆⬇☀🌙🌅🌧❄💧🩹😌🏋♀♂");

const FREE_OF = /[a-z]+-free\b|\b(?:alcohol|caffeine|dairy|egg|fat|gluten|grain|lactose|meat|nut|peanut|soy|sugar|wheat) free\b(?![ -]range)/g;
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
  const disguised = DISGUISED.test(said.replace(/ +/g, " "));
  said = said.replace(NUMBER, " ");
  const clear = !/[^\P{L}a-z]|\d/u.test(said) && !disguised && !/\bPayDay\b/.test(text)
    && (said.match(/\p{Extended_Pictographic}|\p{Regional_Indicator}/gu) ?? []).every((sign) => EMOJI.has(sign));
  const clauses = said.split(/[^a-z' ]+/).map((part) => (part.match(/[a-z]+(?:'[a-z]+)*/g) ?? []).map((w) => SHORT_NAMES[w] ?? w).join(" "));
  return { clauses: clauses.filter(Boolean), clear };
}

/**
 * The lines to look foods up in, or null when the text cannot be read as words. A name in `checked` needs no lookup, but a longer name
 * around it does: "fried rice" is not the rice.
 */
export function cardLines(text: string, checked: readonly string[]): CardLine[] | null {
  const { clauses, clear } = readText(text);
  if (!clear) return null;
  const names = checked.map((name) => readText(name).clauses.join(" ").split(" ")).filter(([first]) => first);
  const lines = clauses.map((clause) => {
    const tokens = clause.split(" ");
    return { tokens, held: names.flatMap((name) => tokens.flatMap((_, from) => name.every((w, i) => tokens[from + i] === w) ? [{ from, through: from + name.length }] : [])) };
  });
  const inside = (at: number, spans: readonly { from: number; through: number }[]) => spans.some(({ from, through }) => at >= from && at < through);
  if (lines.some(({ tokens, held }) => tokens.some((w, at) => !inside(at, held) && w.replace(/'.*$/, "").length <= 2 && !isPlainWord(w)))) return null;
  return lines.map(({ tokens, held }) => {
    const spans = lexiconSpans(tokens).filter((span) => !held.some(({ from, through }) => from <= span.from && through >= span.through));
    const rest = tokens.flatMap((_, i) => inside(i, held) || inside(i, spans) ? [] : [i]);
    const products = rest.filter((i) => isProduct(tokens, i));
    const also = rest.filter((i) => !products.includes(i) && isFoodToo(tokens[i]));
    const unknown = rest.filter((i) => !products.includes(i) && !also.includes(i) && !CUISINES.has(tokens[i]) && !isPlainWord(tokens[i]));
    const onADish = rest.length < tokens.length || products.length > 0 || unknown.length > 0 || tokens.some((w) => DISH_SHAPES.has(w));
    return { tokens, foods: [...spans.map((span) => span.name), ...products.map((i) => `${tokens[i - 1]} ${tokens[i]}`)],
      open: rest.filter((i) => unknown.includes(i) || (onADish && CUISINES.has(tokens[i]))),
      plain: rest.filter((i) => !unknown.includes(i)).map((i) => tokens[i]), also: also.map((i) => tokens[i]) };
  });
}

const joins = (w: string | undefined) => w === undefined || /^(?:a|an|the|and|or|with|of|for|to|in|on|your|my|some|is|are)$/.test(w);
/**
 * The names around the word at `at` that count also when the word alone is a food, because a caesar salad is not every salad: with the word after
 * it, or before it at the end, a run of three words, and every name that it makes with everyday words.
 */
export function namesToo(line: CardLine, at: number): string[] {
  const { tokens, plain } = line, word = tokens[at];
  let from = at, through = at + 1;
  while (!joins(tokens[from - 1])) from--;
  while (!joins(tokens[through])) through++;
  const pair = through > at + 1 ? [word, tokens[at + 1]] : from < at ? [tokens[at - 1], word] : [];
  return [pair, through - from === 3 ? tokens.slice(from, through) : []].filter((name) => name.length).map((name) => name.join(" "))
    .concat(namesAround(line, at).filter((name) => name.split(" ").every((w) => w === word || plain.includes(w))));
}

/** The names of two and three words that the word at `at` can be a part of: "rice krispies" for "krispies". */
export function namesAround({ tokens }: CardLine, at: number): string[] {
  return [2, 3].flatMap((n) => Array.from({ length: n }, (_, back) => tokens.slice(Math.max(0, at - back), at - back + n))
    .filter((gram) => gram.length === n && !joins(gram[0]) && !joins(gram[n - 1])).map((gram) => gram.join(" ")));
}

/** What a word like "salty" says about a food. */
const TASTES: Readonly<Record<string, string>> = { alcoholic: "alcohol", salted: "salt", salty: "salt", sugared: "sugar", sugary: "sugar" };
/** A name or a text as somebody says it, with its numbers, so that both sides read the same: "Grab & Go Mix", "5-Hour Energy", "7UP". "Low-salt" does not name the salt. */
export const spoken = (value: string): string => fold(value).replace(/[&+]| '?n'? /g, " and ").replace(/'/g, "")
  .replace(/\b(low|lower|no|reduced|zero)[- ](?=(?:alcohol|salt|sugar)\b)/g, "$1").replace(/(\d)(?=[a-z])|([a-z])(?=\d)/g, "$1$2 ")
  .split(/[^a-z0-9]+/).filter(Boolean).map((word) => TASTES[word] ?? word).join(" ");
/** A name by itself, also a short one: "BLT" is the bacon sandwich that a line reads it as. */
export const spokenName = (name: string): string => SHORT_NAMES[spoken(name)] ?? spoken(name);

/** Every name of two words and more that stands in a text, up to the length of the longest known one. */
export function spokenNames(text: string, known: ReadonlySet<string>): string[] {
  const tokens = spoken(text).split(" "), longest = Math.min(tokens.length, [...known].reduce((most, name) => Math.max(most, name.split(" ").length), 0));
  return Array.from({ length: Math.max(0, longest - 1) }, (_, i) => i + 2)
    .flatMap((n) => Array.from({ length: tokens.length - n + 1 }, (_, from) => tokens.slice(from, from + n).join(" ")));
}
