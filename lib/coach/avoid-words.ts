/** Finds the foods of the Avoid list in the words of an answer. Pure. */
import { namesNoFood, spoken, withoutHow } from "@/lib/coach/card-words";
import { catalogFoodNames, spellings } from "@/lib/coach/food-names";
import { isSearchedWord, STOPWORDS } from "@/lib/coach/reply-mentions";

/** The kind of a food: to avoid "Oil, palm" is not to avoid every oil. */
const KINDS = new Set(("oil oils sauce sauces spice spices herb herbs seasoning salt sugar sugars syrup syrups candy candies cake cakes pie pies bar bars roll rolls wrap wraps shake shakes "
  + "chip chips cracker crackers soup soups salad salads sandwich sandwiches stew stews dip dips dressing dressings juice juices powder powders meat meats sweets topping toppings").split(" "));
const MAX_WORDS = 6;

/** Each way to say an avoided food: "Halloumi, fried" is halloumi and fried halloumi. */
function waysToSay(name: string): string[] {
  const whole = spoken(name);
  return [name, withoutHow(name), name.replace(/\([^)]*\)/g, " ")].flatMap(catalogFoodNames).map(spoken).filter((way) => way && (way === whole || !KINDS.has(way)));
}
/** Alone, these say no food, or the word list of the check has them and they are looked up. */
const notAlone = (word: string) => word.length < 3 || spellings(word).some((form) => STOPWORDS.has(form)) || namesNoFood(word) || isSearchedWord(word);

const NEGATED = /\b(?:not|never|cannot|(?:ca|do|does|did|is|are|was|were|wo|would|should|could|has|have)nt)\b/, LEFT_OUT_BEFORE = /(?:^| )(?:no|non|without|avoid|avoiding|less|low in|blood|instead of|rather than|free of|free from)(?: (?:the|any|your|all|added))?$/;
const LEFT_OUT_AFTER = /^(?:free|levels?|intake|cravings?)\b|^(?:(?:and|or) .{1,60} )?(?:is|are)(?: both| all| already| still)? on your avoid list\b/;
/** "Without halloumi", "dairy free", "blood sugar", "halloumi is on your Avoid list": the answer does not offer it. */
const leftOut = (before: string, after: string) => !NEGATED.test(`${before} ${after}`) && (LEFT_OUT_BEFORE.test(before) || LEFT_OUT_AFTER.test(after));

/** The names of avoided foods that a text offers, as the text says them. The lookups of an answer take a few of its words only, and this reads all of them. */
export function avoidedInText(text: string, avoided: readonly string[]): string[] {
  const ways = new Set(avoided.flatMap(waysToSay));
  if (ways.size === 0) return [];
  const longest = Math.min(MAX_WORDS, Math.max(...[...ways].map((way) => way.split(" ").length)));
  const found = text.split(/[.!?;:,()\n]+/).flatMap((part) => {
    const words = spoken(part).split(" ").filter(Boolean), names: string[] = [];
    for (let at = 0; at < words.length; at++) {
      for (let size = Math.min(longest, words.length - at); size > 0; size--) {
        const said = words.slice(at, at + size).join(" ");
        if ((size === 1 && notAlone(said)) || !spellings(said).some((form) => ways.has(form))) continue;
        if (!leftOut(words.slice(0, at).join(" "), words.slice(at + size).join(" "))) names.push(said);
        at += size - 1; break;
      }
    }
    return names;
  });
  return [...new Set(found)];
}
