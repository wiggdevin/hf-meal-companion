"use client";
import Link from "next/link";
import {useToday} from "@/components/training/useToday";
import {useRoutine} from "./useRoutine";

export default function DailySupplements({date}:{date:string}) {
  const {s,error,busy,change}=useRoutine(), today=useToday();
  if(!s?.items.some(x=>x.kind==="supplement"&&x.status!=="stopped"))return null;
  const planned=s.items.filter(x=>x.kind==="supplement"&&x.status==="planned");
  return <section className="surface mx-auto my-3 w-full max-w-2xl rounded-2xl border border-hairline p-4 text-charcoal" aria-label="Daily supplements">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="m-0 text-title">Supplements</h2><Link className="inline-flex min-h-11 items-center text-caption underline" href="/routine#supplements">Manage list</Link>
    </div>
    {planned.length>0&&<p className="break-words text-caption text-muted">Planned · {planned.map(x=>x.name).join(", ")}. Check with your pharmacist before starting.</p>}
    {s.items.some(x=>x.kind==="supplement"&&x.status==="active")&&<p className="text-caption text-muted">Personal log for {date===today?"today":new Date(date+"T12:00:00").toLocaleDateString(undefined,{month:"short",day:"numeric"})}. Check only what you already took.</p>}
    {s.items.map((item,i)=>item.kind==="supplement"&&item.status==="active"&&
      <label key={i} className="flex min-h-11 items-center gap-3 break-words text-body">
        <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={!!item.taken?.includes(date)} disabled={busy||date>today}
          onChange={e=>void change(i,e.target.checked?"taken":"untaken",date)}/>{item.name}{date>today?" · Available that day":""}
      </label>)}
    {error&&<p role="status">{error}</p>}
  </section>;
}
