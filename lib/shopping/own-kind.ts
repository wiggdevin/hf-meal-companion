/** Words that name a food only because the product is of that kind: the cheese in "Vegan Cheese" is no milk, and the soy sauce in "Gluten Free Soy Sauce" no wheat.
 *  In a name only the words right next to the promise go, and only when all that follows is known here: in "Vegan Curry High Protein Salmon Bowl" the salmon is fish. */
import { allKnown, only } from "@/lib/shopping/known-words";
import { BESIDE_IT, besides, FORMS, FROM, MADE_FROM, OTHER_MILK, read, SIZES, TASTES, WITH_TASTE } from "@/lib/shopping/name-claims";
import { textOf } from "@/lib/shopping/product-words";

/** `by`: what promises it, `kind`: the words, `left`: what stays of them, `named`: those that count again in a description, because "may contain milk" is a warning. */
const KINDS = ([
  { says: /\bgluten|\bgf\b/i, by: "gluten[\\s-]free|gf", kind: "pretzels?|pitas?|panko|udon|bread\\s?crumbs", left: "bites" }, { says: /\bgluten|\bgf\b/i, by: "gluten[\\s-]free|gf", kind: "soy\\ssauce|teriyaki", left: "soybean" },
  { says: /\bvegan\b|\bdairy|\bmilk/i, by: "vegan|(?:dairy|milk)[\\s-]free|plant[\\s-]based", kind: "(?:ice|sour|whipped)[\\s-]?creams?|cream\\scheese|cheeses?|cheesecakes?|buttercream|(?:cookie\\s)?butter|creamers?|yogh?urts?|milkshakes?|mozzarella|cheddar|parmesan|feta|gouda|ricotta|custard", left: "bites", named: "(?:butter)?milks?|creams?" },
  { says: /\bvegan\b|\beggs?\b/i, by: "vegan|egg[\\s-]free|plant[\\s-]based", kind: "mayo(?:nnaise)?|aioli|meringues?|omelett?es?", left: "bites", named: "(?:scrambled\\s)?eggs?" },
  { says: /\bvegan\b/i, by: "vegan|plant[\\s-]based", kind: "burgers?|meatballs?|sausages?|jerky|bacon|ham|pepperoni|chorizo|nuggets", left: "bites", named: "beef|chicken|turkey|pork|fish|tuna|salmon|shrimps?|crab|honey" },
] as const).map((one) => {
  const named = "named" in one ? `|${one.named}` : "", words = `(?:${one.kind}${named})`, run = `${words}(?:\\s${words})*`, taste = `${TASTES}|${MADE_FROM}`;
  return { ...one, its: only(one.kind), any: only(`${one.kind}${named}`),
    // § is a promise about this food, ¤ another one, or "high protein". Between it and the word stands only a taste, or what it is made of.
    behind: new RegExp(`(§[\\s,]*(?:(?:${taste}|¤)[\\s,]+){0,5}?)(${run})(?![\\p{L}\\d])`, "giu"), before: new RegExp(`(?<![\\p{L}\\d])(?<!\\breal\\s)(${run})(?=(?:\\s(?:${FORMS}))*[\\s,(|¤-]*§)`, "giu"),
    said: new RegExp(`(?<![\\p{L}\\d-])(?:${one.by})\\s(?:(?:(?:${taste})[\\s,]+){0,5}?(?:${one.kind})|${run})(?:\\s${words})*(?![\\p{L}\\d])`, "giu") };
});
const FORM = only(FORMS), MARKS = /[\uE000-\uE0FF]/g;
/** `name`: what is left of a name with its own promise, for the food rules. `own`: the words of its kind that went. */
export function ofItsKind(name: string, promises: string): { name: string; own: string[] } {
  const found = promises ? read(name) : null; if (!found) return { name: besides(name, promises), own: [] };
  const own = new Set<string>(), marks = found.marked.match(MARKS) ?? []; let left = found.marked;
  for (const kind of KINDS) {
    const text = left.replace(MARKS, (mark) => kind.says.test(found.promises[mark.charCodeAt(0) - 0xe000] ?? "") ? "§" : "¤");
    const gone = (words: string, at: number, all: string) => {
      const next = all.slice(at + words.length).split(/[,(|]|\s-\s/)[0].replace(WITH_TASTE, " ").replace(/[§¤]/g, " ");
      if (!allKnown(next, SIZES, BESIDE_IT, FROM, FORM)) return words;
      for (const word of words.match(kind.its) ?? []) own.add(word.toLowerCase().replace("mayonnaise", "mayo"));
      return ` ${kind.left} `;
    };
    let at = 0;
    left = text.replace(kind.behind, (_all, start: string, words: string, from: number, all: string) => start + gone(words, from + start.length, all)).replace(kind.before, (words: string, _one, from: number, all: string) => gone(words, from, all)).replace(/[§¤]/g, () => marks[at++]);
  }
  return { name: left.replace(MARKS, " ").replace(/\s+/g, " ").trim(), own: [...own] };
}
/** What they look for is only a question: every product that comes back is judged by itself. So here a promise goes for all of it. */
export function lookedFor(query: string, promises: string): string {
  const found = OTHER_MILK.test(query) ? null : read(query); if (!found) return besides(query, promises);
  return KINDS.reduce((words, kind) => found.promises.some((one) => kind.says.test(one)) ? words.replace(kind.any, ` ${kind.left} `) : words, found.marked).replace(MARKS, (mark) => { const said = found.promises[mark.charCodeAt(0) - 0xe000]; return !said || promises.includes(said) ? " " : said; }).replace(/\s+/g, " ").trim();
}
/** The flavour of a vegan cheese: "Cheddar". On a vegan burger the cheddar is a cheese, so the title has to be of the same kind. "Vanilla Cream" is a taste of anything that has no milk. */
export const flavourOfKind = (flavour: string, own: readonly string[], promises: string): string =>
  KINDS.reduce((words, kind) => own.some((word) => allKnown(word, kind.its)) ? words.replace(kind.its, kind.left) : words, /\bvegan\b|\bdairy|\bmilk/i.test(promises) ? flavour.replace(/\b(?:cookies|strawberr(?:y|ies)|peach(?:es)?|vanilla|orange|banana|caramel|chocolate|coconut)\s(?:(?:and|&|n['’]?)\s)?cream\b/gi, "vanilla") : flavour);

/** "Our vegan cheese" in a description. Not in "we have no vegan cheese". */
const DENIED = /\b(?:not|never|no|non|without|unless|except|instead|ask|isn|aren)\b|n['’]t\b/i;
/** What can stand before the thing that a sentence is about: "The creamiest ice cream", "Crunchy pretzels". It needs one of these, because "Butter, salt" is a list. */
const ITS = `(?:an?|the|our|this|these|your|vegan|(?:dairy|gluten|egg|milk)[\\s-]free|plant[\\s-]based|delicious|tasty|tastiest|best|rich|smooth|thick|aged|melty|stretchy|artisan|gourmet|handmade|creamiest|perfect|ultimate|premium|light|fluffy|tamari|twisted|${TASTES}|${MADE_FROM})`;
/** In a sentence with one of these it can be a warning, or another product. */
const NOT_OURS = /%|\b(?:contain\w*|traces?|ingredients?|facilit\w*|baker\w*|kitchens?|creamer(?:y|ies)|factory|rooms?|lines?|equipment|plant(?![\s-]based)|process\w*|handle[sd]?|shared?|sharing|same|also|too|other|regular|real|normal|classic|original|next|uses?|used|lactose|where|we|us|half|not|never|cannot|may|might|contact|here|cut|stored|kept|present|around|touch\w*|cows?|goats?|slicers?|scoops?|staff)\b|n['’]t\b/i;
/** The same in a description: "our vegan cheese", and the words that went from the name, where the sentence is about this product, or says what it is like. */
export function ofItsKindIn(text: string, own: readonly string[], promises: string): string {
  if (!promises) return text;
  const words = own.map((word) => `${word.replace(/\s+/g, "\\s")}${word === "mayo" ? "(?:nnaise)?" : "s?"}`).join("|");
  const its = new RegExp(`(^\\W*(?:${ITS}[\\s,]+){1,6}?|\\b(?:this|these|like)\\s(?:${ITS}\\s){0,3}?)(?:${words})(?![\\p{L}\\d]|\\s*[:(]|\\s*,(?!\\s(?:made|that|which|now|perfect|ideal|great)\\b))`, "giu");
  return text.split(/\n+|(?<=[.!?;•|])\s+/).map(textOf).map((one) => {
    const said = DENIED.test(one) ? one : KINDS.reduce((left, kind) => kind.says.test(promises) ? left.replace(kind.said, ` ${kind.left} `) : left, one);
    return !own.length || NOT_OURS.test(one) ? said : said.replace(its, "$1bites");
  }).join(" ");
}
