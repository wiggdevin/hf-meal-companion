"use client";
import Link from "next/link";
import {useToday} from "@/components/training/useToday";
import {useRoutine} from "./useRoutine";

export default function DailySupplements({date}:{date:string}) {
  const {s,error,busy,change}=useRoutine(), today=useToday();
  if(!s?.items.some(x=>x.kind==="supplement"&&x.status==="active"))return null;
  return <section className="surface mx-4 my-3 rounded-2xl border border-hairline p-4 text-charcoal" aria-label="Daily supplements">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="m-0 text-title">Supplements</h2><Link className="text-caption underline" href="/routine#supplements">Manage list</Link>
    </div>
    <p className="text-caption text-muted">Personal log for {date}. Check only what you already took.</p>
    {s.items.map((item,i)=>item.kind==="supplement"&&item.status==="active"&&
      <label key={i} className="flex min-h-11 items-center gap-3 break-words text-body">
        <input type="checkbox" className="size-5" checked={!!item.taken?.includes(date)} disabled={busy||date>today}
          onChange={e=>void change(i,e.target.checked?"taken":"untaken",date)}/>{item.name}
      </label>)}
    {error&&<p role="status">{error}</p>}
  </section>;
}
