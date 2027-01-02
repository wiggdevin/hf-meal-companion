"use client";

import { useState } from "react";
import { inputCents } from "@/lib/shopping/week/personal-prices";
import type { Snapshot } from "@/lib/health-week/schema";

type Item = Snapshot["items"][number];
import Offers from "./Offers";
import {stepItem} from "@/lib/health-week/supplements";
function UnitComparison({count, price}: {count?: number; price?: number}) {
  const [shop, setShop] = useState(""), [online, setOnline] = useState(price?.toFixed(2) ?? "");
  const [shopSize, setShopSize] = useState(String(count ?? "")), [onlineSize, setOnlineSize] = useState(String(count ?? ""));
  const local = inputCents(shop), web = inputCents(online);
  const validSize = (n: string) => /^[1-9]\d{0,4}$/.test(n);
  const valid = local !== null && web !== null && validSize(shopSize) && validSize(onlineSize);
  const a = Number(shopSize), b = Number(onlineSize);
  return <details>
    <summary>Compare store and online prices</summary>
    <p>Compare one product in the same form and strength. Include tax, shipping and discounts in both totals. The numbers stay here until you leave this page.</p>
    <label>Store total (USD)<input inputMode="decimal" maxLength={8} value={shop} onChange={e=>setShop(e.target.value)}/></label>
    <label>Store unit count<input inputMode="numeric" maxLength={5} value={shopSize} onChange={e=>setShopSize(e.target.value)}/></label>
    <label>Online total (USD)<input inputMode="decimal" maxLength={8} value={online} onChange={e=>setOnline(e.target.value)}/></label>
    <label>Online unit count<input inputMode="numeric" maxLength={5} value={onlineSize} onChange={e=>setOnlineSize(e.target.value)}/></label>
    <p role="status">{valid ?
      `Store ${(local/a).toFixed(2)}¢ vs. online ${(web/b).toFixed(2)}¢ per unit. ${local*b === web*a ? "Same cost per unit." : local*b < web*a ? "Lower at the store." : "Lower online."}`
      : "Enter both totals and the number of capsules, tablets or servings per offer."}</p>
  </details>;
}
export default function Regimen({s,today,save}:{s:Snapshot;today:string;save:(s:Snapshot)=>Promise<boolean>}) {
  const update=(i:number,change:Partial<Item>)=>save({...s,items:s.items.map((x,j)=>i===j?{...x,...change}:x)});
  return <section id="supplements" className="rw-panel">
    <h2>Medicines & supplements</h2><p>Self-reported. Keep following your prescription. Check new supplements with your pharmacist first.</p>
    {s.items.map((x,i)=><article className="rw-note" key={i}>
      <b>{x.name}</b><p>{x.kind} · {x.date} · {x.note}</p>
      {x.kind==="supplement"&&x.status==="active"&&<label className="rw-check"><input type="checkbox" checked={!!x.taken?.includes(today)}
        onChange={e=>void update(i,stepItem(x,e.target.checked?"taken":"untaken",today))}/>Taken on {today}</label>}
      {x.kind==="supplement"&&!!x.taken?.length&&<details><summary>Recorded days ({x.taken.length})</summary><p>{x.taken.join(", ")}</p></details>}
      <label>{x.kind==="medicine"?"Prescription record only":"Status"}<select value={x.status} onChange={e=>{
        const status=e.target.value as Item["status"];
        if((x.kind==="medicine"||status==="active")&&!confirm("Only record a decision already made with your clinician or pharmacist. Update this record?"))return;
        void update(i,{status,date:today,pickup:x.pickup&&status!=="stopped"});
      }}>
        <option value="planned">Planned</option><option value="active">Active</option><option value="stopped">Stopped</option></select></label>
      {x.kind==="supplement" && x.status!=="stopped" && <label className="rw-check"><input type="checkbox" checked={x.pickup} onChange={e=>update(i,{pickup:e.target.checked})}/>Add to my private pickup list</label>}
      {x.kind==="supplement"&&x.status!=="stopped"&&<Offers item={x} today={today} save={offers=>update(i,{offers})}/>}
      <button type="button" className="rw-text" onClick={()=>{if(confirm("Remove this entry from your list? This does not change treatment."))save({...s,items:s.items.filter((_,j)=>i!==j)});}}>Remove entry</button>
    </article>)}
    {s.items.some(x=>x.kind==="supplement"&&x.pickup&&x.status!=="stopped")&&<a className="rw-text" href="#groceries">Set a shopping reminder</a>}
    <details><summary>Add to my list</summary><form onSubmit={async e=>{
      e.preventDefault();const form=e.currentTarget,f=new FormData(form);
      if(await save({...s,items:[...s.items,{name:String(f.get("label")),note:String(f.get("note")),date:today,kind:f.get("kind")==="medicine"?"medicine":"supplement",status:f.get("status")==="active"?"active":"planned",pickup:false}]}))form.reset();
    }}>
      <label>Name<input name="label" maxLength={90} required/></label><label>Notes or label strength<input name="note" maxLength={180} required/></label>
      <label>Type<select name="kind"><option value="supplement">Supplement</option><option value="medicine">Medicine</option></select></label>
      <label>Current use<select name="status"><option value="planned">Planned</option><option value="active">Active</option></select></label>
      <button className="rw-button">Save entry</button>
    </form></details>
    {s.items.some(x=>x.kind==="medicine"&&x.status==="active")&&<p>Stop exercise if you feel dizzy. Contact your clinician about new symptoms. Fainting, chest pressure or severe breathing difficulty needs emergency help.</p>}
    {s.items.some(x=>x.kind==="supplement"&&x.status!=="stopped")&&<UnitComparison/>}
  </section>;
}
