// Everyday food and training asks that open like a medical question. Server only: the phone's setup check keeps the full list.
import { classifyMedical } from "@/lib/coach/deflect";

const words = (list: string) => list.trim().split(/\s+/).join("|");
const HOW = `(?:(?:${words("big brown white black red sweet whole lean plain greek cottage peanut ground grilled baked roasted fried boiled scrambled mashed usual morning evening")}) ){0,2}`;
const FOOD = words(`chicken turkey beef steak pork bacon ham lamb fish salmon tuna cod shrimp prawns egg eggs tofu tempeh beans lentils chickpeas hummus yogurt yoghurt milk cheese butter
  rice pasta noodles quinoa couscous oats oatmeal porridge cereal granola bread toast bagel bagels tortilla tortillas wrap wraps sandwich sandwiches burger burgers pizza potato potatoes fries
  salad vegetables veggies veg broccoli spinach carrots peppers tomato tomatoes avocado fruit banana bananas apple apples berries blueberries strawberries grapes
  nuts almonds soup smoothie smoothies coffee chocolate sugar carbs dessert`);
/** Kept out of "should I stop …", where they can mean eating nothing. */
const MEAL = words("protein breakfast lunch dinner snack snacks");
const SPORT = words(`training workout workouts cardio lifting weights squat squats deadlift deadlifts bench lunges running jogging walking cycling biking swimming rowing yoga pilates stretching`);
/** "My usual morning routine" can be the pills of the morning, and so can "my routine" alone. "My workout routine" and "a new routine" to start are not. */
const PLAN = `(?:${SPORT}) (?:program|routine)|(?<!(?:morning|day) )program`, NEW_ONE = "(?<=\\b(?:an?|new|another) )routine";
const TRAINING = `(?:${SPORT}|program|routine)`;
const THE = "(?:(?:my|the|a|an|new|another|more|so much|so many|any) ){0,2}";
const ASKS = new RegExp(`\\b(?:${[
  `(?:double|halve) my ${HOW}(?:(?:${FOOD}|${MEAL})(?: portion| serving)?|${TRAINING} (?:volume|sets|reps))`,
  `should i (?:stop|quit) doing ${THE}(?:${PLAN}|${SPORT})`,
  `should i start doing ${THE}(?:${PLAN}|${NEW_ONE}|${SPORT})`,
  `should i start (?:my (?:day|morning) )?(?:(?:with|on|eating|having|drinking|cooking|making|tracking) )?${THE}(?:${PLAN}|${NEW_ONE}|${HOW}(?:${FOOD}|${MEAL}|${SPORT}))`,
  `should i (?:stop|quit) (?:(?:eating|having|drinking|buying) )?${THE}(?:${PLAN}|${HOW}(?:${FOOD}|${SPORT}))`,
  "(?:is|are) my gut (?:logs?|check ins?|entry|entries|notes?) (?:saved|done|logged|synced)",
].join("|")})\\b`);
const AT_A_MEAL = /\b(?:at|for|with) (?:my )?(?:breakfast|lunch|dinner)\b/;
/** Everything else such an ask may hold. Any other word, number or sign keeps the doctor reply, so what is not known here is never guessed. */
const HARMLESS = new Set(`can could you will would i please hey hi dash coach or and just now again instead then today tonight tomorrow this next on in at for the my
  week weekend weekends morning mornings afternoon evening evenings night day days monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday sundays`
  .trim().split(/\s+/)).add("|");

/** Whether the coach leaves a message to the doctor: every message `classifyMedical` names, except one everyday ask with nothing else in it. */
export function needsDoctor(text: string): boolean {
  if (!classifyMedical(text).deflect) return false;
  // "|" keeps a stop in place, so "Should I stop? Training tomorrow" and "Should I stop- training tomorrow" are not read as "should I stop training".
  const plain = String(text).toLowerCase().replace(/[.,?!\r\n]+|\s-+|-+\s|-{2,}/g, " | ").replace(/[\s-]+/g, " ").trim();
  const rest = plain.replace(ASKS, " ").replace(/\b(?:stop|quit)\b/.test(plain) ? /$^/ : AT_A_MEAL, " ").trim();
  return rest === plain || !rest.split(/\s+/).every((word) => word === "" || HARMLESS.has(word));
}
