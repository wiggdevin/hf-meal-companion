/**
 * The answers on a card that are not food, for an account with an allergy, a food rule or an Avoid list. A choice there is one of these, or every
 * food in it is found and checked. A list of what is allowed fails on the safe side: a product with an everyday name ("Smart Food") is not on it.
 * Leave out a word that names a food or a product together with another word here ("fruit" with "snacks", "power", "drink", "plus").
 */
import type { CardLine } from "@/lib/coach/card-words";
import { CUISINES, DISH_SHAPES, isFoodToo, isPlainWord } from "@/lib/coach/plain-words";

const words = (text: string) => text.trim().split(/\s+/);

/** Words that may stand beside a food without being a part of its name: "Some salmon", "More rice tonight". */
const AROUND = new Set(words(`
  a an the my your our some any no yes more less extra another usual same again please maybe instead
  today tonight tomorrow now later add eat have keep make try want prefer like i i'd i'll let's me us
`));
/** Words between two foods, or between a food and the rest: "Salmon with rice for dinner". */
const BETWEEN = new Set(words("and or with without for at on in to from of by before after during until then than as but not"));
/** Answers by themselves ("Grilled or baked?"), and a part of a name beside any other word ("fried breakfast", "protein water"). */
const ALONE = new Set(words("baked boiled cooked fried grilled raw roasted steamed water"));

const ANSWERS = new Set([...AROUND, ...BETWEEN, ...words(`
  yep nope ok okay sure thanks thank none neither either both nothing anything something everything all each every other others else different
  few fewer most least enough very really too so much many about around under between within while if when once twice soon never always
  sometimes often rarely usually already still only even almost also it its this that these those them they we he she who what which
  where why how you is are was were be been am do does did done has had will would can could should cannot let need needs
  half quarter third one two three four five six seven eight nine ten eleven twelve fifteen twenty thirty forty fifty sixty ninety hundred
  first second last next early earlier late latest

  monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday sundays
  january february march april may june july august september october november december
  day days daily week weeks weekly weekday weekdays weekend weekends month months year years morning mornings noon midday afternoon afternoons
  evening evenings night nights nightly midnight time times hour hours minute minutes min mins am pm

  cup cups glass glasses bowl bowls plate plates slice slices piece pieces portion portions serving servings scoop scoops handful handfuls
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

  goal goals target targets plan plans planned program programme progress number numbers trend chart summary status list lists shopping
  shop store stores delivery pickup budget price aisle costco aldi walmart kroger publix safeway wegmans instacart reminder reminders settings profile
  weight muscle strong stronger healthy healthier lose losing gain gaining build building maintain improve reduce increase
  option options idea ideas answer question choice choices thing things way step steps review overview check look tips tip focus routine habit habits
  change changes swap swaps move moved skip skipped show see tell open save log logged remove delete undo start stop finish finished pause repeat
  copy adjust update pick choose decide surprise help explain ask know feel feels feeling felt go going come use give get take took find leave left
  cook buy order eating ate eaten having making home work office kitchen restaurant outside inside indoors outdoors out up down off away travel
  travelling traveling trip holiday holidays family kids friends partner alone myself together people person
  little looks remind turn compare units gentle gentler calmer shorten endurance fitness bed bedtime barely closed coming needed oven stove microwave free zone
`)]);
const CONTRACTED = /^(?:do|does|did|ca|wo|is|are|was|were|have|has|had|should|could|would)n't$/;
const isAnswer = (word: string) => ANSWERS.has(word) || ANSWERS.has(word.replace(/'(?:s|re|ll|ve|d|m)?$/, "")) || CONTRACTED.test(word);

/** These have a capital in any sentence, and are no food. */
const PROPER = new Set(words("bulgarian christmas dash fitbit garmin halloween iphone jados oura peloton romanian whoop"));
/** Products that two of these words name. */
const PRODUCTS = new RegExp(`\\b(?:${[
  "after eight", "eight o'clock", "(?:fiber|fibre|protein) one", "healthy choice", "high noon", "hour energy", "in and out", "late july", "night train", "time out", "(?:too|two) good", "up and go",
].join("|")})\\b|^(?:eat more|good day|so good)$`);

/**
 * The foods that a choice names, each with the names that it can be found by. All of them have to be found: a dish that nobody knows says nothing
 * about what is in it, also when one word of it is a food ("chicken caesar wrap"). Empty when the choice is an answer that is no food.
 */
export function foodsOfChoice({ tokens, held }: CardLine): string[][] {
  const isHeld = (first: number, last: number) => held.some(({ from, through }) => first >= from && last < through);
  const product = PRODUCTS.exec(tokens.join(" ")), before = product ? product.input.slice(0, product.index).split(" ").length - 1 : 0;
  const starts = [0, ...tokens.flatMap((word, at) => BETWEEN.has(word) ? [at + 1] : [])];
  const parts = starts.map((from, i) => tokens.flatMap((word, at) => at >= from && at < (starts[i + 1] ?? Infinity) && !BETWEEN.has(word) ? [at] : []));
  return [...(product && !isHeld(before, before + product[0].split(" ").length - 1) ? [[product[0]]] : []), ...parts.flatMap((part) => {
    const inside = part.slice(part.findIndex((at) => !AROUND.has(tokens[at])), part.findLastIndex((at) => !AROUND.has(tokens[at])) + 1);
    const onADish = part.some((at) => DISH_SHAPES.has(tokens[at]));
    const answers = (word: string) => isAnswer(word) || isFoodToo(word) || (!onADish && CUISINES.has(word)) || (inside.length === 1 && ALONE.has(word));
    if (part.every((at) => answers(tokens[at])) || isHeld(inside[0], inside[inside.length - 1])) return [];
    return [[...new Set([inside, part].map((places) => places.map((at) => tokens[at]).join(" ")))]];
  })];
}

/**
 * The names in the middle of a sentence that everyday words make: "Good Culture" in "Try a Good Culture cup". The capitals say that it is a product,
 * so it has to be found too. A heading of three words and more can have a capital on each word.
 */
export function capitalNames(text: string): string[][] {
  const said = text.replace(/\u2019/g, "'").split(/\s+/).filter(Boolean).map((raw) => ({ raw, word: (/[\p{L}']+/u.exec(raw)?.[0] ?? "").replace(/'s?$/, "") }));
  const capital = (word: string) => /^\p{Lu}\p{Ll}/u.test(word), ends = (raw: string) => /[.!?:;\u2026\u2013\u2014][^\p{L}]*$/u.test(raw);
  if (said.length > 2 && said.every(({ word }) => word.length < 4 || capital(word))) return [];
  const names: string[][] = [];
  let run: string[] = [], opens = false; // The first word of a sentence has a capital in any case.
  const flush = () => {
    if (run.every(isPlainWord) && run.slice(opens ? 1 : 0).some((word) => !isAnswer(word) && !PROPER.has(word))) {
      names.push([run, ...(opens ? [run.slice(1)] : [])].map((name) => name.join(" ")));
    }
    run = [];
  };
  said.forEach(({ word }, at) => {
    const first = at === 0 || ends(said[at - 1].raw);
    if (first || !capital(word)) flush();
    if (!capital(word)) return;
    if (!run.length) opens = first;
    run.push(word.toLowerCase());
  });
  flush();
  return names;
}
