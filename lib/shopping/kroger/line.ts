/** One line of the list as something to look for in a shop. Pure. What only the person can read is left to the person. */
import { FOOD_DB } from "@/lib/food-db";
import { isHousehold } from "@/lib/foods/aisle";
import { ALLERGEN_RULES } from "@/lib/policy/allergen-rules";
import type { Amount } from "@/lib/shopping/kroger/amounts";
import { purposesOf, withoutPurpose } from "@/lib/shopping/kroger/ask";
import { readTyped, shopAisle } from "@/lib/shopping/kroger/typed";
import { hasOwnWords, isShelfWord, unknownWords } from "@/lib/shopping/kroger/words";

const letters = (text: string) => text.normalize("NFD").replace(/[̀-ͯ®™©'’]/g, "").toLowerCase().replace(/\bw\/o\b/g, "without").replace(/\bw\//g, "with ").replace(/&/g, " and ").replace(/\s+/g, " ").trim();
let bundled: ReadonlySet<string> | null = null;
/** The app's own food names have no wish in them: "Fish, tuna, light, canned in water, without salt". */
const isBundled = (name: string) => (bundled ??= new Set(FOOD_DB.map((f) => letters(f.name)))).has(letters(name));

/** Free of these is a claim that a label makes, in words the app knows. */
const CLAIM = "gluten|dairy|lactose|wheat|soy|egg|nut|grain", NONE = "(?:no|without|zero|0)";
/** What people say with "no", and a label says in one word. */
const HARMLESS: readonly (readonly [RegExp, string])[] = [
  [new RegExp(`\\b${NONE} (?:added |extra )?salt(?: added)?\\b|\\bsalt[- ]free\\b`, "g"), "unsalted"], [new RegExp(`\\b${NONE} (?:added |extra )?sugars?(?: added)?\\b`, "g"), "unsweetened"],
  [/\bgf\b/g, "gluten free"], [new RegExp(`\\b${NONE} pits?\\b`, "g"), "pitted"], [new RegExp(`\\b${NONE} skin\\b`, "g"), "skinless"], [new RegExp(`\\b${NONE} bones?\\b`, "g"), "boneless"],
  [/\bplease\b|\bpls\b|\bthanks?(?: you)?\b|\bon sale\b/g, " "], [/(\d) ?percent\b/g, "$1%"], [/\bnon[- ]?dairy\b/g, "dairy free"], [/\b(?:non|no)[- ]?fat\b/g, "nonfat"], [new RegExp(`\\b${NONE} (${CLAIM})s?\\s*(\\)?)$`), "$1 free$2"],
];
/** Only of fruit and vegetables: "Rye bread (no seeds)" can be about sesame. */
const SEEDLESS = new RegExp(`\\b${NONE} seeds?\\b`, "g");
/** Of these the label says it too, and the pick looks for it there. */
const WISHES = /\bnon[- ]?gmo\b|\bnot from concentrate\b/g;
/** With one of these words a line can mean the opposite of what it names: "Noodles (egg allergy)", "anything but almond". */
const CAREFUL = /\b(?:no|non|not|nor|none|without|minus|zero|avoid\w*|allerg\w*|intoleran\w*|c(?:o)?eliacs?|sensitiv\w*|cant|cannot|dont|doesnt|isnt|wont|never|except|excluding|anything|but|hold|skip|hates?|dislikes?|instead|unless|if|maybe|less than|diabet\w*|pregnan\w*|free (?:of|from))\b/;
const FREE = /([a-z]+)[- ]free\b(?! range)/g, CLAIMS = new RegExp(`^(?:${CLAIM}|sugar|fat|cage|hormone|antibiotic)$`);
/** "Pasta, gluten": with it, or without it? */
const GLUTEN = /(?<!wheat )\bgluten\b(?! ?-?free)/;
/** A diet that someone has, said about the person and not about the food: "for my vegan friend". */
const DIET = /\bfor\b.*\b(?:vegan|vegetarian|pescatarian|kosher|halal|keto|paleo|low[- ]carb|low[- ]sodium)\b/;
const FOR_CLAIM = new RegExp(`\\b(?:${CLAIM})\\b(?! ?-?free)`);
const listed = (...rules: string[]) => rules.flatMap((rule) => ALLERGEN_RULES[rule].keywords).join("|");
/** One allergy food and nothing else. The names come from the app's own allergy rules. */
const BARE = new RegExp(`^(?:(?:${Object.keys(ALLERGEN_RULES).map((rule) => listed(rule)).join("|")}|${CLAIM}|pea|coconut|corn|oat|mustard)s?|tree nuts?)(?: (?:nuts?|seeds?|butter|meat|cheese))?$`);
/** What the food is, or is made of: "Milk (oat, gluten free)" is oat milk, and "Cheese (cheddar, gluten free)" is cheddar. */
const KINDS_OF: readonly (readonly [RegExp, RegExp])[] = ([["milk|yogurt|creamer|flour", "(?:almond|oat|soy|coconut|cashew|rice|pea)s?"], ["tortillas?|pasta|noodles?|spaghetti|penne|macaroni", "corn|rice"],
  ["cheese", listed("dairy")], ["fish|seafood|shellfish", listed("fish", "shellfish")], ["nuts?", listed("tree-nut", "peanut")]] as const).map(([food, kinds]) => [new RegExp(`\\b(?:${food})$`), new RegExp(`^(?:${kinds})$`)]);
/** The app cannot tell what the line leaves out, so nothing is picked for it. */
function isUnclear(text: string, offered: boolean): boolean {
  if (CAREFUL.test(text.replace(WISHES, " ")) || GLUTEN.test(text) || DIET.test(text) || purposesOf(text).some((why) => FOR_CLAIM.test(why))) return true;
  const outside = text.replace(/\([^)]*\)?/g, " ");
  // "Oat or almond milk": which one it is, is the person's choice.
  if ((!offered && /\bor\b/.test(outside)) || purposesOf(outside).some((why) => / ?-?free\b/.test(why))) return true;
  const [first = "", ...rest] = text.split(/[,;()/]/).map((part) => part.trim());
  let free = false;
  for (const { 0: all, 1: of, index = 0 } of text.matchAll(FREE)) {
    free = true;
    const before = text.slice(0, index).trimEnd(), after = text.slice(index + all.length).trim();
    // "Egg and gluten free", "nut/dairy free": free of both, and only one of them stands next to the word. "Milk, lactose free" is milk.
    if (!CLAIMS.test(of) || /(?<!free)(?: and| or|\/|\+)$/.test(before) || (before.endsWith(",") && /^[a-z]/.test(after) && BARE.test(before.slice(0, -1).split(/[(,;]/).at(-1)?.trim() ?? ""))) return true;
  }
  // "Noodles (gluten free, egg)", "Granola, peanuts, gluten free": with it, or free of it?
  const kinds = /\b(?:nut|soy|grain)s?[- ]free\b/.test(text) ? undefined : KINDS_OF.find(([food]) => food.test(first))?.[1];
  return free && rest.map((part) => part.replace(/^(?:raw|roasted|whole|chopped|sliced|any|some)\s/, "")).some((part) => BARE.test(part) && !kinds?.test(part));
}
/** The note the app writes: "About 2.5 lb cooked · 5 meals". Any other one is the person's. */
const APP_NOTE = /^(?:about [\d.]+(?: ?[a-z]+)?(?: cooked)?(?: \+ [\d.]+(?: ?[a-z]+)?(?: cooked)?)*(?: · )?)?(?:\d+ meals?)?$/i;

export type ReadLine = {
  /** The food to look for, without the amount. */
  name: string; amount: Amount | null;
  /** All of it was read. When not, the person looks at the label. */
  sure: boolean;
  /** A number in it was not read as an amount. */
  unread: boolean;
  /** It has a word the app does not know, or asks for something that not every label says. Only a label with that word is the food. */
  own: boolean;
};
/** `offered`: the app put it on the list, so an unknown word in its name comes from a food table and is no wish. Null: only the person can read it. */
export function readLine(line: { name: string; note: string | null }, offered: boolean): ReadLine | null {
  const note = line.note?.trim() ?? "", own = APP_NOTE.test(note) ? "" : note;
  if (isHousehold(line.name)) return null;
  // A note that is only an amount belongs to the name: "Potatoes", "5 lb".
  const plain = readTyped(line.name), counted = own ? readTyped(`${line.name} ${own}`) : plain, inNote = own !== "" && counted.amount !== null && letters(counted.name).replace(/, (?:canned|block)$/, "") === letters(plain.name);
  const { name: typed, amount, unread } = inNote ? counted : plain, more = own && !inNote ? ` (${own.replace(/[()]/g, " ")})` : "";
  // A food table says how the food was cooked: "without salt". On a person's own line it is a wish.
  const bundled = isBundled(line.name) && !more, read = bundled || (offered && !more) ? typed.replace(/,? with(?:out)? salt\b(?: added)?/gi, "") : typed;
  if (bundled) return { name: read, amount, sure: true, unread, own: false };
  const written = letters(`${read}${more}`), whole = HARMLESS.reduce((t, [from, to]) => t.replace(from, to), shopAisle(read.replace(/,?\s*\b(?:no|without|zero) seeds?\b/i, "")) === "produce" ? written.replace(SEEDLESS, "seedless") : written);
  if (isUnclear(whole, offered && !more)) return null;
  const text = withoutPurpose(whole).replace(/\s+/g, " ").trim();
  // "Nuts" on the list can be any of them.
  if (!offered && isShelfWord(text)) return null;
  const unknown = unknownWords(text);
  if (!unknown.length || !offered || more) return { name: text, amount, sure: true, unread, own: hasOwnWords(text) };
  const known = (part: string) => !unknownWords(`x, ${part}`).length, [first, ...rest] = text.replace(/\([^)]*\)?/g, " ").split(",");
  const kept = [first.trim(), ...rest.filter(known).map((p) => p.trim())], notes = [...text.matchAll(/\(([^)]*)\)?/g)].flatMap(([, n]) => n.split(/[,;]/)).filter(known);
  // "Fish, branzino" without its second word is any fish.
  return isShelfWord(first) ? null : { name: `${kept.filter(Boolean).join(", ")}${notes.map((n) => ` (${n.trim()})`).join("")}`, amount, sure: false, unread, own: false };
}
