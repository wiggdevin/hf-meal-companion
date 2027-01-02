import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { refreshOura } from "./sync-client";

// A local wake date matters more than the server's UTC schedule. Only a connected
// owner's visit can request an extra pull. The stored marker has no readings.
const key="routine:oura-last-check";
let last:{epoch:number;date:string;at:number}|undefined;
export function refreshDue(h: AccountHandle,today: string,now=Date.now()) {
  if (!isCurrent(h)||document.visibilityState!=="visible"||!navigator.onLine) return false;
  const [date,time]=(readAccountItem(h,key)??"").split("|");
  const recent=Math.max(last?.epoch===h.epoch&&last.date===today?last.at:0,date===today?Number(time)||0:0);
  return !recent || now<recent || now-recent>=3600000;
}
export async function refreshOnVisit(h: AccountHandle,today: string,now=Date.now()) {
  if(!refreshDue(h,today,now)) return;
  last={epoch:h.epoch,date:today,at:now};
  writeAccountItem(h,key,today+"|"+now);
  try {
    const response=await refreshOura(h,false);
    return response.result?undefined:response.message;
  } catch {
    return "Oura couldn’t refresh. Check the latest reading before training.";
  }
}
