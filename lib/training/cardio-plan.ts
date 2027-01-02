import type { Recovery, WorkoutMode } from "./set-plan";

/** A ceiling on planned minutes, with the more conservative choice winning. Never infer pace or heart-rate zones. */
export function cardioPlan(planned:number,recovery:Recovery,mode:WorkoutMode="usual") {
  if(mode==="rest" || planned<=0) return {minutes:0,intensity:"Rest today.",text:"Rest today."};
  const scale=Math.min(mode==="short" ? .5 : mode==="easy" ? .75 : 1, recovery==="ease" ? .5 : recovery==="hold" ? .75 : 1);
  const minutes=Math.max(1,Math.floor(planned*scale));
  const intensity=scale===1 && recovery==="normal" ? "Keep a conversational pace. You should be able to talk in full sentences."
    : "Very easy pace. Skip intervals and stop early if needed.";
  return {minutes,intensity,text:`${minutes} min · ${intensity}`};
}
