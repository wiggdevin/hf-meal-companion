import {periodStep,isSupplementStep} from "@/lib/coach/actions/routine-change";
import {symptomStop} from "@/lib/health-week/dialogue";
import type { RoutineSharing } from "@/lib/coach/types";
import type {CoachAction,CoachActionInput} from "@/lib/coach/actions";
import {basedOnFinding} from "@/lib/health-week/finding-request";

/** A rest/move card owns both the dated exercise and its food-day inverse.
 * Concurrent one-tap actions cannot preempt a pending confirmation. */
export function coordinateRoutine(actions:CoachActionInput[],question:string,notices:string[]=[]){
  if(basedOnFinding(question)){
    const unsafe=new Set(["routine_change","set_targets","update_profile","set_day_type","move_workout","change_exercises",
      "add_to_eats","remove_from_avoid","plan_meals","set_slot_meal","add_slot_item","set_slot_item","remove_slot_item","skip_slot"]);
    const kept=actions.filter(a=>!unsafe.has(a.kind));
    if(kept.length<actions.length)notices.push("I held back plan changes. A reported finding alone cannot establish a safe change.");
    return kept;
  }
  if(actions.some(a=>a.kind==="routine_change" && periodStep(a.step))){
    const blocked=symptomStop(question);
    let offered=false;
    return actions.filter(a=>{
      if(a.kind!=="routine_change")return !["move_workout","change_exercises","set_day_type"].includes(a.kind);
      if(isSupplementStep(a.step))return true;
      if(offered || !periodStep(a.step))return false;
      if(blocked && a.step!=="break"){if(!notices.includes(blocked))notices.push(blocked);return false;}
      offered=true;
      return true;
    });
  }
  const held=new Set<string>();
  for(const a of actions)if(a.kind==="routine_change"&&(a.step==="rest"||a.step==="move")){
    held.add(a.date);
    if(a.step==="move"&&a.through)held.add(a.through);
  }
  if(!held.size)return actions;
  return actions.filter(a=>{
    if(a.kind==="set_day_type"&&a.date){
      const start=a.date,end=a.through??start;
      return ![...held].some(date=>date>=start&&date<=end);
    }
    if(a.kind==="move_workout")return !a.moves.some(m=>held.has(m.from)||held.has(m.to));
    return true;
  });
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
