import {periodStep,isSupplementStep} from "@/lib/coach/actions/routine-change";
import {promisesCard} from "@/lib/coach/actions/confirm";
import {parseRoutineExclusions, type RoutineExclusions} from "@/lib/coach/routine-exclusions";
import {symptomStop} from "@/lib/health-week/dialogue";
import type { RoutineSharing } from "@/lib/coach/types";
import {claimsAction, type CoachAction, type CoachActionInput} from "@/lib/coach/actions";
import {basedOnFinding} from "@/lib/health-week/finding-request";

export { parseRoutineExclusions, type RoutineExclusions };

const WORKOUT_ONLY_KINDS = new Set<CoachActionInput["kind"]>(["move_workout", "change_exercises"]);
const MEAL_PLAN_KINDS = new Set<CoachActionInput["kind"]>([
  "set_day_type", "set_targets", "plan_meals", "set_slot_meal", "add_slot_item", "remove_slot_item",
  "set_slot_item", "skip_slot", "restore_slot", "set_meal_times", "set_meal_count",
  "shift_schedule", "move_slot",
]);
const PLAN_OR_ROUTINE_KINDS = new Set<CoachActionInput["kind"]>([
  "routine_change", "set_targets", "update_profile", ...WORKOUT_ONLY_KINDS, ...MEAL_PLAN_KINDS,
]);

export const NOTICE_LEFT_WORKOUT = "I left your workout unchanged as you asked.";
export const NOTICE_LEFT_MEALS = "I left your meals unchanged as you asked.";
export const NOTICE_LEFT_SUPPLEMENTS = "I left your supplements and pickups unchanged as you asked.";
export const NOTICE_ADVICE_ONLY = "No changes were proposed because you asked for advice only.";
export const NOTICE_HAS_GYM = "I left your loaded lifts in place because you have gym access. Tell me if you want lighter sessions, shorter workouts, or specific exercise swaps while traveling.";

function pushUnique(notices: string[], msg: string) {
  if (!notices.includes(msg)) notices.push(msg);
}

/** A rest/move card owns both the dated exercise and its food-day inverse.
 * Concurrent one-tap actions cannot preempt a pending confirmation. */
export function coordinateRoutine(actions:CoachActionInput[],question:string,notices:string[]=[]){
  if(basedOnFinding(question)){
    const unsafe=new Set(["routine_change","set_targets","update_profile","set_day_type","move_workout","change_exercises",
      "add_to_eats","remove_from_avoid","plan_meals","set_slot_meal","add_slot_item","set_slot_item","remove_slot_item","skip_slot"]);
    const kept=actions.filter(a=>!unsafe.has(a.kind));
    if(kept.length<actions.length)pushUnique(notices,"I held back plan changes. A reported finding alone cannot establish a safe change.");
    return kept;
  }

  const ex = parseRoutineExclusions(question);
  let next = [...actions];

  if (ex.explicitNoChanges) {
    if (next.length > 0) pushUnique(notices, NOTICE_ADVICE_ONLY);
    return [];
  }

  if (ex.adviceOnly) {
    const kept = next.filter((a) => !PLAN_OR_ROUTINE_KINDS.has(a.kind));
    if (kept.length < next.length) pushUnique(notices, NOTICE_ADVICE_ONLY);
    next = kept;
  }

  if (ex.hasGym) {
    const kept = next.filter((a) => !(a.kind === "routine_change" && a.step === "away"));
    if (kept.length < next.length) pushUnique(notices, NOTICE_HAS_GYM);
    next = kept;
  }

  if (ex.noWorkout) {
    const out: CoachActionInput[] = [];
    const hasRestMealDay = (date: string) => [...next, ...out].some((x) =>
      x.kind === "set_day_type" && x.dayAs === "rest" && x.date && date >= x.date && date <= (x.through ?? x.date));
    let touched = false;
    for (const a of next) {
      if (WORKOUT_ONLY_KINDS.has(a.kind)) { touched = true; continue; }
      if (a.kind === "routine_change" && !isSupplementStep(a.step)) {
        touched = true;
        if (a.step === "rest" && ex.wantsRestMeals && !ex.wantsTrainingMeals && !ex.noMeals && !hasRestMealDay(a.date)) {
          out.push({ kind: "set_day_type", date: a.date, dayAs: "rest" });
        }
        continue;
      }
      if (a.kind === "set_day_type" && a.dayAs !== "rest" && ex.wantsRestMeals && !ex.wantsTrainingMeals && !ex.noMeals) {
        touched = true;
        if (a.date && !hasRestMealDay(a.date)) out.push({ kind: "set_day_type", date: a.date, ...(a.through ? { through: a.through } : {}), dayAs: "rest" });
        continue;
      }
      out.push(a);
    }
    if (touched) pushUnique(notices, NOTICE_LEFT_WORKOUT);
    next = out;
  }

  if (ex.noMeals) {
    let touched = false;
    const out: CoachActionInput[] = [];
    for (const a of next) {
      if (MEAL_PLAN_KINDS.has(a.kind)) { touched = true; continue; }
      if (a.kind === "routine_change" && (a.step === "rest" || a.step === "move")) {
        touched = true;
        out.push({ ...a, keepMeals: true });
        continue;
      }
      if (a.kind === "routine_change" && a.step === "break") {
        touched = true;
        pushUnique(notices, "I held back the multi-day break because it also switches meals to rest-day guidance. Ask for today's workout rest alone or lighter training instead.");
        continue;
      }
      out.push(a);
    }
    if (touched) pushUnique(notices, NOTICE_LEFT_MEALS);
    next = out;
  }

  if (ex.noSupplements) {
    const kept = next.filter((a) => !(a.kind === "routine_change" && isSupplementStep(a.step)));
    if (kept.length < next.length) pushUnique(notices, NOTICE_LEFT_SUPPLEMENTS);
    next = kept;
  }

  if(next.some(a=>a.kind==="routine_change" && periodStep(a.step))){
    const blocked=symptomStop(question);
    let offered=false;
    return next.filter(a=>{
      if(a.kind!=="routine_change")return !["move_workout","change_exercises","set_day_type"].includes(a.kind);
      if(isSupplementStep(a.step))return true;
      if(offered || !periodStep(a.step))return false;
      if(blocked && a.step!=="break"){pushUnique(notices,blocked);return false;}
      offered=true;
      return true;
    });
  }
  const held=new Set<string>();
  for(const a of next)if(a.kind==="routine_change"&&!a.keepMeals&&(a.step==="rest"||a.step==="move")){
    held.add(a.date);
    if(a.step==="move"&&a.through)held.add(a.through);
  }
  if(!held.size)return next;
  return next.filter(a=>{
    if(a.kind==="set_day_type"&&a.date){
      const start=a.date,end=a.through??start;
      return ![...held].some(date=>date>=start&&date<=end);
    }
    if(a.kind==="move_workout")return !a.moves.some(m=>held.has(m.from)||held.has(m.to));
    return true;
  });
}

