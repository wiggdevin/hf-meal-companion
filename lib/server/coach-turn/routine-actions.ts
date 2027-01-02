import type {CoachActionInput} from "@/lib/coach/actions";
import {basedOnFinding} from "@/lib/health-week/finding-request";

/** A rest/move card owns both the dated exercise and its food-day inverse.
 * Concurrent one-tap actions cannot preempt a pending confirmation. */
export function coordinateRoutine(actions:CoachActionInput[],question:string){
  if(basedOnFinding(question))return [];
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
