"use client";
import {useRef} from "react";
import {useRoutine} from "./useRoutine";
import Pantry from "./Pantry";
import {duePickups} from "@/lib/health-week/supplements";
export default function ShopRoutine({today}:{today:string}){
  const {s,error,busy,change}=useRoutine();
  const heading = useRef<HTMLElement>(null);
  const pickups=s?duePickups(s):[];
  return <details open className="mx-auto my-3 min-w-0 w-full max-w-2xl rounded-2xl border border-hairline bg-surface p-4 text-charcoal">
    <summary ref={heading} className="min-h-11 cursor-pointer py-3 text-body-md font-medium">
      Weekly costs &amp; reminders
      {!!pickups.length && <span className="mt-1 block text-caption font-normal text-graphite">
        {pickups.length} private {pickups.length === 1 ? "pickup" : "pickups"}
      </span>}
    </summary>
    {error&&<p role="status" className="text-caption text-muted">{error}</p>}
    {s&&pickups.map((item,i)=><div className="flex flex-wrap items-center justify-between gap-3 py-2 border-b border-hairline" key={i}>
      <span className="min-w-0 flex-1 break-words text-body">{item.name}</span>
      <button type="button" className="min-h-11 shrink-0 rounded-full bg-fog px-3 text-caption font-medium" aria-label={`Picked up ${item.name}`} disabled={busy}
        onClick={() => { heading.current?.focus(); void change(s.items.indexOf(item), "remove_pickup", today); }}>Picked up</button>
    </div>)}
    <div className="mt-2"><Pantry today={today} inShop pendingSupplements={pickups.map(x=>x.name)}/></div>
  </details>;
}