const NEGATED_SENTENCE = /\b(?:left|leaving|kept|keeping|stays?|staying|unchanged|alone|without|not\s+(?:changing|touching|resting|moving|skipping|switching|updating|proposing)|no\s+(?:workout|training|meal|food|supplement|pickup)\s+change|did\s+not|didn't|won't|will\s+not)\b/i;
const WORKOUT_PROPOSAL_SENTENCE = /\b(?:rest(?:ing)?\s+(?:your\s+|today(?:'s)?\s+)?workout|skip(?:ping)?\s+(?:your\s+|today(?:'s)?\s+)?workout|move(?:d|ing)?\s+(?:your\s+|today(?:'s)?\s+)?workout|shorten(?:ing|ed)?\s+(?:your\s+|today(?:'s)?\s+)?workout|workout\s+(?:rest|change|adjustment)|combined\s+workout)\b/i;
const MEAL_PROPOSAL_SENTENCE = /\b(?:rest[- ]day\s+meals?|training[- ]day\s+meals?|match\s+both\s+meal\s+days|switch(?:ing|ed)?\s+(?:your\s+)?meals?|change(?:d|ing)?\s+(?:your\s+)?meal\s+day)\b/i;
const REST_MEALS_SENTENCE = /\b(?:rest[- ]day\s+meals?|rest\s+meals?|switch(?:ed|ing)?\s+(?:you\s+)?to\s+rest[- ]day)\b/i;
const TRAINING_MEALS_SENTENCE = /\b(?:training[- ]day\s+meals?|training\s+meals?|switch(?:ed|ing)?\s+(?:you\s+)?to\s+training[- ]day)\b/i;
const ADD_PICKUP_SENTENCE = /\b(?:add(?:ed|ing)?\s+\S+\s+to\s+(?:your\s+)?(?:private\s+)?pickups?)\b/i;
const REMOVE_PICKUP_SENTENCE = /\b(?:remov(?:ed|ing)\s+\S+\s+from\s+(?:your\s+)?(?:private\s+)?pickups?)\b/i;
const SUPPLEMENT_PROPOSAL_SENTENCE = /\b(?:private\s+pickups?|remove\s+\S+\s+from\s+(?:your\s+)?pickup|add\s+\S+\s+to\s+(?:your\s+)?pickup|mark(?:ed|ing)?\s+\S+\s+as\s+(?:taken|active|stopped))\b/i;
const BODYWEIGHT_TRAVEL_SENTENCE = /\b(?:bodyweight(?:\s+only|\s+squats?)|replace\s+loaded\s+lifts|away\s+plan)\b/i;
const PROPOSED_CHANGE_SENTENCE = /\b(?:I(?:'ve|\s+have)?\s+proposed|proposed\s+(?:a\s+)?(?:change|rest|card)|confirm\s+the\s+(?:change|card)|review\s+(?:this|these|both)\s+(?:proposed\s+)?change)\b/i;

const hasSentence = (reply: string, re: RegExp) =>
  reply.split(/(?<=[.!?])\s+|\n+/).some((s) => re.test(s) && !NEGATED_SENTENCE.test(s));

/** Checks whether the model's prose contradicts exclusions or promises an edit that differs from the grounded cards. */
export function routineProseNotices(reply: string, question: string, actions: readonly CoachAction[], lastCoachMessage: string | null): string[] {
  const ex = parseRoutineExclusions(question);
  const notices: string[] = [];
  const hasWorkout = actions.some((a) => WORKOUT_ONLY_KINDS.has(a.kind) || (a.kind === "routine_change" && !isSupplementStep(a.step)));
  const hasMeal = actions.some((a) => MEAL_PLAN_KINDS.has(a.kind) || (a.kind === "routine_change" && !a.keepMeals && (a.step === "rest" || a.step === "move" || a.step === "break")));
  const hasSupplement = actions.some((a) => a.kind === "routine_change" && isSupplementStep(a.step));
  const hasAway = actions.some((a) => a.kind === "routine_change" && a.step === "away");
  const hasRoutineCard = actions.some((a) => a.kind === "routine_change" || a.reviewWithRoutine);

  if (ex.noWorkout && !hasWorkout && hasSentence(reply, WORKOUT_PROPOSAL_SENTENCE)) pushUnique(notices, NOTICE_LEFT_WORKOUT);
  if (ex.noMeals && !hasMeal && hasSentence(reply, MEAL_PROPOSAL_SENTENCE)) pushUnique(notices, NOTICE_LEFT_MEALS);
  if (ex.noSupplements && !hasSupplement && hasSentence(reply, SUPPLEMENT_PROPOSAL_SENTENCE)) pushUnique(notices, NOTICE_LEFT_SUPPLEMENTS);
  if (ex.hasGym && !hasAway && hasSentence(reply, BODYWEIGHT_TRAVEL_SENTENCE)) pushUnique(notices, NOTICE_HAS_GYM);
  if ((ex.adviceOnly || ex.explicitNoChanges) && !actions.length && (promisesCard(reply, lastCoachMessage) || claimsAction(reply) || PROPOSED_CHANGE_SENTENCE.test(reply))) {
    pushUnique(notices, NOTICE_ADVICE_ONLY);
  }

  if (hasRoutineCard) {
    const hasRestMeal = actions.some((a) => (a.kind === "set_day_type" && a.dayAs === "rest") || (a.kind === "routine_change" && !a.keepMeals && (a.step === "rest" || a.step === "move" || a.step === "break")));
    const hasTrainingMeal = actions.some((a) => (a.kind === "set_day_type" && a.dayAs === "training") || (a.kind === "routine_change" && !a.keepMeals && a.step === "move"));
    const hasAddPickup = actions.some((a) => a.kind === "routine_change" && a.step === "pickup");
    const hasRemovePickup = actions.some((a) => a.kind === "routine_change" && a.step === "remove_pickup");
    const wrongDirection =
      (!hasTrainingMeal && hasSentence(reply, TRAINING_MEALS_SENTENCE))
      || (!hasRestMeal && hasSentence(reply, REST_MEALS_SENTENCE))
      || (!hasAddPickup && hasSentence(reply, ADD_PICKUP_SENTENCE))
      || (!hasRemovePickup && hasSentence(reply, REMOVE_PICKUP_SENTENCE));
    if (wrongDirection || claimsAction(reply)) {
      pushUnique(notices, "Nothing is saved yet.");
    }
  }
  return notices;
}

// A model can return plan edits separately from a pickup or workout card.
// Hold plan edits throughout sharing, even without a sibling Routine card.
const planEdits = new Set<CoachAction["kind"]>([
  "set_day_type", "set_slot_meal", "move_workout", "change_exercises",
  "add_slot_item", "remove_slot_item", "set_slot_item", "skip_slot", "restore_slot",
]);
export function reviewRoutinePlan(actions: CoachAction[], sharing?: RoutineSharing): CoachAction[] {
  if (!sharing?.training && !sharing?.supplements) return actions;
  return actions.map(a => planEdits.has(a.kind) ? { ...a, reviewWithRoutine: true } : a);
}
