import type { Snapshot } from "./schema";

export type Item=Snapshot["items"][number];
export type SupplementStep="taken"|"untaken"|"active"|"stopped"|"planned"|"pickup"|"remove_pickup";
export const duePickups=(s:Snapshot)=>s.items.filter(x=>x.kind==="supplement"&&x.pickup&&x.status!=="stopped");
export function supplementIndex(s:Snapshot,name:string) {
  const matches=s.items.flatMap((x,i)=>x.name.toLowerCase().trim()===name.trim().toLowerCase()?[i]:[]);
  if(matches.length!==1||s.items[matches[0]].kind!=="supplement") throw Error("Choose one saved supplement by its exact name. Prescriptions cannot be changed here.");
  return matches[0];
}
export function stepItem(item:Item,step:SupplementStep,date:string):Item {
  if(item.kind!=="supplement")throw Error("Prescription medicines are separate.");
  if(step==="taken"||step==="untaken"){
    if(step==="taken"&&item.status!=="active")throw Error("Only active supplements can be checked off.");
    const dates=new Set(item.taken);
    if(step==="taken")dates.add(date);else dates.delete(date);
    const taken=[...dates].sort().reverse();
    if(taken.length>120&&!taken.slice(0,120).includes(date))throw Error("Only the most recent 120 recorded dates are kept.");
    return {...item,taken:taken.slice(0,120)};
  }
  if(step==="pickup"||step==="remove_pickup"){
    if(step==="pickup"&&item.status==="stopped")throw Error("Stopped supplements stay off your shopping list.");
    return {...item,pickup:step==="pickup"};
  }
  if(!["planned","active","stopped"].includes(step))throw Error("Unsupported supplement change.");
  return {...item,status:step,date,pickup:step!=="stopped"&&item.pickup};
}
export function replaceItem(s:Snapshot,index:number,item:Item):Snapshot{
  return {...s,items:s.items.map((x,i)=>i===index?item:x)};
}
