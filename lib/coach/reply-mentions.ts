// Pure food-mention detection: deterministic lexicon hits plus bounded best-effort phrase sweep.
import raw from "@/lib/food-db.json";
import { catalogNameMatches } from "@/lib/coach/food-names";
import { PREP_WORDS } from "@/lib/search/query";
import { DISH_MARKERS } from "@/lib/search/rerank";
import { namedAllergenHints } from "@/lib/policy/allergens";

export const MAX_SWEEP_CANDIDATES = 6;
const MIN_WORD_LENGTH = 3;
const STOPWORDS = new Set((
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
export const lexiconMentions = (text: string): string[] => [...new Set(lexiconSpans(words(text), lexiconForms()).map((span) => span.name))];

export const namesAny = (phrase: string, names: ReadonlySet<string>): boolean =>
  spellings(phrase).some((form) => names.has(form));

/** What can stand behind the name of a food. In "peanut butter fudge" the name goes on, and it is another food. */
const NAME_ENDS = "(?![^\\S\\n]+(?!(?:a|an|the|and|or|but|is|are|was|has|have|with|in|into|on|onto|for|from|to|as|at|it|if|so|too|then|than|instead|goes|works|fits|by|you|your|now|also|well|here|there|gives|adds|makes|would|can|will|that)\\b)[a-z])";
/** "Cow or oat milk" offers cow milk: there the last word belongs to what stands before "or" too. */
const JOINED = /(?:(?:\bor\b|&|(?<!\d)\/)\s*(?:[\w%'-]+\s+){0,2}|\band\s+)$/i;
const PLANT = /\b(?:almond|cashew|coconut|hemp|oat|peanut|rice|soy|sunflower)\s*$/i;
/** The other way round, "oat milk or regular" leaves the last word out behind "or". */
const SAID_AFTER = "(?!\\s*(?:or|and/or|/)\\s*(?:regular|dairy|cow'?s?|goat'?s?|whole|skim|real|normal|salted|unsalted)(?![a-z'-]))";
/** Unless what stands there is a whole milk or butter, or one plant that is not the end of a longer list. Anything else is looked up. */
function sharesLastWord(before: string): boolean {
  const joined = JOINED.exec(before);
  if (!joined) return false;
  const head = before.slice(0, joined.index), rest = head.replace(PLANT, "");
  return !/\b(?:milk|butter)s?\s*,?\s*$/i.test(head) && (rest === head || /(?:[,&/]|\b(?:or|and))\s*$/i.test(rest));
}
/**
 * "Oat milk" is no milk, and "peanut butter" is no butter. Such a name is looked up as itself, so there its last word is no food of its own.
 * The first word still is, for a person who avoids oats or peanuts. "Goat milk" stays milk, and so does the milk
 * in "oats, milk" and on the next line of a list.
 */
function withoutOtherKinds(text: string, names: ReadonlySet<string>): string {
  let rest = text;
  for (const tail of new Set([...names].map((name) => name.slice(name.lastIndexOf(" ") + 1)))) {
    let next = rest;
    for (const name of names) {
      const at = name.lastIndexOf(" "), alone = at > 0 && name.slice(at + 1) === tail ? namedAllergenHints(tail) : [], hints = alone.length ? namedAllergenHints(name) : [];
      if (alone.length && !alone.some((key) => hints.includes(key))) next = next.replace(new RegExp(`(^|[^a-z'-])(${name.slice(0, at)}) ${tail}(?![a-z'-])${SAID_AFTER}${NAME_ENDS}`, "gi"),
        (found: string, lead: string, first: string, offset: number, all: string) => sharesLastWord(all.slice(0, offset) + lead) ? found : `${lead}${first} x `);
    }
    // Where the word also stands by itself it is looked up anyway, and in its first place: a later place can be past the limit.
    if (!words(next).some((word) => namesAny(word, new Set([tail])))) rest = next;
  }
  return rest;
}

export function candidatePhrases(text: string, exclude: ReadonlySet<string>): string[] {
  // The rewrite is for single words only: a longer phrase can be a saved food, as in "chocolate oat milk".
  const single = words(withoutOtherKinds(text, exclude)), whole = words(text);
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
