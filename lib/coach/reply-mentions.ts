// Pure food-mention detection: deterministic lexicon hits plus bounded best-effort phrase sweep.
import raw from "@/lib/food-db.json";
import { catalogNameMatches } from "@/lib/coach/food-names";
import { PREP_WORDS } from "@/lib/search/query";
import { DISH_MARKERS } from "@/lib/search/rerank";

export const MAX_SWEEP_CANDIDATES = 6;
/** Phrases of one text on a card. More than a choice of 40 characters can hold. */
const MAX_CARD_PHRASES = 20;
const MIN_WORD_LENGTH = 3;
const STOPWORDS = new Set((
  "the and for you your with that this have has had are is was were will would could should can today about some "
  + "more than then just like get got into onto from when what how why who let know want need feel feeling great "
  + "good nice try trying meal day days plan planned still also any other one two three much many lot lots each "
  + "every next over under out sounds sound look looks looking add added keep keeping here there which these those right pick choose build water dates orange"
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

export function lexiconMentions(text: string): string[] {
  const forms = lexiconForms();
  const tokens = words(text);
  const used = new Array<boolean>(tokens.length).fill(false);
  const found = new Set<string>();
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
      found.add(from !== i || through !== i + n ? tokens.slice(from, through).join(" ") : canonical);
      used.fill(true, from, through);
    }
  }
  return [...found];
}

export const namesAny = (phrase: string, names: ReadonlySet<string>): boolean =>
  spellings(phrase).some((form) => names.has(form));

export function candidatePhrases(text: string, exclude: ReadonlySet<string>): string[] {
  const tokens = words(text);
  const seen = new Set<string>();
  const out: string[] = [];
  for (let n = 1; n <= 3 && out.length < MAX_SWEEP_CANDIDATES; n++) {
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

/** Short names that a word search cannot find. Only for a card: in a chat about training, "PB" is a personal best. */
const SHORT_NAMES: Readonly<Record<string, string>> = {
  pb: "peanut butter", pbj: "peanut butter", oj: "orange juice", mac: "macaroni", blt: "bacon sandwich",
};
export const cardWording = (text: string): string => words(text).map((w) => SHORT_NAMES[w] ?? w).join(" ");
/** A text with letters that the food search does not know, so nothing can be said about the foods in it. */
export const unreadable = (text: string): boolean => /[^\P{L}a-zA-Z]/u.test(text.normalize("NFD"));

/** The words of one text on a card that can name a food by themselves: all of them, less those of a food that is known. */
export function cardWords(text: string, known: ReadonlySet<string>): string[] {
  const covered = new Set(lexiconMentions(text).flatMap(words));
  return words(text).filter((w) => w.length >= MIN_WORD_LENGTH && !covered.has(w) && !namesAny(w, known)
    && (!STOPWORDS.has(w) || w === "orange" || w === "dates"));
}

/** The phrases of one text on a card around a word in `open`: a word that names no food by itself ("rice krispies"). */
export function cardPhrases(text: string, open: ReadonlySet<string>, known: ReadonlySet<string>): string[] {
  const edge = (w: string) => w.length >= MIN_WORD_LENGTH && !STOPWORDS.has(w);
  const tokens = words(text), out = new Set<string>();
  for (let n = 2; n <= 3; n++) {
    for (let i = 0; i + n <= tokens.length && out.size < MAX_CARD_PHRASES; i++) {
      const gram = tokens.slice(i, i + n), phrase = gram.join(" ");
      if (gram.some((w) => open.has(w) && !PROSE_MODIFIERS.has(w)) && edge(gram[0]) && edge(gram[n - 1])
        && !namesAny(phrase, known)) out.add(phrase);
    }
  }
  return [...out];
}

export const hitNamesPhrase = (hitName: string, phrase: string): boolean => catalogNameMatches(hitName, phrase);
