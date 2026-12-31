/** Finds the foods of the Avoid list in the words of an answer. Pure. */
import { namesNoFood, spoken, withoutHow } from "@/lib/coach/card-words";
import { catalogFoodNames, spellings } from "@/lib/coach/food-names";
import { isSearchedWord, STOPWORDS } from "@/lib/coach/reply-mentions";

/** The kind of a food: to avoid "Oil, palm" is not to avoid every oil, and "Peppers, jalapeno" is not every pepper. */
const KINDS = new Set(("pepper peppers cream creams squash melon melons lettuce flour flours sweetener sweeteners oil oils sauce sauces spice spices herb herbs seasoning salt sugar sugars syrup syrups candy candies cake cakes pie pies bar bars roll rolls wrap wraps shake shakes "
  + "chip chips cracker crackers soup soups salad salads sandwich sandwiches stew stews dip dips dressing dressings juice juices powder powders meat meats sweets topping toppings").split(" "));
const MAX_WORDS = 6;

/** The catalogue puts these first, and the food after them: "Soup, gazpacho" is gazpacho. */
const KIND_FIRST = /^(?:soups?|spices|snacks|candies|beverages|alcoholic beverage|fish|desserts?), *([^,]+)/i;
/** "Feta cheese", "Cheese, feta" and "Sauce, satay" are feta and satay, but a cottage is no cheese and soy is no sauce. */
const OWN_NAME = /^(?!(?:cream|cottage|swiss|string|soy) )(\S+) (?:cheese|sauce)$/;
/** Everyday words that are a brand as well: "eat 40 g to ensure you get there". */
const WORDS_TOO = new Set(["ensure", "boost"]);
/** Alone, these say no food, or the word list of the check has them and they are looked up. */
const notAlone = (word: string) => word.length < 3 || WORDS_TOO.has(word) || spellings(word).some((form) => STOPWORDS.has(form)) || namesNoFood(word) || isSearchedWord(word);

/** Each way to say an avoided food: "Halloumi, fried" is halloumi and fried halloumi. */
function waysToSay(name: string): string[] {
  const whole = spoken(name), said = [name, withoutHow(name), name.replace(/\([^)]*\)/g, " ")].flatMap(catalogFoodNames).map(spoken);
  const short = [KIND_FIRST.exec(name)?.[1] ?? "", ...said.flatMap((way) => [OWN_NAME.exec(way)?.[1] ?? "", /^(\S+ .+) powder$/.exec(way)?.[1] ?? ""])].map(spoken);
  return [...said, ...short.filter((way) => way.includes(" ") || !notAlone(way))].filter((way) => way && (way === whole || !KINDS.has(way)));
}
/** "Hotdog" is "hot dog". Short words are not joined: "it can be an idea" has no bean in it, and "go at your pace" no goat. */
const glued = (words: string) => words.split(" ").every((word) => word.length > 2) ? words.replace(/ /g, "") : words;
const known = new WeakMap<readonly string[], { ways: ReadonlySet<string>; longest: number }>();
/** One answer is read many times against one list. */
function waysOf(avoided: readonly string[]) {
  let found = known.get(avoided);
  if (!found) {
    const all = avoided.flatMap(waysToSay);
    known.set(avoided, found = { ways: new Set(all.map(glued)), longest: Math.min(MAX_WORDS, 1 + Math.max(0, ...all.map((way) => way.split(" ").length))) });
  }
  return found;
}

const NEGATED = /^why\b|\b(?:not|never|cannot|beats?|stop (?:avoiding|skipping)|no (?:need|reason)|(?:ca|do|does|did|is|are|was|were|wo|would|should|could|has|have)nt)\b/;
const LEFT_OUT_BEFORE = new RegExp("(?:^| )(?:(?:no|without)(?: \\S+){1,3} (?:or|nor)|free (?:of|from)(?: \\S+){1,3} (?:or|and)|no|non|without|avoid|avoiding|less|low in|instead of|rather than|free of|free from"
  + "|(?:left|leave|leaving|keep|kept) out|skip|you (?:had|ate|logged)(?: \\d+ g(?: of)?)?)(?: (?:the|a|an|any|your|all|some|added))?$");
const LEFT_OUT_AFTER = /^(?:free|levels?|intake|cravings?)\b|^(?:(?:and|or) (?:(?!(?:is|are|was|were|because|since|as|so|but|while|when)\b)\S+ ){1,4})?(?:is|are)(?: both| all| already| still| now)* on your avoid list\b/;
/** These say no by themselves, also with a "not" in them. */
const NOT_OFFERED = /(?:^| )(?:blood|you (?:do not|dont|never) (?:eat|want|like)|i (?:will not|wont|cannot|cant|did not|didnt) (?:suggest|offer|use|add|include|pick))(?: (?:you|the|any|your))*$/;
/** "I swapped the paella for rice" takes it away. "I swapped rice for paella" and "I swapped the paella in" bring it. */
const TAKEN_AWAY: [RegExp, RegExp][] = [[/(?:^| )(?:swap|replac|switch)\S*(?: (?:the|a|an|any|your|that|all))?$/, /^(?:for|with|to|out)\b/], [/(?:^| )(?:take|took|taken|taking)(?: (?:the|a|an|any|your|that|all))?$/, /^out of\b/]];
/** "Without halloumi", "dairy free", "blood sugar", "halloumi is on your Avoid list": the answer does not offer it. */
const leftOut = (before: string, after: string) => NOT_OFFERED.test(before) || (!NEGATED.test(`${before} ${after}`)
  && (LEFT_OUT_BEFORE.test(before) || LEFT_OUT_AFTER.test(after) || TAKEN_AWAY.some(([first, then]) => first.test(before) && then.test(after))));
/** "It has no gluten, dairy or soy" says no three times. "No time, so rice or paella" says it once. */
const LIST = /\b(?:has|contains|made|cooked) (no|without)((?: [^\s.!?;:,()]+){1,2}(?:, [^\s.!?;:,()]+(?: [^\s.!?;:,()]+)?)+),? (?:or|nor) |\b(free (?:of|from))((?: [^\s.!?;:,()]+){1,2}(?:, [^\s.!?;:,()]+(?: [^\s.!?;:,()]+)?)+),? (?:or|and) /gi;
const eachLeftOut = (text: string) => text.replace(LIST, (_all, no: string | undefined, foods: string | undefined, free: string, others: string) => `${no ?? free}${(foods ?? others).replace(/, /g, ` or ${no ?? free} `)} or `);

/** The names of avoided foods that a text offers, as the text says them. The lookups of an answer take a few of its words only, and this reads all of them. */
export function avoidedInText(text: string, avoided: readonly string[]): string[] {
  const { ways, longest } = waysOf(avoided);
  if (ways.size === 0) return [];
  const found = eachLeftOut(text).split(/[.!?;:,()\n]+/).flatMap((part) => {
    const words = spoken(part).split(" ").filter(Boolean), names: string[] = [];
    for (let at = 0; at < words.length; at++) {
      for (let size = Math.min(longest, words.length - at); size > 0; size--) {
        const said = words.slice(at, at + size).join(" ");
        if ((size === 1 && notAlone(said)) || !spellings(said).some((form) => ways.has(glued(form)))) continue;
        if (!leftOut(words.slice(0, at).join(" "), words.slice(at + size).join(" "))) names.push(said);
        at += size - 1; break;
      }
    }
    return names;
  });
  return [...new Set(found)];
}
