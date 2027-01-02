"use client";
import {useRoutine} from "./useRoutine";
import Pantry from "./Pantry";
import {duePickups} from "@/lib/health-week/supplements";
export default function ShopRoutine({today}:{today:string}){
  const {s,error,busy,change}=useRoutine();
  const pickups=s?duePickups(s):[];
  return <details className="mx-auto my-3 w-full max-w-2xl rounded-2xl border border-hairline bg-surface p-4 text-charcoal">
    <summary className="min-h-11 cursor-pointer py-2 text-body-md font-medium">
      Weekly costs &amp; reminders{pickups.length>0?" · "+pickups.length+" private pickup"+(pickups.length===1?"":"s"):""}
    </summary>
    {error&&<p role="status" className="text-caption text-muted">{error}</p>}
    {!!pickups.length&&<h3 className="mt-2 text-body-md font-medium">Private supplement pickups</h3>}
    {s&&pickups.map((item,i)=><div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline" key={i}>
      <span className="min-w-0 break-words text-body">{item.name}</span>
      <button type="button" className="min-h-11 text-caption underline" disabled={busy}
        onClick={()=>void change(s.items.indexOf(item),"remove_pickup",today)}>Picked up</button>
    </div>)}
    <div className="mt-5"><Pantry today={today} inShop pendingSupplements={pickups.map(x=>x.name)}/></div>
  </details>;
}
