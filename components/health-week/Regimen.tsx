"use client";

import { useState } from "react";
import type { Snapshot } from "@/lib/health-week/schema";

type Item = Snapshot["items"][number];
// Same SKU and count only. Quotes are retail examples, never a dose or inventory claim.
const products = [
  { match:/\bcholine\b/i, label:"Solgar Choline", details:"350 mg choline as bitartrate. No added inositol. Compare against the ingredient your pharmacist recommends.",count:100,
    product:"https://www.vitacost.com/products/solgar-choline-350-mg-100-vegetable-capsules-14787",
    quotes:[{store:"Vitacost",price:12.74,url:"https://www.vitacost.com/products/solgar-choline-350-mg-100-vegetable-capsules-14787"}] },
  { match:/\bcholine\b/i, label:"NOW Choline & Inositol", details:"250 mg choline as bitartrate plus 250 mg inositol. This includes another ingredient.", count:100,
    product:"https://www.nowfoods.com/products/supplements/choline-inositol-veg-capsules",
    quotes:[{store:"Vitacost",price:9.79,url:"https://www.vitacost.com/products/now-foods-choline-inositol-100-veg-capsules-513"}] },
  { match:/(d-?3.*k-?2|k-?2.*d-?3)/i,label:"NOW Vitamin D3 & K2", details:"D3 25 mcg (1,000 IU) plus K2 45 mcg (MK-4). Check dietary restrictions including gelatin.",count:120,
    product:"https://www.nowfoods.com/products/supplements/vitamin-d3-k2-capsules",
    quotes:[{store:"iHerb",price:8.92,url:"https://www.iherb.com/pr/now-foods-vitamin-d3-k2-120-capsules/10056"},
      {store:"Vitacost",price:8.92,url:"https://www.vitacost.com/products/now-foods-vitamin-d3-k2-120-capsules-10056"}] },
];
function Compare({product:p}:{product:typeof products[number]}) {
  const [price,setPrice]=useState("");
  const local=Number(price);
  return <article className="rw-note">
    <a href={p.product} rel="noreferrer" target="_blank">{p.label}</a>
    <p>{p.details}</p>
    <p>US price check · Jan 1, 2027 · {p.count} capsules</p>
    {p.quotes.map(q=><p key={q.store}><a rel="noreferrer" target="_blank" href={q.url}>{q.store} · ${q.price.toFixed(2)}</a> · {(100*q.price/p.count).toFixed(1)}¢ each</p>)}
    <label>Local price for the same bottle ($)<input type="number" min="0" step="0.01" inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)}/></label>
    {local>0 && Number.isFinite(local) && <p>{(100*local/p.count).toFixed(1)}¢ each · {local<p.quotes[0].price?"Lower locally":local===p.quotes[0].price?"Same price":"Lower online"} before tax and shipping.</p>}
  </article>;
}
export default function Regimen({s,today,save}:{s:Snapshot;today:string;save:(s:Snapshot)=>Promise<boolean>}) {
  const update=(i:number,change:Partial<Item>)=>save({...s,items:s.items.map((x,j)=>i===j?{...x,...change}:x)});
  const candidates=products.filter(p=>s.items.some(x=>x.kind==="supplement"&&x.status!=="stopped"&&p.match.test(x.name)));
  return <section id="supplements" className="rw-panel">
    <h2>Medicines & supplements</h2><p>Self-reported. Keep following your prescription. Check new supplements with your pharmacist first.</p>
    {s.items.map((x,i)=><article className="rw-note" key={i}>
      <b>{x.name}</b><p>{x.kind} · {x.date} · {x.note}</p>
      <label>Status<select value={x.status} onChange={e=>update(i,{status:e.target.value as Item["status"],date:today,pickup:false})}>
        <option value="planned">Planned</option><option value="active">Active</option><option value="stopped">Stopped</option></select></label>
      {x.kind==="supplement" && x.status!=="stopped" && <label className="rw-check"><input type="checkbox" checked={x.pickup} onChange={e=>update(i,{pickup:e.target.checked})}/>Remind me at the store</label>}
      <button type="button" className="rw-text" onClick={()=>{if(confirm("Remove this entry from your list? This does not change treatment."))save({...s,items:s.items.filter((_,j)=>i!==j)});}}>Remove entry</button>
    </article>)}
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
    {candidates.length>0&&<details><summary>Compare options before buying</summary>
      <p>Examples only. Check the exact label, dose, lot certification, allergens and delivered cost. No independent quality or lowest-price guarantee. Skip a purchase if food already meets your needs. K2 can interact with warfarin.</p>
      {candidates.map(p=><Compare product={p} key={p.label}/>)}
      <a href="https://ods.od.nih.gov/factsheets/VitaminK-Consumer/" rel="noreferrer" target="_blank">NIH vitamin K guide</a> · <a href="https://ods.od.nih.gov/factsheets/Choline-Consumer/" rel="noreferrer" target="_blank">Food sources of choline</a>
    </details>}
  </section>;
}
