// Pure food-mention detection: deterministic lexicon hits plus bounded best-effort phrase sweep.
import raw from "@/lib/food-db.json";
import { catalogNameMatches } from "@/lib/coach/food-names";
import { PREP_WORDS } from "@/lib/search/query";
import { DISH_MARKERS } from "@/lib/search/rerank";

export const MAX_SWEEP_CANDIDATES = 6;
const MIN_WORD_LENGTH = 3;
export const STOPWORDS: ReadonlySet<string> = new Set((
  "the and for you your with that this have has had are is was were will would could should can today about some "
  + "more than then just like get got into onto from when what how why who let know want need feel feeling great "
  + "good nice try trying meal day days plan planned still also any other one two three much many lot lots each "
  + "every next over under out sounds sound look looks looking add added keep keeping here there water dates orange"
).split(" "));
const AMBIGUOUS_HEADS = new Set(["water", "dates", "orange"]);
const GENERIC_FOODS = [
  "chicken", "beef", "pork", "lamb", "turkey", "rice", "pasta", "noodles", "bread", "toast",
  "cheese", "milk", "oats", "beans", "steak", "sausage", "fish", "nuts", "cereal", "cilantro",
];
const PROSE_MODIFIERS = new Set([...PREP_WORDS, "breaded", "battered", "tempura", "uncooked",
  "smoked", "cured", "glazed", "stuffed", "cheesy", "soy", "crispy", "deep-fried"]);

export const normalizeFoodText = (value: string): string =>
  value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z'\s-]/g, " ").replace(/\s+/g, " ").trim();
const words = (text: string): string[] => normalizeFoodText(text).match(/[a-z][a-z'-]*/g) ?? [];

function spellings(name: string): string[] {
  const out = [name, `${name}s`, `${name}es`];
  if (name.endsWith("ies")) out.push(`${name.slice(0, -3)}y`);
  if (name.endsWith("es")) out.push(name.slice(0, -2));
  if (name.endsWith("s")) out.push(name.slice(0, -1));
  if (name.endsWith("y")) out.push(`${name.slice(0, -1)}ies`);
  return out;
}

let lexicon: Map<string, string> | null = null;
function lexiconForms(): Map<string, string> {
  if (lexicon) return lexicon;
  const heads = (raw as { name: string }[]).map((food) => normalizeFoodText(food.name.split(",")[0]));
  const forms = new Map<string, string>();
  for (const name of [...heads, ...GENERIC_FOODS]) {
    const clean = name.split(" ").filter((w) => w.length >= 2).join(" ");
    if (clean.length < MIN_WORD_LENGTH || AMBIGUOUS_HEADS.has(clean)) continue;
    for (const form of spellings(clean)) if (!forms.has(form)) forms.set(form, clean);
  }
  return (lexicon = forms);
}
let spaced: Map<string, string> | null = null;
/** The same, and "pop tart" for "pop-tart". */
const spacedForms = () => spaced ??= new Map([...[...lexiconForms()].map(([form, name]) => [form.replace(/-/g, " "), name] as const), ...lexiconForms()]);

/** The foods of the word list in `tokens`, each with the words that name it. */
export function lexiconSpans(tokens: readonly string[], forms: ReadonlyMap<string, string> = spacedForms()): { name: string; from: number; through: number }[] {
  const used = new Array<boolean>(tokens.length).fill(false);
  const found: { name: string; from: number; through: number }[] = [];
  for (let n = 3; n >= 1; n--) {
    for (let i = 0; i + n <= tokens.length; i++) {
      if (used.slice(i, i + n).some(Boolean)) continue;
      const canonical = forms.get(tokens.slice(i, i + n).join(" "));
      if (!canonical) continue;
      let from = i, through = i + n;
      if (PROSE_MODIFIERS.has(tokens[i - 1])) from--;
      else if (/^(?:white|brown|red|green)$/.test(tokens[i - 1]) && PROSE_MODIFIERS.has(tokens[i - 2])) from -= 2;
      const right = tokens[through]?.replace(/s$/, "");
      if (DISH_MARKERS.has(right) || ["wrap", "parmesan", "milk", "butter", "flour", "powder"].includes(right)) through++;
      found.push({ name: from !== i || through !== i + n ? tokens.slice(from, through).join(" ") : canonical, from, through });
      used.fill(true, from, through);
    }
  }
  return found;
}
/** The word list has this word, so the check of an answer looks it up. */
export const isSearchedWord = (word: string): boolean => spacedForms().has(word);
export const lexiconMentions = (text: string): string[] => [...new Set(lexiconSpans(words(text), lexiconForms()).map((span) => span.name))];

export const namesAny = (phrase: string, names: ReadonlySet<string>): boolean =>
  spellings(phrase).some((form) => names.has(form));

/*
 * "Oat milk" is no milk and "peanut butter" is no butter, but a reply can offer both kinds in too many ways to list.
 * So the last word is left out only when the whole reply is made of these sentences. Any other word in it
 * ("or", "regular", "instead", "whole is fine") gets the full lookup.
 */
const NAMES = "(?:oat milk|peanut butter)", SAID = `${NAMES}(?: and ${NAMES})?`;
const SENTENCE = `(?:(?:use|try|add|have) ${SAID}(?: (?:in|on) it)?|swap it for ${SAID}|${SAID} (?:is a good swap|goes well with it))`;
const PLAIN_REPLY = new RegExp(`^\\s*(?:${SENTENCE}(?:[.!]\\s+|[.!]?\\s*$))+$`, "i");
/** The reply's single words. The first word of such a name stays, for a person who avoids oats or peanuts. */
function singleWords(text: string, names: ReadonlySet<string>): string[] {
  if (!PLAIN_REPLY.test(text)) return words(text);
  return words(text.replace(new RegExp(NAMES, "gi"), (name) => (names.has(name.toLowerCase()) ? name.split(" ")[0] : name)));
}

export function candidatePhrases(text: string, exclude: ReadonlySet<string>): string[] {
  // Longer phrases come from the reply as written: one can be a saved food.
  const single = singleWords(text, exclude), whole = words(text);
  const seen = new Set<string>();
  const out: string[] = [];
  for (let n = 1; n <= 3 && out.length < MAX_SWEEP_CANDIDATES; n++) {
    const tokens = n === 1 ? single : whole;
    for (let i = 0; i + n <= tokens.length && out.length < MAX_SWEEP_CANDIDATES; i++) {
      const gram = tokens.slice(i, i + n);
      if (gram.some((w) => w.length < MIN_WORD_LENGTH) || gram.every((w) => STOPWORDS.has(w))) continue;
      const phrase = gram.join(" ");
      if (seen.has(phrase) || gram.some((w) => namesAny(w, exclude)) || namesAny(phrase, exclude)) continue;
      seen.add(phrase);
      out.push(phrase);
    }
  }
  return out;
}

export const hitNamesPhrase = (hitName: string, phrase: string): boolean => catalogNameMatches(hitName, phrase);
