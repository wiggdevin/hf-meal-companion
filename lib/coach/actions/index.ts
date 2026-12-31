// Action registry; ACTION_SPECS order is pinned by action-golden (provider enum & positional docs).
import type { z } from "zod";
import { buildActionSchemas } from "@/lib/coach/actions/schemas";
import { addToShoppingList } from "@/lib/coach/actions/add-to-shopping-list";
import { changeExercisesOf } from "@/lib/coach/actions/change-exercises";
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
import { planMeals } from "@/lib/coach/actions/plan-meals";
import { saveRecipe } from "@/lib/coach/actions/save-recipe";
import { deleteReminder } from "@/lib/coach/actions/delete-reminder";
import { setDayType } from "@/lib/coach/actions/set-day-type";
import { setMealTimes } from "@/lib/coach/actions/set-meal-times";
import { setReminder } from "@/lib/coach/actions/set-reminder";
import { setShoppingFocus } from "@/lib/coach/actions/set-shopping-focus";
import { setSlotMeal } from "@/lib/coach/actions/set-slot-meal";
import { setTargets } from "@/lib/coach/actions/set-targets";
import { restoreSlot, skipSlot } from "@/lib/coach/actions/skip-slot";
import { shiftSchedule } from "@/lib/coach/actions/shift-schedule";
import { addSlotItem, removeSlotItem, setSlotItem } from "@/lib/coach/actions/slot-items";
import { updateProfile } from "@/lib/coach/actions/update-profile";
import type { ActionSpec, SpecTypes, TypesOf } from "@/lib/coach/actions/spec";

export const ACTION_SPECS = [
  logMeal, addSlotItem, removeSlotItem, setSlotItem, moveSlot,
  addToAvoid, removeFromAvoid, setSlotMeal, deleteEntry, moveEntry,
  saveRecipe, shiftSchedule, logWater, logWeight, updateProfile,
  setTargets, addToEats, removeFromEats, addToShoppingList,
  skipSlot, restoreSlot, setShoppingFocus, logGut, moveWorkout, changeExercisesOf, logWorkoutOf, correctAmount,
  markEaten, markNotEaten, setMealTimes, planMeals, setReminder, deleteReminder,
  setDayType,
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

const DIRECT_ACTION_CLAIM = /(?:^\s*|\bI(?:['’]ve| have)?\s+)(?:logged|added|removed|moved|updated|deleted|saved|rescheduled)\b/i;
/** These also tell of food in a recipe: "I swapped the soy sauce for coconut aminos". */
const MOVED_WORKOUT_CLAIM = /(?:^\s*|\bI(?:['’]ve| have)?\s+)(?:swapped|switched|shifted|pushed)\b(?:\s+(?:it|them|both|the two)\s*(?:[.!]|$)|[^.!?]*\b(?:(?<!(?:pre|post)[- ])workouts?|sessions?|(?:upper|lower|full)[- ]body|(?:push|pull|leg) day|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b)/i;
const QUALIFIED_ACTION_CLAIM = /(?:^\s*|\bI(?:['’]ve| have)?\s+)(?:changed|corrected|marked|set)\b(?=[^.!?]*(?:\d+(?:\.\d+)?\s*(?:g|grams?)\b|\b(?:meal|slot|item|breakfast|lunch|dinner)\b))/i;
/** Days that an answer can say it has set: "today", "Friday and Saturday", "Thu, Mar 11". "I made it lighter because today is a rest day" sets none. */
const A_DAY = "(?:today|tomorrow|yesterday|it|them|both(?: days)?|(?:that|this|the) (?:day|date|week|weekend)|that|(?:(?:this|next|last) )?(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?(?:,? [a-z]{3,9}\\.? \\d{1,2})?)";
const SOME_DAYS = `${A_DAY}(?:(?:, and |, | and | to )${A_DAY})*`;
const DAY_TYPE_CLAIM = new RegExp(`(?:^\\s*|(?:^|[.!?:,]\\s+)(?=set|made|marked|changed|turned|switched|put)|(?<!\\bif )\\bI(?:['\u2019]ve| have)?\\s+)(?:(?:set|made|marked|changed|turned|switched) ${SOME_DAYS} (?:(?:as|to|into) )?(?:an? |your )?(?:rest|training) days?\\b|(?:put|set) ${SOME_DAYS} back (?:on|to) (?:your|the) (?:usual |weekly )?schedule\\b)(?![^.!?]*\\?)`, "i");
export const claimsAction = (text: string): boolean => DAY_TYPE_CLAIM.test(text) || DIRECT_ACTION_CLAIM.test(text) || MOVED_WORKOUT_CLAIM.test(text) || QUALIFIED_ACTION_CLAIM.test(text);

export { deriveMealTitle, sanitizeMealTitle } from "@/lib/coach/meal-title";
export { LOG_SLOT_IDS } from "@/lib/coach/actions/fields";
export type { GroundedActionItem, GroundedNamedFood, GroundedRoleAdvice, LogSlot } from "@/lib/coach/actions/fields";
export type { GroundActionPorts } from "@/lib/coach/actions/spec";
export { groundActions, groundAndExpandActions, type GroundActionsResult } from "@/lib/coach/ground";
