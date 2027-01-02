// Action registry; ACTION_SPECS order is pinned by action-golden (provider enum & positional docs).
import type { z } from "zod";
import { buildActionSchemas } from "@/lib/coach/actions/schemas";
import { addToShoppingList } from "@/lib/coach/actions/add-to-shopping-list";
import { changeExercisesOf } from "@/lib/coach/actions/change-exercises";
import { changeKitchen } from "@/lib/coach/actions/change-kitchen";
import { changeShoppingList } from "@/lib/coach/actions/change-shopping-list";
import { buildShoppingList } from "@/lib/coach/actions/build-shopping-list";
import { DAY_TYPE_CLAIM } from "@/lib/coach/actions/day-type-claim";
import { changeRuns, claimsRuns } from "@/lib/coach/actions/change-runs";
import { correctAmount } from "@/lib/coach/actions/correct-amount";
import { deleteEntry } from "@/lib/coach/actions/delete-entry";
import { addToAvoid, addToEats, removeFromAvoid, removeFromEats } from "@/lib/coach/actions/food-lists";
import { logGut } from "@/lib/coach/actions/log-gut";
import { logMeal } from "@/lib/coach/actions/log-meal";
import { logWater } from "@/lib/coach/actions/log-water";
import { logWorkoutOf } from "@/lib/coach/actions/log-workout";
import { logWeight } from "@/lib/coach/actions/log-weight";
import { markEaten, markNotEaten } from "@/lib/coach/actions/mark-eaten";
import { moveEntry } from "@/lib/coach/actions/move-entry";
import { moveSlot } from "@/lib/coach/actions/move-slot";
import { moveWorkout } from "@/lib/coach/actions/move-workout";
import { NOTE_CLAIM } from "@/lib/coach/actions/note-claim";
import { noteMeal } from "@/lib/coach/actions/note-meal";
import { planMeals } from "@/lib/coach/actions/plan-meals";
import { removeLoggedFood } from "@/lib/coach/actions/remove-logged-food";
import { saveRecipe } from "@/lib/coach/actions/save-recipe";
import { deleteReminder } from "@/lib/coach/actions/delete-reminder";
import { setMealCount } from "@/lib/coach/actions/set-meal-count";
import { routineChange } from "./routine-change";
import { setDayType } from "@/lib/coach/actions/set-day-type";
import { setMealTimes } from "@/lib/coach/actions/set-meal-times";
import { setReminder } from "@/lib/coach/actions/set-reminder";
import { setShoppingFocus } from "@/lib/coach/actions/set-shopping-focus";
import { setSlotMeal } from "@/lib/coach/actions/set-slot-meal";
import { setTargets } from "@/lib/coach/actions/set-targets";
import { restoreSlot, skipSlot } from "@/lib/coach/actions/skip-slot";
import { shiftSchedule } from "@/lib/coach/actions/shift-schedule";
import { TAKE_OUT_CLAIM } from "@/lib/coach/actions/take-out-claim";
import { addSlotItem, removeSlotItem, setSlotItem } from "@/lib/coach/actions/slot-items";
import { updateProfile } from "@/lib/coach/actions/update-profile";
import type { ActionSpec, SpecTypes, TypesOf } from "@/lib/coach/actions/spec";

export const ACTION_SPECS = [
  logMeal, addSlotItem, removeSlotItem, setSlotItem, moveSlot,
  addToAvoid, removeFromAvoid, setSlotMeal, deleteEntry, moveEntry,
  saveRecipe, shiftSchedule, logWater, logWeight, updateProfile,
  setTargets, addToEats, removeFromEats, addToShoppingList,
  skipSlot, restoreSlot, setShoppingFocus, logGut, moveWorkout, changeExercisesOf, logWorkoutOf, correctAmount,
  markEaten, markNotEaten, setMealTimes, planMeals, setReminder, deleteReminder, setMealCount,
  noteMeal,
  changeShoppingList,
  buildShoppingList, changeKitchen,
  setDayType, removeLoggedFood, routineChange, changeRuns,
] as const;

export type RegisteredTypes = TypesOf<(typeof ACTION_SPECS)[number]>;
export type ActionKind = RegisteredTypes["kind"];
type LooseOf<D> = D extends { loose: infer L } ? L : D extends { input: infer I } ? I : never;
export type CoachAction = RegisteredTypes["action"];
export type ActionUndoToken = RegisteredTypes["token"];
export type CoachActionInput = LooseOf<RegisteredTypes>;
export type ActionIntentArgs = {
  [D in RegisteredTypes as D extends { intentArgs: object } ? D["kind"] : never]: D extends { intentArgs: infer A } ? A : never;
};

export const ACTION_KINDS = ACTION_SPECS.map((s) => s.kind) as unknown as readonly [ActionKind, ...ActionKind[]];
const BY_KIND = new Map<string, ActionSpec<SpecTypes>>(ACTION_SPECS.map((s) => [s.kind, s]));
export const actionSpecFor = (kind: string): ActionSpec<SpecTypes> | undefined => BY_KIND.get(kind);

