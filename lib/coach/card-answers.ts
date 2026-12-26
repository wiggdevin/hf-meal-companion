/**
 * The answers on a card that are not food, for an account with an allergy, a food rule or an Avoid list. A choice there is one of these, or every
 * food in it is found and checked. A list of what is allowed fails on the safe side: a product with an everyday name ("Smart Food") is not on it.
 * Leave out a word that names a food or a product together with another word here ("fruit" with "snacks", "power", "drink", "plus").
 */
import { spoken, type CardLine } from "@/lib/coach/card-words";
import { CUISINES, DISH_SHAPES, isFoodToo, isPlainWord } from "@/lib/coach/plain-words";

const words = (text: string) => text.trim().split(/\s+/);

/** Words that may stand beside a food without being a part of its name: "Some salmon", "More rice tonight". */
const AROUND = new Set(words(`
  a an the my your our some any no yes more less extra another usual same again please maybe instead
  today tonight tomorrow now later add eat have keep make try want prefer like i i'd i'll let's me us
`));
/** Words between two foods, or between a food and the rest: "Salmon with rice for dinner". */
const BETWEEN = new Set(words("and or with without for at on in to from of by before after during until then than as but not"));
/** With "bowl", "plate" or "cup" these make a dish of something that the name does not tell: "Protein bowl", "Breakfast plate". */
const DISH_KINDS = new Set(words("breakfast brunch carb carbs dinner energy fiber fibre lunch protein recovery snack supper vegan vegetables vegetarian veggies"));
/** How much of a food: "Two eggs", "Half a banana". Only in front of it, so "Fiber One" keeps its name. */
const AMOUNTS = new Set(words("a one two three four five six seven eight nine ten twelve half g kg lb lbs ml oz"));
/** Beside a style of cooking: "Mexican food", "Something Thai for dinner". A Turkish breakfast is a dish. */
const STYLE = new Set(words("anything dinner dinners food foods night nights recipe recipes something"));
/** The small words of a heading. */
const SMALL = new Set(words("a an and as at by for in is of on or the to vs"));
/** Answers by themselves ("Grilled or baked?"), and a part of a name beside any other word ("fried breakfast", "protein water"). */
const ALONE = new Set(words("baked boiled canned cooked fried frozen grilled raw roasted steamed water"));

