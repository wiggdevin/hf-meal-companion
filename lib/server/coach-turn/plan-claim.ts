/** Tells when a reply says that the exercises of a workout changed. With no action behind it, nothing did. */
import { LIFT_WORD } from "@/lib/coach/intent";
import type { TrainingPlan } from "@/lib/coach/training-plan";
import { allCatalogMovements } from "@/lib/training/strength-program";

export const PLAN_NOT_CHANGED = "I have not changed your workout yet. Tell me which exercise to change, and in which workout, and I will.";
const CHANGED = /(?:^(?:\W*(?:done|ok|okay|sure|alright|got it)\b)?\W*(?:(?:just|already|now)\s+)?|\bI(?:['’]ve| have)?\s+(?:(?:just|already|now)\s+)?)(?:swapped|switched|replaced|changed|took out|taken out|dropped|added|removed)\b/i;
const EARLIER = /\b(?:yesterday|ago|earlier|last\s+(?:week|month|time|night|session|workout|(?:mon|tues|wednes|thurs|fri|satur|sun)day))\b/i;
const ASKS_OF_THE_PAST = /\bdid\s+(?:you|we)\s+(?:\w+\s+){0,2}?(?:swap|switch|replace|change|add|remove|drop|take|do)\b|\b(?:have|has)\s+(?:you|we|it)\s+(?:\w+\s+){0,2}?(?:swapped|switched|replaced|changed|added|removed|dropped|taken|done)\b|\bwhat\s+(?:has\s+)?changed\b/i;
/** "Plan a workout for tomorrow": then "I added lunges and took out the pull-ups: dips 3 x 12" is the new workout itself. "Swap the squats" and "add core to my workout" ask for a change. */
const ASKS_NEW = /\b(?:plan|make|create|build|write|design|organi[sz]e|arrange|schedule|set up|give|get|send|show|suggest|need|want|like|do)\b[^.?!]*?\b(?:an?|some|another|one)\s+(?:[\w'’-]+\s+){0,4}?(?:workouts?|sessions?|routines?|programs?|circuits?|(?:leg|push|pull|chest|back|arm|upper|lower)(?:[\s-]body)?\s+day)\b/i;
const ASKS_CHANGE = /\b(?:swap|switch|replace|change|add|remove|drop|take\s+out|move|edit|update|instead|to my|in my|from my)\b/i, WITH_SETS = /\b\d+\s?[x×]\s?\d+\b|\b\d+\s+(?:sets|reps|rounds|minutes|seconds|min|sec)\b/i;
const letters = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** One sentence has both the change and an exercise: without one it can be about food. A change of another day is no claim, nor is the answer to "what did you change?" or a new workout with its sets to somebody who asked for one. */
export function claimsPlanChange(reply: string, asked: string, plan?: TrainingPlan): boolean {
  if (ASKS_OF_THE_PAST.test(asked) || (ASKS_NEW.test(asked) && !ASKS_CHANGE.test(asked) && WITH_SETS.test(reply))) return false;
  const names = [...(plan?.workouts ?? []).flatMap((w) => w.exercises), ...allCatalogMovements()].map(letters);
  return reply.split(/(?<=[.!?])\s+|\n+/).some((said) => CHANGED.test(said) && !EARLIER.test(said) && !/\?\W*$/.test(said) && (LIFT_WORD.test(said) || names.some((name) => letters(said).includes(name))));
}