const SCHEMAS = buildActionSchemas(ACTION_SPECS);
export const coachActionSchema = SCHEMAS.strict as unknown as z.ZodType<RegisteredTypes["input"]>;
export const flatCoachActionSchema = SCHEMAS.flat;
export const providerActionSchema = SCHEMAS.provider;
export const coachActionWireSchemaFor = (today?: string) => SCHEMAS.wireFor(today) as unknown as z.ZodType<CoachActionInput>;
export const coachActionWireSchema = coachActionWireSchemaFor();
export const groundedCoachActionSchema = SCHEMAS.replay as unknown as z.ZodType<CoachAction>;

const DIRECT_ACTION_CLAIM = /(?:^\s*|\bI(?:['’]ve| have)?\s+)(?:logged|added|removed|moved|updated|deleted|saved|rescheduled|renamed|(?:un)?ticked\b(?!(?: off)?:))\b|\bI(?:['’]ve| have)?\s+(?:crossed|checked) off\b/i;
/** These also tell of food in a recipe: "I swapped the soy sauce for coconut aminos". */
const MOVED_WORKOUT_CLAIM = /(?:^\s*|\bI(?:['’]ve| have)?\s+)(?:swapped|switched|shifted|pushed)\b(?:\s+(?:it|them|both|the two)\s*(?:[.!]|$)|[^.!?]*\b(?:(?<!(?:pre|post)[- ])workouts?|sessions?|(?:upper|lower|full)[- ]body|(?:push|pull|leg) day|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b)/i;
const QUALIFIED_ACTION_CLAIM = /(?:^\s*|\bI(?:['’]ve| have)?\s+)(?:changed|corrected|marked|set)\b(?=[^.!?]*(?:\d+(?:\.\d+)?\s*(?:g|grams?)\b|\b(?:meal|slot|item|breakfast|lunch|dinner)\b))/i;
/** "Should I set 3 or 5 meals a day?" and "Set a goal of 3 meals a day" are no claims. */
const MEAL_COUNT_CLAIM = /(?:^\s*|(?<!\b(?:should|shall|can|could|may|would|if|when|once|before|after)\s)\bI(?:['’]ve| have)?\s+)(?:changed|set|switched)\s+(?:(?:it|you|(?:your|the) (?:daily |meal |eating )?(?:plan|days?))\s+(?:from\s+\w+\s+(?:meals\s+)?(?:a day\s+)?)?(?:up\s+)?(?:to|for|with|at)\s+(?:\d|two|three|four|five|six)\s+meals\b|(?:\d|two|three|four|five|six)\s+meals\s+(?:a|per|each|every)\s+day\b)(?![^.!?]*\?)/i;
const MADE_LIST_CLAIM = /(?:^\s*|\bI(?:['’]ve| have)?\s+)(?:(?:built|made|created|prepared|filled|put together)\s+(?:(?:you|up)\s+)?(?:(?:a|the|your|this|out)\s+)*(?:[\w'’-]+\s+){0,2}?(?:shopping|grocery)\s+list\b|put\s+(?:your|the)\s+(?:shopping\s+|grocery\s+)?list\s+together)(?![^.!?]*(?:[?:]|\bwith\b))|^\s*(?:I['’]m\s+)?(?:making|building|putting together)\s+your\s+(?:shopping\s+|grocery\s+)?list\b(?![^.!?]*[?:])|\byour\s+(?:shopping|grocery)\s+list\b[^.!?:]{0,40}?\bis\s+(?:now\s+)?(?:ready|made|built)\b(?![^.!?]*[?:])/i;
/** A list in the words themselves ("I made you a shopping list: eggs, rice") is no claim. */
const ROWS = /^\s*(?:[-*\u2022]|\d+[.)])\s/m;
const claimsMadeList = (text: string): boolean => MADE_LIST_CLAIM.test(text) && !ROWS.test(text);
/** "I put the rice in your kitchen." Not "Put it in your kitchen", which tells them to. */
const KITCHEN_CLAIM = /(?:^\s*(?:(?:done|ok|okay|got it|sure)\W+)?took|(?<!\b(?:should|shall|can|could|may|would|did|if|when|once|before|after|what)\s)\bI(?:['’]ve| have)?\s+(?:put|took|taken))\s+(?!together\b|an?\s+look\b)(?:(?!\b(?:account|because|first|since|that|use|what|which)\b)[^.!?])*?\b(?:in(?:to)?|out of|from)\s+(?:your|the)\s+(?:kitchen|pantry)\b(?=\s*(?:[.!,;]|$|(?:and|for you|now|too)\b))/i;
export const claimsAction = (text: string): boolean => NOTE_CLAIM.test(text) || DAY_TYPE_CLAIM.test(text) || KITCHEN_CLAIM.test(text) || claimsMadeList(text) || claimsRuns(text) || DIRECT_ACTION_CLAIM.test(text) || MOVED_WORKOUT_CLAIM.test(text) || QUALIFIED_ACTION_CLAIM.test(text) || MEAL_COUNT_CLAIM.test(text) || TAKE_OUT_CLAIM.test(text);

export { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
export { LOG_SLOT_IDS } from "@/lib/coach/actions/fields";
export type { GroundedActionItem, GroundedNamedFood, GroundedRoleAdvice, LogSlot } from "@/lib/coach/actions/fields";
export type { GroundActionPorts } from "@/lib/coach/actions/spec";
export { groundActions, groundAndExpandActions, type GroundActionsResult } from "@/lib/coach/ground";