const ANSWERS = new Set([...AROUND, ...BETWEEN, ...words(`
  yep nope ok okay sure thanks thank none neither either both nothing anything something everything all each every other others else different
  few fewer most least enough very really too so much many about around under between within while if when once twice soon never always
  sometimes often rarely usually already still only even almost also it its this that these those them they we who what which
  where why how you is are was were be been am do does did done has had will would can could should cannot let need needs
  half quarter third one two three four five six seven eight nine ten eleven twelve fifteen twenty thirty forty fifty sixty ninety hundred
  first second last next early earlier late latest

  monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday sundays
  january february march april may june july august september october november december
  day days daily week weeks weekly weekday weekdays weekend weekends month months year years morning mornings noon midday afternoon afternoons
  evening evenings night nights nightly midnight time times hour hours minute minutes min mins am pm

  cup cups glass glasses bowl bowls plate plates slice slices piece pieces portion portions serving servings handful handfuls
  bottle bottles liter liters litre litres gram grams kilo kilos kilogram kilograms pound pounds ounce ounces tablespoon tablespoons teaspoon
  teaspoons percent

  meal meals breakfast breakfasts brunch lunch lunches dinner dinners supper snack snacks protein carb carbs fat fats fiber fibre calorie calories
  energy veggies vegetables vegan vegetarian ingredient ingredients recipe recipes appetite hunger
  bigger big small smaller large larger light lighter heavy heavier simple simpler easy easier hard harder quick quicker fast faster slow slower
  short shorter long longer cheap cheaper cold colder warm warmer hot fresh filling sweet savory savoury spicy crunchy mild regular normal new old
  high higher low lower better worse best worst good great fine bad well right wrong true false full empty hungry tired sore rested stressed
  thirsty sick ill ready busy cooking homemade prep

  workout workouts training train trained session sessions exercise exercises gym cardio strength mobility stretch stretches stretching yoga pilates
  run runs running walk walks walking hike hikes hiking ride rides riding bike biking cycling swim swims swimming row rowing lift lifts lifting
  weights dumbbell dumbbells barbell kettlebell kettlebells bands machine machines bodyweight bench press squat squats deadlift deadlifts push pull
  pushups pullups lunge lunges plank planks upper body legs leg arms arm back chest shoulder shoulders core glutes abs hamstrings quads
  biceps triceps knee knees hip hips ankle ankles wrist wrists elbow elbows interval intervals tempo sets reps set rep rest resting recovery
  recover sleep slept sleeping race marathon triathlon warmup cooldown equipment hurts injury injured

  goal goals target targets plan plans planned program programme programmes programs progress number numbers trend chart summary status list lists shopping
  shop store stores delivery pickup budget price aisle costco aldi walmart kroger publix safeway wegmans instacart reminder reminders settings profile
  weight muscle strong stronger healthy healthier lose losing gain gaining build building maintain improve reduce increase
  option options idea ideas answer question choice choices thing things way step steps review overview check look tips tip focus routine habit habits
  change changes swap swaps move moved skip skipped show see tell open save log logged remove delete undo start stop finish finished pause repeat
  copy adjust update pick choose decide surprise help explain ask know feel feels feeling felt go going come use give get take took find leave left
  cook buy order eating ate eaten having making home work office kitchen restaurant outside inside indoors outdoors out up down off away travel
  travelling traveling trip holiday holidays family kids friends partner alone myself together people person
  little looks remind turn compare units gentle gentler calmer shorten endurance fitness bed bedtime barely closed coming needed oven stove microwave free zone badly failure stay bit groceries
  mon tue tues wed thu thur thurs fri sat sun yesterday
  ahead breathing bulk bulking checklist cheapest cut cutting deliver delivered deload display end fuel gap hearty just leftovers macros over pescatarian poorly pretty recomp sounds takeout timing track win wins birthday break eats volume yet kg km lb lbs mi
`)]);
const CONTRACTED = /^(?:do|does|did|ca|wo|is|are|was|were|have|has|had|should|could|would)n't$/;
const isAnswer = (word: string) => ANSWERS.has(word) || ANSWERS.has(word.replace(/'(?:s|re|ll|ve|d|m)?$/, "")) || CONTRACTED.test(word);

/** These have a capital in any sentence, and are no food. */
const PROPER = new Set(words("bulgarian christmas coach dash easter eve father fitbit garmin halloween iphone jados mother oura peloton post pre romanian thanksgiving valentine whoop"));
/** Whole answers that one more word would make another thing of: "Plant based" is one, and "Plant protein" is a product. */
const PHRASES = new Set(["active recovery", "air fryer", "batch cook", "batch cooking", "comfort food", "date night", "double protein", "fast food", "foam rolling", "grab and go", "just water", "kid friendly", "one pan", "one pan meal", "one pot", "one pot meal",
  "plant based", "post workout", "post workout snack", "pre workout", "pre workout snack", "sheet pan", "slow cooker", "sparkling water", "whole week"]);
/** An answer with one of these is no name: "Not sure", "Change it for me". */
const NOT_IN_NAMES = new Set(words("as at for i it me my not than that this to under until without you"));
const END = "(?= (?:and|or|please|with)\\b|$)";
const NOT_AND = new RegExp(`\\b(?:${[...BETWEEN].filter((word) => word !== "and").join("|")})\\b`);
/** Products that two of these words name. What comes after eight can also be an hour. */
const PRODUCTS = new RegExp(`\\b(?:${[
  `(?:(?<=\\b(?:an?|some) )|(?<!\\b(?:hour|late|time|when)\\b.*))after (?:8|eight)${END}`, `(?:fiber|fibre|protein) (?:1|one)${END}`, `take 5${END}`, `(?:bottles?|cartons?|cups?|glass(?:es)?) of (?:1|2|one|two)${END}`,
  "(?:7|seven) up", "better half", "cold one", "healthy choice", "high noon", "hour energy", "in and out", "late july", "night train", "now and later", "seven sundays", "(?:2|too|two) good",
  "up and go", "way better snacks?", "(?:american|swiss|vegan) slices?",
].join("|")})\\b`, "g");
const WHOLE_PRODUCTS = /^(?:eat more|good day|so good|(?:one|two) percent)$/;

/** The products with everyday names in `text`, also when their first word is the last one of the text before it: "Do you want Fiber", "One". */
export function productsIn(text: string, before = ""): string[] {
  const said = spoken(text), start = spoken(before).length;
  return [...(WHOLE_PRODUCTS.test(said) || /^\s*[12] ?%/.test(text) ? [said] : []), ...[...`${spoken(before)} ${said}`.trim().matchAll(PRODUCTS)].flatMap((found) => found.index + found[0].length > start ? [found[0]] : [])];
}

const trimmed = (tokens: readonly string[]) => tokens.slice(Math.max(0, tokens.findIndex((word) => !AROUND.has(word))), tokens.findLastIndex((word) => !AROUND.has(word)) + 1);
const withoutAmount = (tokens: readonly string[]) => tokens.slice(Math.max(0, tokens.findIndex((word) => !AMOUNTS.has(word))));
/** The pieces of a choice between the words that join two foods. A piece is an answer, or it has to be found, by one of its names. */
function piecesOf({ tokens, held }: CardLine): { said: string; names: string[]; is: "answer" | "food" | "held" }[] {
  if (PHRASES.has(trimmed(tokens).join(" ")) || tokens.every((word) => AROUND.has(word) || BETWEEN.has(word) || STYLE.has(word) || CUISINES.has(word))) return [];
  const starts = [0, ...tokens.flatMap((word, at) => BETWEEN.has(word) ? [at + 1] : [])];
  return starts.flatMap((from, i) => {
    const part = tokens.slice(from, starts[i + 1] === undefined ? tokens.length : starts[i + 1] - 1), inside = trimmed(part), first = from + part.findIndex((word) => !AROUND.has(word));
    if (!inside.length) return [];
    const isHeld = held.some((span) => first >= span.from && first + inside.length <= span.through);
    const aDish = part.some((word) => DISH_SHAPES.has(word)) && part.some((word) => DISH_KINDS.has(word));
    const answer = !aDish && part.every((word) => isAnswer(word) || isFoodToo(word) || (inside.length === 1 && ALONE.has(word)));
    // With the word in front ("No Cow", "The Laughing Cow") and without the amount. Behind a food there is only "tonight" or "please".
    const names = [inside, [...part.slice(0, part.indexOf(inside[0])), ...inside], withoutAmount(inside)].map((name) => name.join(" "));
    return [{ said: names[0], names: [...new Set(names)], is: isHeld ? "held" as const : answer ? "answer" as const : "food" as const }];
  });
}

/**
 * The foods that a choice names, each with the names that it can be found by. All of them have to be found: a dish that nobody knows says nothing
 * about what is in it, also when one word of it is a food ("chicken caesar wrap"). Empty when the choice is an answer that is no food.
 */
export const foodsOfChoice = (line: CardLine): string[][] => piecesOf(line).flatMap(({ names, is }) => is === "food" ? [names] : []);

/** What a choice can be the name of after all: two foods together ("bangers and mash"), or an answer of a few words ("Good day"). The card stays when nothing goes by it. */
export function maybeFoods(choice: string, lines: readonly CardLine[]): string[] {
  const names = lines.flatMap((line) => {
    const pieces = piecesOf(line), foods = pieces.some(({ is }) => is !== "answer"), short = (words: readonly string[]) => words.length < 5 && !words.some((word) => NOT_IN_NAMES.has(word)) ? [trimmed(words).join(" ")] : [];
    if (!pieces.length) return [];
    const pairs = line.tokens.join(" ").split(NOT_AND).flatMap((joined) => {
      const parts = joined.trim().split(/ ?\band\b ?/).filter(Boolean);
      return parts.slice(1).map((part, i) => withoutAmount(trimmed(`${parts[i]} and ${part}`.split(" "))).join(" "));
    });
    return [...(foods ? [trimmed(line.tokens).join(" "), ...pairs] : short(spoken(choice).split(" "))), ...pieces.flatMap(({ said, is }) => is === "answer" ? short(said.split(" ")) : [])];
  });
  return [...new Set(names)].filter((name) => /^[a-z']+(?: [a-z']+)+$/.test(name));
}

type Said = { word: string; first: boolean };
/** A word with a capital, or in capitals. */
const capital = (word: string) => /^\p{Lu}[\p{L}']/u.test(word);
const saidWords = (text: string): Said[] => text.replace(/\u2019/g, "'").replace(/(?<=\p{L})-(?=\p{L})/gu, " ").split(/\s+/).filter(Boolean)
  .map((raw, at, all) => ({ word: (/[\p{L}']+/u.exec(raw)?.[0] ?? "").replace(/'s?$/, ""), first: at === 0 || /[.!?:;\u2026\u2013\u2014][^\p{L}]*$/u.test(all[at - 1]) }));
/** A heading of three words and more can have a capital on each word, and has no period. */
const isHeading = (text: string, said: readonly Said[]) => said.length > 2 && !/\.\s*$/.test(text) && said.every(({ word }) => capital(word) || SMALL.has(word.toLowerCase()));
const isPlainName = (word: string) => isAnswer(word) || PROPER.has(word);

/**
 * The names in the middle of a sentence that everyday words make: "Good Culture" in "Try a Good Culture cup". The capitals say that it is a product,
 * so it has to be found too.
 */
export function capitalNames(text: string): string[][] {
  const said = saidWords(text), names: string[][] = [];
  if (isHeading(text, said)) return [];
  let run: string[] = [], opens = false; // The first word of a sentence has a capital in any case.
  const flush = () => {
    if (run.every(isPlainWord) && (productsIn(run.join(" ")).length > 0 || run.slice(opens ? 1 : 0).some((word) => !isPlainName(word)))) {
      names.push([run, ...(opens ? [run.slice(1)] : [])].map((name) => name.join(" ")));
    }
    run = [];
  };
  said.forEach(({ word, first }) => {
    if (first || !capital(word)) flush();
    if (!capital(word)) return;
    if (!run.length) opens = first;
    run.push(word.toLowerCase());
  });
  flush();
  return names;
}

/** Two words of a heading that could be such a name: "Try Good Culture Tonight". Every word has a capital there, so the card stays when nothing goes by them. */
export function headingNames(text: string): string[] {
  const said = saidWords(text), low = said.map(({ word }) => word.toLowerCase());
  if (!isHeading(text, said)) return [];
  return low.slice(1).flatMap((word, i) => [low[i], word].every((each) => each && !SMALL.has(each) && isPlainWord(each)) && ![low[i], word].every(isPlainName) ? [`${low[i]} ${word}`] : []);
}
