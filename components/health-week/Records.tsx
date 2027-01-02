"use client";
import {useRef,useState} from "react";
import {ReviewReadings} from "./ReviewReadings";
import {RefreshRing} from "./RefreshRing";
import type {Snapshot} from "@/lib/health-week/schema";
import {importPreview, withNights} from "@/lib/health-week/import";

type Save=(s:Snapshot|null)=>Promise<boolean>;
export function NightEntry({s,today,save,linked}:{s:Snapshot;today:string;save:Save;linked?:boolean}) {
  const [error,setError]=useState("");
  return <details className="rw-fold"><summary>Oura and morning readings</summary>
    <div className="rw-panel">
      {linked===false?<p><a href="#records" className="rw-text">Import an Oura CSV or JSON</a> or <a href="/settings#health" className="rw-text">connect a ring</a>.</p>:
        <RefreshRing/>}
      <p>Gen2 works without a membership. For Gen3 or later with an inactive membership, use an export from the <a className="rw-text" href="https://membership.ouraring.com/" target="_blank" rel="noopener noreferrer">Oura Membership Hub</a>. Open Export data, then Request your data. Unzip it and import supported CSV or JSON files under Private records.</p>
      <p>Enter the wake date and just the measurements you have. Only filled fields update. Device sync takes priority. Keep the same device for comparisons. Save up to 120 dates.</p>
    <form onSubmit={async e=>{
      e.preventDefault();const form=e.currentTarget,f=new FormData(form);
      const n=(k:string)=>f.get(k)?Number(f.get(k)):null;
      try{
        setError("");
        const date=String(f.get("date"));
        const detail = Object.fromEntries(["deep","rem","light","awake","tempDelta","spo2","respiratoryRate","sleepScore","activityScore","efficiency"]
          .filter(key=>n(key)!==null).map(key=>[key,Number(f.get(key))]));
        const data=withNights(s,[{date,source:"manual",sleep:n("sleep"),hrv:n("hrv"),pulse:n("pulse"),readiness:n("score"),
          steps:n("steps")??undefined,inBed:n("inBed")??undefined,active:n("active")??undefined,detail}],today);
        if(!data.nights.some(x=>x.date===date)){setError("Choose a date in the most recent 120 readings.");return;}
        if(s.nights.some(x=>x.date===date)&&!confirm("Update the fields you filled for this date?"))return;
        if(data.nights.length===s.nights.length&&!s.nights.some(x=>x.date===date)&&!confirm("Drop the oldest reading to save this new one?"))return;
        if(await save(data))form.reset();
      }catch{setError("Check the date and enter at least one measured value.");}
    }}>
    <label>Wake date<input type="date" name="date" defaultValue={today} max={today} required/></label>
    {([["sleep","Time asleep (minutes)",1,1440],["hrv","Overnight HRV (ms)",1,500],["pulse","Resting pulse (bpm)",20,240],["score","Readiness (0–100)",0,100]] as const).map(([name,label,min,max])=>
      <label key={name}>{label}<input type="number" step={name==="hrv"||name==="pulse"?"any":1} name={name} min={min} max={max} /></label>)}
    <details><summary>More ring readings</summary>
      {([["steps","Steps",0,250000],["active","Active calories",0,30000],["sleepScore","Sleep score",0,100],["activityScore","Activity score",0,100],
        ["inBed","Time in bed (min)",0,1440],["deep","Deep sleep (min)",0,1440],["rem","REM sleep (min)",0,1440],["light","Light sleep (min)",0,1440],
        ["awake","Awake (min)",0,1440],["efficiency","Sleep efficiency (%)",0,100],["tempDelta","Temperature deviation (°C)",-10,10],
        ["spo2","Average SpO₂ (%)",1,100],["respiratoryRate","Breaths per minute",1,100]] as const).map(([key,label,min,max])=>
        <label key={key}>{label}<input type="number" name={key} step={["tempDelta","spo2","respiratoryRate"].includes(key)?"any":1} min={min} max={max}/></label>)}
    </details>
    <button className="rw-button">Save reading</button>{error&&<p role="alert">{error}</p>}</form>
    {s.nights.length>0&&<details><summary>Review saved readings ({s.nights.length})</summary>
      <ReviewReadings nights={s.nights} remove={n=>
          <button type="button" className="rw-text" onClick={()=>{if(confirm("Remove this date’s saved readings? Device history is separate."))void save({...s,nights:s.nights.filter(x=>x.date!==n.date)});}}>Remove {n.date}</button>}/></details>}
  </div></details>;
}
function download(s:Snapshot) {
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([JSON.stringify(s,null,2)],{type:"application/json"}));a.download="private-routine.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
export function Records({s,today,save,rev}:{s:Snapshot;today:string;save:Save;rev:number}) {
  const selection = useRef(0);
  const [preview,setPreview]=useState<{data:Snapshot;rev:number;full:boolean}|null>(null);
  const [error,setError]=useState(""),[query,search]=useState("");
  const results=s.records.filter(r=>(r.title+" "+r.finding+" "+r.source).toLowerCase().includes(query.trim().toLowerCase()));
  return <section id="records" className="rw-panel">
    <h2>Private records</h2><p>Check findings before saving. Reports are unverified. They cannot diagnose a condition or set medical doses. The original file stays on this device. Confirmed entries sync to your private account and are included in account exports.</p>
    <label>Import JSON or CSV<input type="file" accept=".csv,.json" onChange={async e=>{
      const current=++selection.current;
      const file=e.target.files?.[0];e.target.value="";setPreview(null);setError("");if(!file)return;
      try{ if(file.size>16000000)throw new Error();const text=await file.text();
        if (current !== selection.current) return;
        setPreview({...importPreview(text,s,today,file.name),rev});
      }catch{if(current===selection.current)setError("Check file size (CSV 2 MB, Oura JSON 16 MB, routine JSON 350 KB), columns, dates, duplicates and units. See formats below.");}
    }}/></label>
    {error&&<p role="alert">{error}</p>}
    {preview&&<article className="rw-note">
      <b>{preview.full?"Replace your private routine and all its records?":"Merge into your private routine?"}</b>
      <p>{preview.data.name} · {preview.data.records.length} results · {preview.data.items.length} items · {preview.data.days.length} days · {preview.data.nights.length} nights. Train and meal targets stay unchanged.</p>
      {s.nights.some(n=>!preview.data.nights.some(x=>x.date===n.date))&&<p role="alert">Saving removes one or more older readings. Download your current records first if you want to keep a copy.</p>}
      <details><summary>Review all values</summary><pre>{JSON.stringify(preview.data,null,2)}</pre></details>
      {preview.rev!==rev?<p>Changes saved since preview. Choose the file again.</p>:<button className="rw-button" onClick={async()=>{if(await save(preview.data))setPreview(null);}}>Confirm and save</button>}
      <button className="rw-text" onClick={()=>setPreview(null)}>Cancel</button>
    </article>}
    <details><summary>Formats and downloads</summary>
      <p>Results CSV · date,source,title,finding. One finding per line. Quote fields containing commas. Exact duplicates are skipped. Different findings are kept.</p>
      <p>Oura CSV · date,sleep_minutes,hrv,pulse,readiness. Use wake dates YYYY-MM-DD, milliseconds, bpm and a 0–100 score. Oura Trends duration columns use seconds. You can merge separate sleep, activity and readiness files by date. Blank fields preserve existing readings. Only the latest 120 dates are kept.</p>
      <p>Optional columns include Steps, Active Calories, Sleep Score, Activity Score, Light Sleep Duration, REM Sleep Duration, Deep Sleep Duration, Temperature Deviation (°C), SpO2 and Respiratory Rate. Use the CSV file inside the export, one file at a time.</p>
      <p><a className="rw-text" href="https://support.ouraring.com/hc/en-us/articles/360025441594-Export-Share-Your-Oura-Data" target="_blank" rel="noopener noreferrer">How to export from Oura</a></p>
      <p>Oura JSON · Choose the unpacked sleep, daily_sleep, daily_activity, daily_readiness, daily_spo2, daily_stress, daily_resilience or workout file. Keep the original filenames for daily scores. You can also import a combined file with those keys. These readings merge by date. Location, IDs and raw heart traces stay out.</p>
      <p>Routine JSON · Use the private download to edit your week, habits and records. Monday is 0. Use a Monday start for Train. Keep this file private.</p>
      <button className="rw-text" onClick={()=>download(s)}>Download my data</button>
      <button className="rw-text" onClick={()=>download({...s,temporary:undefined,adjustment:undefined,records:[],items:[],nights:[],habits:[],name:"My week",days:s.days.map(d=>({...d,note:"Check recovery before training."}))})}>Download workouts only</button>
    </details>
    <details><summary>Search {s.records.length} results</summary>
      <label>Gene or topic<input type="search" value={query} onChange={e=>search(e.target.value)}/></label>
      {results.length===0&&<p>No matching results.</p>}
      {results.map((r,i)=><article key={i} className="rw-note"><b>{r.title}</b> · {r.status}<p>{r.finding}</p><small>{r.source} · {r.date}</small></article>)}
    </details>
    {rev>0&&<button className="rw-text" onClick={async()=>{if(confirm("Clear all private records, habits and readings here? Saved Train plans and connected health data stay separate.")){if(await save(null))setPreview(null);}}}>Clear private routine</button>}
  </section>;
}
