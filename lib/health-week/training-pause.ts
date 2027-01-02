import { useSyncExternalStore } from "react";
import { type AccountHandle, isCurrent } from "@/lib/device/account";
import { readAccountItem, writeAccountItem, removeAccountItem } from "@/lib/device/account-storage";

// This local flag is only the date. No chat text or health details go into storage.
const key="routine:paused";
let fallback:{epoch:number;date:string}|null=null;
const event="jados:training-pause";
function subscribe(read:()=>void) {
  window.addEventListener(event,read);
  window.addEventListener("storage",read);
  return ()=>{window.removeEventListener(event,read);window.removeEventListener("storage",read);};
}
export function pauseTraining(h:AccountHandle, date:string|null) {
  if(!isCurrent(h))return;
  fallback=null;
  if(!date) removeAccountItem(h,key);
  else if(!writeAccountItem(h,key,date)) fallback={epoch:h.epoch,date};
  window.dispatchEvent(new Event(event));
}
export const pauseNotice="Training suggestions are paused on this device today. Check with a clinician about symptoms. Review the pause in Routine coach.";
export const trainingPaused=(h:AccountHandle,date:string)=>isCurrent(h)&&(fallback?.epoch===h.epoch?fallback.date:readAccountItem(h,key))===date;
export function useTrainingPause(h:AccountHandle,date:string) {
  return useSyncExternalStore(subscribe,()=>trainingPaused(h,date),()=>false);
}
