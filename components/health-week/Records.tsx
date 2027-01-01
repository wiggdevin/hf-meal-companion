"use client";
import {useState} from "react";
import type {Snapshot} from "@/lib/health-week/schema";
import {importText, withNights} from "@/lib/health-week/import";

type Save=(s:Snapshot|null)=>Promise<boolean>;
export function NightEntry({s,today,save}:{s:Snapshot;today:string;save:Save}) {
  const [error,setError]=useState("");
  return <details className="rw-panel"><summary>Log sleep, HRV, pulse or readiness</summary>
    <p>Enter the wake date. This replaces the manual or CSV entry for that date. Synced nights take priority. Keep the same device for comparable readings.</p>
    <form onSubmit={async e=>{
      e.preventDefault();const form=e.currentTarget,f=new FormData(form);
      const n=(k:string)=>f.get(k)?Number(f.get(k)):null;
      try{
        setError("");
        if(await save(withNights(s,[{date:String(f.get("date")),source:"manual",sleep:n("sleep"),hrv:n("hrv"),pulse:n("pulse"),readiness:n("score")}],today)))form.reset();
      }catch{setError("Check the date and enter at least one measured value.");}
    }}>
    <label>Wake date<input type="date" name="date" defaultValue={today} max={today} required/></label>
    {([["sleep","Time asleep (minutes)",1,1440],["hrv","Overnight HRV (ms)",1,500],["pulse","Resting pulse (bpm)",20,240],["score","Readiness (0–100)",0,100]] as const).map(([name,label,min,max])=>
      <label key={name}>{label}<input type="number" step={name==="hrv"||name==="pulse"?"any":1} name={name} min={min} max={max} /></label>)}
    <button className="rw-button">Save reading</button>{error&&<p role="alert">{error}</p>}</form>
    {s.nights.map(n=><p key={n.date}>{n.date} · {n.source} · {n.sleep??"—"} min · {n.hrv??"—"} ms · {n.pulse??"—"} bpm · score {n.readiness??"—"} <button className="rw-text" onClick={()=>void save({...s,nights:s.nights.filter(x=>x.date!==n.date)})}>Remove</button></p>)}
  </details>;
}
function download(s:Snapshot) {
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(s,null,2)],{type:"application/json"}));a.download="private-routine.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
export function Records({s,today,save,rev}:{s:Snapshot;today:string;save:Save;rev:number}) {
  const [preview,setPreview]=useState<{data:Snapshot;rev:number;full:boolean}|null>(null);
  const [error,setError]=useState(""),[query,search]=useState("");
  const results=s.records.filter(r=>(r.title+" "+r.finding+" "+r.source).toLowerCase().includes(query.trim().toLowerCase()));
  return <section id="records" className="rw-panel">
    <h2>Private records</h2><p>Check findings before saving. Reports are unverified. They cannot diagnose a condition or set medical doses. The original file stays on this device. Confirmed entries sync to your private account and are included in account exports.</p>
    <label>Import JSON or CSV<input type="file" accept=".csv,.json" onChange={async e=>{
      const file=e.target.files?.[0];e.target.value="";setPreview(null);setError("");if(!file)return;
      try{ if(file.size>360000)throw new Error();const text=await file.text();
        setPreview({data:importText(text,s,today),rev,full:text.trim().startsWith("{")});
      }catch{setError("Check file size (360 KB max), columns, dates, duplicates and units. See formats below.");}
    }}/></label>
    {error&&<p role="alert">{error}</p>}
    {preview&&<article className="rw-note">
      <b>{preview.full?"Replace your private routine and all its records?":"Merge into your private routine?"}</b>
      <p>{preview.data.name} · {preview.data.records.length} results · {preview.data.items.length} items · {preview.data.days.length} days · {preview.data.nights.length} nights. Train and meal targets stay unchanged.</p>
      <details><summary>Review all values</summary><pre>{JSON.stringify(preview.data,null,2)}</pre></details>
      {preview.rev!==rev?<p>Changes saved since preview. Choose the file again.</p>:<button className="rw-button" onClick={async()=>{if(await save(preview.data))setPreview(null);}}>Confirm and save</button>}
      <button className="rw-text" onClick={()=>setPreview(null)}>Cancel</button>
    </article>}
    <details><summary>Formats and downloads</summary>
      <p>Results CSV · date,source,title,finding. One finding per line. Quote fields containing commas. Exact duplicates are skipped. Different findings are kept.</p>
      <p>Oura CSV · date,sleep_minutes,hrv,pulse,readiness. Use wake dates YYYY-MM-DD, milliseconds, bpm and a 0–100 score. Also reads Total Sleep Duration in seconds, Average HRV, Lowest Resting Heart Rate and Readiness Score. Same-date entries replace earlier ones. Only the latest 120 nights are kept.</p>
      <p>JSON · Use the private download to edit your week, habits and records. Monday is 0. Use a Monday start for Train. Keep this file private.</p>
      <button className="rw-text" onClick={()=>download(s)}>Download my data</button>
      <button className="rw-text" onClick={()=>download({...s,records:[],items:[],nights:[],habits:[],name:"My week",days:s.days.map(d=>({...d,note:"Check recovery before training."}))})}>Download workouts only</button>
    </details>
    <details><summary>Search {s.records.length} results</summary>
      <label>Gene or topic<input type="search" value={query} onChange={e=>search(e.target.value)}/></label>
      {results.length===0&&<p>No matching results.</p>}
      {results.map((r,i)=><article key={i} className="rw-note"><b>{r.title}</b> · {r.status}<p>{r.finding}</p><small>{r.source} · {r.date}</small></article>)}
    </details>
    {rev>0&&<button className="rw-text" onClick={async()=>{if(confirm("Clear all private records, habits and readings here? Saved Train plans and connected health data stay separate.")){if(await save(null))setPreview(null);}}}>Clear private routine</button>}
  </section>;
}
