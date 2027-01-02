"use client";
import {useRoutine} from "./useRoutine";
import Pantry from "./Pantry";
import {duePickups} from "@/lib/health-week/supplements";
export default function ShopRoutine({today}:{today:string}){
  const {s,error,busy,change}=useRoutine();
  const pickups=s?duePickups(s):[];
  return <details className="my-3 rounded-2xl border border-hairline bg-surface p-4 text-charcoal">
    <summary className="min-h-11 cursor-pointer py-2 text-body-md font-medium">
      Weekly costs &amp; reminders{pickups.length>0?" · "+pickups.length+" private pickups":""}
    </summary>
    {error&&<p role="status" className="text-caption text-muted">{error}</p>}
    {s&&pickups.map((item,i)=><div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline" key={i}>
      <span className="text-body">{item.name}</span>
      <button type="button" className="min-h-11 text-caption underline" disabled={busy}
        onClick={()=>void change(s.items.indexOf(item),"remove_pickup",today)}>Picked up</button>
    </div>)}
    <Pantry today={today} inShop pendingSupplements={pickups.map(x=>x.name)}/>
  </details>;
}
