/**
 * Reads what Dash wrote on a generated card, for the food check. A chat reply may skip a word that names no known food; a card may not:
 * each word is a plain one (`plain-words.ts`), or it belongs to a food that is looked up, or the card is not shown.
 */
import { CUISINES, DISH_SHAPES, isPlainWord } from "@/lib/coach/plain-words";
import { lexiconSpans } from "@/lib/coach/reply-mentions";

/** What one card says: the words that Dash wrote, and the names on a planned meal, which the plan has checked food by food. */
export type CardTexts = { said: string[]; planned: string[] };
/** A piece of text between two punctuation marks: the foods of the word list in it, and the places of words that nobody knows yet. */
export type CardLine = { tokens: string[]; foods: string[]; open: number[] };

/** Short names that a word search cannot find. */
const SHORT_NAMES: Readonly<Record<string, string>> = {
  pb: "peanut butter", pbj: "peanut butter", pbjs: "peanut butter", oj: "orange juice",
  blt: "bacon sandwich", blts: "bacon sandwich", evoo: "olive oil",
};
const LIFTS = "squat|bench|deadlift|press|lift|clean|snatch|jerk|row|run|race|ride|swim|mile|marathon|\\d+ ?k|\\d+ ?rm|strength|training";
const SOON = "again|in|last|next|soon|this|today|tomorrow|tonight|yesterday|yet";
/** Said in training or about health, and not a food. "A PB" is a record when no food follows it. "Boost" and "Ensure" are also drinks. */
const NOT_A_FOOD: readonly [RegExp, string][] = [
  [new RegExp(`\\b(${LIFTS}) pbs?\\b`, "g"), "$1"], [new RegExp(`\\bpbs? (?=(?:at|for|in|on) (?:my |the |your )?(?:${LIFTS})(?:e?s)?\\b)`, "g"), " "],
  [new RegExp(`\\b(a|another|first|new) pbs?\\b(?! (?!(?:${SOON})\\b))`, "g"), "$1"], [/\bblood sugar\b/g, " "], [/\bvo2 ?max\b/g, " "],
  [/\b(?:boost|ensure) (?=(?:energy|enough|fib(?:er|re)|it|my|protein|recovery|that|the|this|you|your)\b(?! (?:drink|shake)))/g, " "], [/\broast (?=(?:a|it|some|the|them|your) )/g, " "],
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
  "mixed grill", "turkish delight", "take (?:5|five)$", "french 75", "long island", "sea breeze", "fruit loops", "fair life", "carb master", "light and fit",
  "fruit on the bottom", "american singles", "silver dollars?", "muddy buddies", "white trash", "sea foam", "fry ups?", "country captain", "land and sea",
  "(?:little|top) necks?", "peel and eat", "(?:sea|ocean) (?:legs|sticks)", "baby backs", "poor boys?", "italian (?:combo|wedding)", "snack board", "grand slam",
  "trash plate", "white castle", "famous bowl", "fat back", "rusty nail", "blood and sand", "black label", "jungle bird", "dirty mother", "shock top",
  "(?:hard|soft) boiled(?! eggs?\\b)", "cal(?:f's|ves'?) [a-z]+", "(?:cooked|crispy|pulled|roast|smoked) (?:belly|legs?|neck|shoulder)",
].join("|")})\\b`);
const COOKED = /^(?:baked|boiled|chopped|crisp|crispy|diced|fried|grated|grilled|minced|roasted|shredded|sliced|steamed|toasted)$/;
/** After a way to cook, these name no food: "grilled tonight", "something baked for dinner". Any other word does ("crispy belly"). */
const NO_FOOD = new Set(("a an and any as at baked because before boiled breakfast but chopped cooked crispy cut diced dinner dish dishes fast first food foods for fresh fried "
  + "from good great greens grilled here if in instead into is it later lightly lunch main meal meals more next not now of on one ones option options or over please plain raw "
  + "roasted side sides simple sliced snack snacks steamed style supper than the thing things this to today tomorrow tonight until up vegetable vegetables veg veggies version "
  + "versions weekly well when while with without your").split(" "));
/** A plain word that is a food with the word before it: "protein drink", "passion fruit", "fried shoulder". To drink is not one. */
const isProduct = (tokens: readonly string[], at: number) => {
  const word = tokens[at], before = tokens[at - 1] ?? "";
  return (/^drinks?$/.test(word) && /^(?:protein|energy|sports?|recovery|soft|fizzy|hot|iced|mixed)$/.test(before))
    || (/^fruits?$/.test(word) && /^(?:passion|star)$/.test(before)) || (COOKED.test(before) && !NO_FOOD.has(word) && isPlainWord(word));
};
const UNITS = "k|x|g|kg|mg|lbs?|oz|ml|l|km|mi|m|cm|in|ft|am|pm|h|hrs?|mins?|s|secs?|st|nd|rd|th|rm|kcal|cals?|bpm|w";
const NUMBER = new RegExp(`(?<![a-z\\d])x?\\d+(?:[.,:/x×]\\d+)*(?:${UNITS})?(?![a-z\\d])`, "g");
const EMOJI = new Set(Array.from("👍👎👏🙌🙏👋👉👇💪✅☑✔❌✖⭐🌟✨🎯🔥🏆🥇🎉🎊❤💚💙💛🧡💜🙂😀😃😄😁😊😉😎🤔😴💤🏃🚶🚴🏊🧘⚽🏀🎾🥾🛌🛒🗓📅📆⏰⏱⏳📈📉📊📋📝💡🔁🔄➡⬅⬆⬇☀🌙🌅🌧❄💧🩹😌🏋♀♂"));

/** The text in plain letters, cut at its punctuation. `clear` is false when some of it cannot be read as words: "M&Ms", "V8", "🥜", "花生". */
export function readText(text: string): { clauses: string[]; clear: boolean } {
  let said = text.replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'").replace(/[\u2010-\u2015\u2212]/g, "-")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\bpb ?(?:&|\+|and|n|'n'?) ?js?\b/g, "peanut butter").replace(/&| '?n'? /g, " and ")
    .replace(/\bw\/o\b/g, "without").replace(/\bw\/ ?/g, "with ")
    .replace(/[a-z]+-free\b|\b(?:alcohol|caffeine|dairy|egg|fat|gluten|grain|lactose|meat|nut|peanut|soy|sugar|wheat) free\b(?! range)/g, " ")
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
    const tokens = clause.split(" "), held = new Set<number>();
    for (const name of names) tokens.forEach((_, at) => { if (name.every((w, i) => tokens[at + i] === w)) name.forEach((_w, i) => held.add(at + i)); });
    return { tokens, held };
  });
  if (lines.some(({ tokens, held }) => tokens.some((w, at) => !held.has(at) && w.replace(/'.*$/, "").length <= 2 && !isPlainWord(w)))) return null;
  return lines.map(({ tokens, held }) => {
    const known = lexiconSpans(tokens), at = ({ from, through }: { from: number; through: number }) => tokens.slice(from, through).map((_, i) => from + i);
    const spans = known.filter((span) => at(span).some((i) => !held.has(i))), named = new Set([...held, ...spans.flatMap(at)]);
    const rest = tokens.flatMap((_, i) => named.has(i) ? [] : [i]);
    const products = rest.filter((i) => isProduct(tokens, i));
    const unknown = rest.filter((i) => !products.includes(i) && !CUISINES.has(tokens[i]) && !isPlainWord(tokens[i]));
    const onADish = named.size > 0 || products.length > 0 || unknown.length > 0 || tokens.some((w) => DISH_SHAPES.has(w));
    return { tokens, foods: [...spans.map((span) => span.name), ...products.map((i) => `${tokens[i - 1]} ${tokens[i]}`)],
      open: rest.filter((i) => unknown.includes(i) || (onADish && CUISINES.has(tokens[i]))) };
  });
}

/** The names of two and three words that the word at `at` can be a part of: "rice krispies" for "krispies". */
export function namesAround({ tokens }: CardLine, at: number): string[] {
  const joins = (w: string) => /^(?:a|an|the|and|or|with|of|for|to|in|on|your|my|some|is|are)$/.test(w);
  return [2, 3].flatMap((n) => Array.from({ length: n }, (_, back) => tokens.slice(Math.max(0, at - back), at - back + n))
    .filter((gram) => gram.length === n && !joins(gram[0]) && !joins(gram[n - 1])).map((gram) => gram.join(" ")));
}
