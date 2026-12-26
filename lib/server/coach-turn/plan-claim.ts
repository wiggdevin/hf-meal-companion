/** Tells when a reply says that the exercises of a workout changed. With no action behind it, nothing did. */
import { LIFT_WORD } from "@/lib/coach/intent";
import type { TrainingPlan } from "@/lib/coach/training-plan";
import { allCatalogMovements } from "@/lib/training/strength-program";

export const PLAN_NOT_CHANGED = "I have not changed your workout yet. Tell me which exercise to change, and in which workout, and I will.";
/** Said after a new workout that tells what it swapped or added: those words can also be read as a change to the plan. */
export const onlyInTheChat = (plan?: TrainingPlan): string => plan?.workouts.length ? "This workout is only here in our chat: your saved plan has not changed." : "This workout is only here in our chat.";
const CHANGED = /(?:^(?:\W*(?:done|ok|okay|sure|alright|got it)\b)?\W*(?:(?:just|already|now)\s+)?|\bI(?:['’]ve| have)?\s+(?:(?:just|already|now)\s+)?)(?:swapped|switched|replaced|changed|took out|taken out|dropped|added|removed)\b/i;
const EARLIER = /\b(?:yesterday|ago|earlier|last\s+(?:week|month|time|night|session|workout|(?:mon|tues|wednes|thurs|fri|satur|sun)day))\b/i;
const ASKS_OF_THE_PAST = /\bdid\s+(?:you|we)\s+(?:\w+\s+){0,2}?(?:swap|switch|replace|change|add|remove|drop|take|do)\b|\b(?:have|has)\s+(?:you|we|it)\s+(?:\w+\s+){0,2}?(?:swapped|switched|replaced|changed|added|removed|dropped|taken|done)\b|\bwhat\s+(?:has\s+)?changed\b/i;
/** "Plan a workout for tomorrow": then "I added lunges and took out the pull-ups: dips 3 x 12, lunges 3 x 10" is the new workout itself. "Swap the squats" and "add core to my workout" ask for a change. */
const PLANS = "plan|create|build|write|design|organi[sz]e|arrange|schedule|set up", A_WORKOUT = "(?:workouts?|sessions?|routines?|programs?|circuits?|(?:leg|push|pull|chest|back|arm|upper|lower)(?:[\\s-]body)?\\s+day)";
const ASKS_NEW = new RegExp(`\\b(?:(?:${PLANS}|make|give|get|send|show|suggest|need|want|like|do)\\b[^.?!]*?\\b(?:an?|some|another|one)|(?:${PLANS})\\s+(?:(?:me|us)\\s+)?(?:my|the|our)|(?:${PLANS}|make|give\\s+me|do)(?!\\s+(?:my|the|our|your|this|that)\\b))\\s+(?:[\\w'’-]+\\s+){0,4}?${A_WORKOUT}\\b|\\b(?:make|give|write|create|build)\\s+(?:me\\s+)?an?\\s+(?:[\\w'’-]+\\s+){0,2}?plan\\s+for\\s+(?:the\\s+gym|my\\s+training)\\b|\\bwhat\\s+(?:should|can|could|do)\\s+I\\s+(?:train|lift|do\\s+(?:at|in)\\s+the\\s+gym)\\b`, "i");
const ASKS_CHANGE = /\b(?:swap|switch|replace|change|add|remove|drop|take\s+out|move|edit|update|instead|to my|in my|from my)\b/i;
/** A workout has at least two exercises with their sets. */
const SETS = /\b\d+\s?[x×]\s?\d+\b|\b\d+\s+(?:sets|reps|rounds|minutes|seconds|min|sec)\b/gi;
/** What is saved already: "tomorrow's workout", "your plan", "every week". */
const OF_THE_PLAN = /^\W*done\b|\b(?:updated|saved)\b|\b(?:your\s+(?:[\w'’-]+\s+){0,3}?(?:plan|program|schedule|week|workouts?|sessions?|routines?|day)|(?:today|tonight|tomorrow|\w+day)['’]s\s+(?:[\w'’-]+\s+){0,2}?(?:workout|session|routine)|(?:every|each)\s+week|weekly|from\s+now\s+on)\b/i;
/** "I added squats 3 x 10 and rows 3 x 12 to your log" is about what they did, and no new workout. "Rows 3 x 12, so you can put them in your log" is one. */
const TO_THE_LOG = /\badded\b.*?(?<!\b(?:according|compared|thanks|due|similar|next)\s)\b(?:to|into)\s+(?:your|the)\s+(?:[\w'’-]+\s+)?(?:log|diary|history)\b/i, LATER = /\b(?:so|when|once|after|then|can|could|will|want|let)\b|['’]ll\b/i;
const letters = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/);

/** With no action behind it, nothing is in the log. */
export const claimsLog = (reply: string): boolean => sentences(reply).some((said) => CHANGED.test(said) && TO_THE_LOG.test(said) && !LATER.test(said));

/** One sentence has both the change and an exercise: without one it can be about food. A change of another day is no claim, nor is the answer to "what did you change?". */
export function claimsPlanChange(reply: string, asked: string, plan?: TrainingPlan): boolean {
  if (ASKS_OF_THE_PAST.test(asked)) return false;
  const names = [...(plan?.workouts ?? []).flatMap((w) => w.exercises), ...allCatalogMovements()].map(letters);
  return sentences(reply).some((said) => CHANGED.test(said) && !EARLIER.test(said) && !/\?\W*$/.test(said) && (LIFT_WORD.test(said) || names.some((name) => letters(said).includes(name))));
}

/** The answer has a workout of its own, and they asked for no change. Such an answer is never taken away: it gets the line of `onlyInTheChat` behind it. */
export const hasWorkout = (reply: string, asked: string): boolean => !ASKS_CHANGE.test(asked) && !claimsLog(reply) && (reply.match(SETS)?.length ?? 0) > 1;

/** Next to a workout: they did not ask for a new one, or the answer names what is saved. Then the model says once more whether it changes the plan. */
export const mayMeanThePlan = (reply: string, asked: string, plan?: TrainingPlan): boolean =>
  !ASKS_NEW.test(asked) || OF_THE_PLAN.test(reply) || (plan?.workouts ?? []).some(({ name }) => letters(reply).includes(letters(name)));
