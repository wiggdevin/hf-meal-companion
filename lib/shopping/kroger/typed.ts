/** What a person typed on the list: an amount in the food's name ("2 lbs ground beef", "6 bananas", "Chicken breast x3"). Pure. */
import { aisleOf, type Aisle } from "@/lib/foods/aisle";
import { saidAmount, type Amount } from "@/lib/shopping/kroger/amounts";
import { weightsOf } from "@/lib/shopping/kroger/measures";
import { isFoodWord, isFreshFood } from "@/lib/shopping/kroger/words";

const WORDS: ReadonlyMap<string, number> = new Map([["a", 1], ["an", 1], ["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6], ["half", 0.5], ["half a", 0.5]]);
const N = String.raw`(?<n>\d+ \d+/\d+|\d+/\d+|\d+(?:\.\d+)?|half a|half|an?|one|two|three|four|five|six)`;
const MEASURES = "(?:ears?|cloves?|stalks?|slices?|pieces?|lbs?|pounds?|oz|ounces?|kgs?|kilos?|g|grams?|ml|l|liters?|litres?|gal|gallons?|qts?|quarts?|pts?|pints?|fl oz|cups?|tbsp|tsp|dozens?|doz|dz|ct|count|pk|sticks?)";
const PACKS = "(?:cans?|tins?|bags?|box(?:es)?|bunch(?:es)?|packs?|packages?|pkgs?|cases?|jars?|bottles?|cartons?|loaf|loaves|heads?|tubs?|containers?|pouch(?:es)?|blocks?)";
/** "7 grain bread" and "12 inch tortillas" name a kind, and "7 up" is a name. */
const KIND_OF = "(?!(?:%|percent|grain|cheese|bean|spice|seed|pepper|hour|minute|min|inch|in|calorie|cal|star|ply|piece|layer|way|proof|meat|berry|fruit|herb|nut|alarm|point|up|x|lb|to|of)\\b)";
const re = (text: string) => new RegExp(text, "i");
/** Where an amount can stand, in the order it is looked for. What the pattern covers is cut off the name. */
const PLACES: readonly RegExp[] = [
  // "2 16 oz cans tomatoes" and "4 (14 oz) cans tomatoes" are cans.
  re(String.raw`^(?<n>\d{1,2})\s*x?\s+\(?\d+(?:\.\d+)?[\s-]*${MEASURES}\)?\s+(?<pack>${PACKS})\b(?:\s+of)?\s+(?=\S)`),
  // "2 8oz cream cheese" are two packs, and "2 10 lb potatoes" are twenty pounds.
  re(String.raw`^(?<times>\d{1,2})\s*x?\s+\(?(?<each>\d+(?:\.\d+)?)[\s-]*(?<measure>oz|ounces?|fl oz|lbs?|pounds?|g|ml|liters?|gal|gallons?)\b\)?\s+(?=\S)`),
  re(String.raw`^${N}[\s-]*x?\s*(?:(?<measure>${MEASURES})\b\.?(?:\s+(?<held>${PACKS})\b)?|(?<pack>${PACKS})\b)(?:\s+of)?\s+(?=\S)`),
  re(String.raw`^(?<times>\d{1,2})\s*x\s+(?=\S)`),
  re(String.raw`^(?<few>\d{1,2}|an?|one|two|three|four|five|six)\s+${KIND_OF}(?=[a-z]{2})`),
  re(String.raw`[\s,(-]+${N}[\s-]*(?:(?<measure>${MEASURES})\.?(?:\s+(?<held>${PACKS}))?|(?<pack>${PACKS}))\)?$`),
  re(String.raw`[\s,(]+x\s*(?<times>\d{1,2})\)?$`), re(String.raw`[\s,(]+(?<times>\d{1,2})\s*x\)?$`), re(String.raw`\s*\(\s*(?:about\s+)?(?<times>\d{1,2})\s*\)$`),
  re(String.raw`^(?:(?<pack>${PACKS})(?: of|(?<=^(?:bag|bunch|jar|can|box|carton|loaf)))|(?<measure>gallon|quart|pint|pound|dozen|liter|litre)(?: of)?)\s+(?=\S)`), re(String.raw`[\s,]*\((?<measure>gallon|quart|pint|pound|dozen|liter|litre)\)$`),
  re(String.raw`(?<=[a-z]{3})\s+(?<few>\d{1,2})$`),
  // In the middle: "Milk 1 gallon 2%".
  re(String.raw`(?<=[a-z]{3})\s+${N}[\s-]*(?<measure>lbs?|pounds?|oz|ounces?|kgs?|gal|gallons?|quarts?|pints?|liters?|fl oz)\b\.?(?=\s+\S)`),
];
const HALVES: ReadonlyMap<string, string> = new Map([["½", "1/2"], ["¼", "1/4"], ["¾", "3/4"], ["⅓", "1/3"], ["⅔", "2/3"]]);
/** One way to write it: "1½ lb" is "1 1/2 lb", and of "2-3 lbs" the larger one is bought. */
const LONG: readonly (readonly [RegExp, string])[] = [[/(?<=\d\s?)kilogram(?:me)?s?\b/gi, "kg"], [/(?<=\d\s?)gram(?:me)?s?\b/gi, "g"], [/(?<=\d\s?)millilit(?:er|re)s?\b/gi, "ml"], [/(?<=\d\s?)tablespoons?\b/gi, "tbsp"], [/(?<=\d\s?)teaspoons?\b/gi, "tsp"],
  [/^(?:about|around|roughly|approximately|approx\.?|~)\s*(?=(?:\d|an?\s|half\s))/i, ""], ...["seven", "eight", "nine", "ten", "eleven", "twelve"].map((word, i) => [new RegExp(`^${word}(?=\\s+[a-z]{2})`, "i"), String(i + 7)] as const)];
const tidy = (text: string) => LONG.reduce((left, [word, short]) => left.replace(word, short), text.replace(/[½¼¾⅓⅔]/g, (sign) => ` ${HALVES.get(sign)}`).trim()).replace(/\b(\d{1,2}) percent\b/gi, "$1%")
  .replace(/^(\d{1,2})\s*(?:-|–|to|or)\s*(\d{1,2})(?=\s*[a-z])/i, (all, a: string, b: string) => (Number(b) > Number(a) ? b : all)).replace(/\s+/g, " ").trim();
const read = (text: string): number => WORDS.get(text.toLowerCase()) ?? text.split(" ").reduce((sum, part) => { const [a, b] = part.split("/").map(Number); return sum + (b ? a / b : a); }, 0);
/** Meat that is sold in one pack of its own size. */
const PACKED = /\b(?:hot dogs?|bacon|sausages?|ham|franks?|links)\b/i, HERB = /^(?:oregano|thyme|sage|rosemary)$/i;
const SPOONS = /^(?:cups?|tbsp|tsp)$/;
const EGGS = /\beggs?\b/i, LOOSE: ReadonlySet<string> = new Set(["produce", "protein"]), MADE = /\b(?:frozen|canned|dried|pickled|crushed|diced|chopped|stewed|peeled|creamed|baked|refried|roasted|mashed|instant|powdered)\b/i;
/** Six bananas and four chicken breasts are pieces. Two milks are two packs. */
const inPieces = (food: string) => { const w = weightsOf(food, false); return LOOSE.has(shopAisle(food)) && !w.part && !w.liquid && !/\b(?:ground|minced|canned|frozen|tofu)\b/i.test(food); };
/** "Fresh sliced mushrooms" lie where the mushrooms lie, and "roma tomatoes" where the tomatoes lie. */
export function plainFood(name: string): string {
  const own = aisleOf({ name });
  if (!["other", "pantry"].includes(own) || MADE.test(name)) return name;
  const words = name.replace(/\([^)]*\)?/g, " ").split(",")[0].trim().split(/\s+/), all = [words.length, 2, 1].filter((n) => n <= words.length);
  // "Lemon pepper" is no pepper from the vegetable shelf: the words before must name no other food.
  const names = all.filter((n) => !words.slice(0, -n).some(isFoodWord)).map((n) => words.slice(-n).join(" ")).filter(Boolean).flatMap((n) => [n, n.replace(/es$/i, "")]);
  return names.find((n) => aisleOf({ name: n }) === "produce") ?? (own === "other" ? names.find((n) => aisleOf({ name: n }) !== "other") : undefined) ?? name;
}
/** Where the shop has it. A fruit or a vegetable that the app's own table does not know lies with the others. */
export function shopAisle(name: string): Aisle {
  const own = aisleOf({ name: plainFood(name) });
  return (own === "other" || own === "pantry") && !MADE.test(name) && isFreshFood(name) ? "produce" : own;
}
export type Typed = { /** The name without the amount. */ name: string; amount: Amount | null; /** A number is left in it that the app did not read as an amount. */ unread: boolean };
/** The amount is what the person wants to have in the bag, with peel and bones. The name comes back as it was when it holds none. */
export function readTyped(name: string): Typed {
  const text = tidy(name);
  for (const place of PLACES) {
    const hit = place.exec(text);
    if (!hit) continue;
    const { n = "1", times, few, each, measure = "", pack = "", held = "" } = hit.groups ?? {};
    const food = text.replace(place, hit.index > 0 ? "" : " ").replace(/^[\s,-]+|[\s,(-]+$/g, "");
    const loose = each !== undefined && LOOSE.has(shopAisle(food)) && !PACKED.test(food), count = read(times ?? few ?? n) * (loose ? Number(each) : 1), unit = each !== undefined && !loose ? "" : measure.toLowerCase();
    // "Half and half" is a food, "3 cup noodles" are three of them, and "Heinz 57" is a name.
    if (!food || !(count > 0) || /^and\b/i.test(food) || (unit === "cup" && count > 1) || (few && hit.index > 0 && shopAisle(food) === "other")) continue;
    // One pack holds the spoons and the cups of any food, up to a few cups.
    const spoons = SPOONS.exec(unit), asked = amountOf(food, { count, times: times !== undefined && !loose, few: few !== undefined, unit, pack: pack.toLowerCase() }), amount: Amount | null = asked ?? (spoons ? { kind: "pack", n: 1 } : null);
    if (!amount) continue;
    // One more amount: "1 lb pasta x2" is two pounds. Any other one is for the person to look at.
    const more = readTyped(food), twice = more.amount && / ?x ?\d+\)?$| ?\d+ ?x$/i.test(food), box = pack || held;
    const plain = more.amount ? more.name : food, canned = /^(?:can|tin)/i.test(box) && !/\bcann?ed\b/i.test(plain), block = /^block/i.test(box) && /\bcheese|cheddar|jack|gouda|colby|mozzarella|parmesan|swiss\b/i.test(plain);
    return { name: plain.charAt(0).toLocaleUpperCase() + plain.slice(1) + (canned ? ", canned" : block ? ", block" : /^bunch/i.test(box) && HERB.test(plain) ? ", fresh" : ""), amount: twice && more.amount ? { ...amount, n: amount.n * more.amount.n } : amount, unread: (more.amount !== null && !twice) || more.unread || (!asked && unit.startsWith("cup") && count > 2) };
  }
  return { name, amount: null, unread: /(?<![\d./])\b\d+\b(?![\d./]*\s*(?:%|\/|percent|grain|inch|cheese|bean|spice|up\b))/i.test(text.replace(/\b\d+\/\d+\b/g, " ")) };
}
function amountOf(food: string, { count, times, few, unit, pack }: { count: number; times: boolean; few: boolean; unit: string; pack: string }): Amount | null {
  if (times || few) {
    // Four eggs are four eggs, and "eggs x2" are two cartons.
    if (few && EGGS.test(food)) return { kind: "ct", n: count };
    // "Hot dogs x2" and "strawberries x2" are two packs: nobody writes it for two of them.
    if (inPieces(food) && !EGGS.test(food) && (few || ((weightsOf(food, false).piece ?? 0) >= 50 && !/\b(?:hot dogs?|sausages?|bacon|links|franks?)\b/i.test(food)))) return { kind: "ct", n: count };
    return few ? { kind: "pack", n: count, few: true } : { kind: "pack", n: count };
  }
  if (/^(?:doz|dz)/.test(unit)) return { kind: "ct", n: count * 12 };
  if (/^(?:ct|count|pk|(?:ear|clove|stalk|slice|piece)s?)$/.test(unit)) return { kind: "ct", n: count };
  // Four sticks of butter are one pound.
  if (/^stick/.test(unit)) return /\b(?:butter|margarine)\b/i.test(food) ? { kind: "g", n: count * 113.4 } : null;
  if (unit) return saidAmount(`About ${count} ${unit.replace(/^kilos?$/, "kg").replace(/^litres?$/, "l").replace(/^fl oz$/, "floz")}`, weightsOf(food, false));
  // "12 pack" is one pack of twelve.
  if (pack === "pack" && count > 1) return { kind: "ct", n: count };
  return { kind: "pack", n: count, ...(/^(?:can|tin|pouch|bottle)/.test(pack) ? { each: true as const } : /^(?:bag|bunch)/.test(pack) ? { bulk: true as const } : /^case/.test(pack) ? { crate: true as const } : {}) };
}
