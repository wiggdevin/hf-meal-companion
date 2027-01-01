"use client";
import { useEffect, useRef, useState } from "react";
import { accountFetch, accountJson, isCurrent, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/client-http";
import type { Snapshot } from "@/lib/health-week/schema";
import { answer } from "@/lib/health-week/answers";
import { caution, localTurn, modeToday, options, routineContext, scheduled, type Exchange, type Mode, type Recovery, type Reply, type Sessions } from "@/lib/health-week/dialogue";

type Props = { h: AccountHandle; today: string; s: Snapshot; r: Recovery; sessions: Sessions; save:(next:Snapshot)=>Promise<boolean> };
const endpoint="/api/health/routine/chat";
const adjustment = (s:Snapshot,today:string,mode:Mode|"usual"): Snapshot =>
  ({...s,adjustment:mode==="usual"?undefined:{date:today,mode}});

function Preview({s,today,r,sessions,save,mode,close}:Props & {mode: Mode;close:()=>void}) {
  const day=scheduled(s,today);
  if(!day || day.kind==="rest") return null;
  const next=adjustment(s,today,mode);
  const preview=answer("Today's workout",next,today,r,sessions);
  return <aside className="rw-change">
    <b>{options[mode]} · {today}</b>
    <p className="whitespace-pre-line">{preview}</p>
    <p>Only today changes. Your program, food targets and medicines stay the same.</p>
    <nav><button className="rw-button" onClick={async()=>{ if(await save(next)) close(); }}>Apply for today</button>
      <button onClick={close}>Cancel</button></nav>
  </aside>;
}

export default function RoutineChat(props:Props) {
  const {h,s,today,r,sessions,save}=props;
  const [text,type]=useState(""),[turns,set]=useState<Exchange[]>([]);
  const [ai,enable]=useState(false),[context,include]=useState(false),[selected,choose]=useState("");
  const [pending,wait]=useState(""),[error,warn]=useState(""),[preview,show]=useState<Mode|null>(null);
  const inflight=useRef<AbortController|null>(null);
  const feed=useRef<HTMLDivElement>(null);
  const day=scheduled(s,today),mode=modeToday(s,today),active=day&&day.kind!=="rest";
  const summary=context?JSON.stringify(routineContext(s,today,r,sessions)).slice(0,7400):"";
  const record=s.records.find((x,i)=>String(i)===selected && x.status!=="disputed");
  useEffect(()=>()=>{inflight.current?.abort();inflight.current=null;},[]);
  useEffect(()=>{const box=feed.current;if(box) box.scrollTop=box.scrollHeight;},[turns,pending]);
  function clear() {
    inflight.current?.abort();inflight.current=null;set([]);wait("");warn("");type("");show(null);
  }
  async function ask(raw:string) {
    const q=raw.trim();
    if(!q || inflight.current || !isCurrent(h))return;
    type("");warn("");show(null);
    function add(result:Reply,cloud:boolean) {
      if(!isCurrent(h))return;
      const proposal=result.proposal;
      if(active && mode!=="rest" && proposal!=="none" && proposal!==mode) show(proposal);
      set(prev=>[...prev,{...result,question:q,cloud}].slice(-12));
    }
    const local=localTurn(q,turns.at(-1),s,today,r,sessions);
    const item=s.items.some(x=>q.toLowerCase().includes(x.name.toLowerCase()));
    if(!ai || item || /\b(medications?|medicines?|meds|supplements?|dosing|dosage|prescriptions?|apoe)\b/i.test(q)
      || caution(q) || (!record && /\b(dna|genes?|reports?|results?|findings?)\b/i.test(q))) {
      add(local,false);return;
    }
    const control=new AbortController();
    inflight.current=control;wait(q);
    const turnsToSend=turns.filter(x=>x.cloud).slice(-5).map(({question,reply})=>({question,reply}));
    const report=record?{title:record.title,finding:record.finding,status:record.status}:undefined;
    const timer=setTimeout(()=>control.abort(),26000);
    try{
      const res=await accountFetch(h,endpoint,{...jsonInit("POST",{consent:true,question:q,turns:turnsToSend,summary,report}),signal:control.signal});
      if(!res.ok) throw new Error(String(res.status));
      const result=await accountJson<Reply>(h,res);
      if(inflight.current===control && !control.signal.aborted) add(result,true);
    }catch(e){
      if(inflight.current!==control || !isCurrent(h))return;
      warn(e instanceof Error&&e.message==="429"?"Chat limit reached. Showing the on-device answer.":"AI could not answer. Showing the on-device answer.");
      add(local,false);
    }finally{
      clearTimeout(timer);
      if(inflight.current===control){inflight.current=null;wait("");}
    }
  }
  return <section className="rw-panel" id="ask">
    <div className="flex items-center justify-between gap-2"><h2>Routine coach</h2>
      {(turns.length>0||pending)&&<button className="rw-text" onClick={clear}>Clear chat</button>}</div>
    <p>Ask about today’s plan or tell me what changed. You decide what to apply.</p>
    <label className="rw-check"><input type="checkbox" checked={ai} onChange={e=>{clear();enable(e.target.checked);include(false);choose("");}}/>Use conversational AI for this session</label>
    <p className="rw-fine">Off keeps questions on this device. When on, your messages and up to five recent AI exchanges go to the app’s AI provider (Google or OpenRouter). Switching modes clears this chat.</p>
    {ai&&<>
      <label className="rw-check"><input type="checkbox" checked={context} onChange={e=>{clear();include(e.target.checked);}}/>Include my training week, recovery and habit ideas</label>
      {context&&<details><summary>Preview the summary sent with each question</summary><pre className="rw-context">{summary}</pre></details>}
      <details><summary>{record?"Attached · "+record.title:"Include one report (optional)"}</summary>
        <p>Only attach a finding if you want the provider to see it. Disputed reports and your medicine list stay out of the summary. Changing a selection clears this chat.</p>
        <label>Finding<select value={selected} onChange={e=>{clear();choose(e.target.value);}}>
          <option value="">None</option>{s.records.map((x,i)=>x.status!=="disputed"&&<option value={i} key={i}>{x.title} · {x.date}</option>)}</select></label>
        {record&&<p>{record.status} · {record.finding}</p>}
      </details>
      <p className="rw-fine">Health questions may stay on device. Check AI suggestions against your plan. This chat does not diagnose conditions or change medicines.</p>
    </>}
    <div ref={feed} className="rw-chat" role="log" aria-label="Routine conversation">
      {turns.map((t,i)=><article key={i} className="rw-note"><b>{t.question}</b><p className="whitespace-pre-line">{t.reply}</p><small>{t.cloud?"AI coach":"On device"}</small></article>)}
      {pending&&<p role="status">{pending} · Thinking…</p>}
    </div>
    {error&&<p role="status">{error}</p>}
    <form onSubmit={e=>{e.preventDefault();void ask(text);}}>
      <label>{turns.length?"Follow up":"Your question"}<input value={text} maxLength={900} onChange={e=>type(e.target.value)} placeholder="I only have 20 minutes today" /></label>
      <nav><button disabled={!!pending||!text.trim()} className="rw-button">{ai?"Send":"Ask"}</button>
        {["Today’s workout","HRV",...(ai?["Why?"]:["My meds","Habit ideas"])].map(q=><button type="button" key={q} disabled={!!pending} onClick={()=>void ask(q)}>{q}</button>)}</nav>
    </form>
    {active&&<div className="rw-note">
      <b>{mode==="usual"?"Adjust today’s session":"Today · "+options[mode]}</b>
      {mode!=="usual"&&<p><button className="rw-text" onClick={async()=>{if(await save(adjustment(s,today,"usual"))) show(null);}}>Undo today’s change</button></p>}
      {mode!=="rest"&&<nav>{(Object.keys(options) as Mode[]).map(k=>k!==mode&&<button key={k} disabled={!!pending} aria-pressed={preview===k} onClick={()=>show(k)}>{options[k]}</button>)}</nav>}
      {preview&&<Preview {...props} mode={preview} close={()=>show(null)}/>}
    </div>}
  </section>;
}
