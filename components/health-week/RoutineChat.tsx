"use client";
import { readTurns,keepTurns,type SavedExchange } from "@/lib/health-week/chat-history";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { cardioPlan } from "@/lib/training/cardio-plan";
import { useEffect, useRef, useState } from "react";
import { accountFetch, accountJson, isCurrent, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/client-http";
import type { Snapshot } from "@/lib/health-week/schema";
import { useTrainingPause, pauseTraining, pauseNotice } from "@/lib/health-week/training-pause";
import { setPlan, type WorkoutMode } from "@/lib/training/set-plan";
import { answer } from "@/lib/health-week/answers";
import { caution, symptomStop, plain, localTurn, modeToday, options, routineContext, scheduled, type Mode, type Recovery, type Reply, type Sessions } from "@/lib/health-week/dialogue";

type Props = { program?:ProgramDoc|null; h: AccountHandle; today: string; s: Snapshot; r: Recovery; sessions: Sessions; save:(next:Snapshot)=>Promise<boolean> };
const endpoint="/api/health/routine/chat";
const adjustment = (s:Snapshot,today:string,mode:Mode|"usual"): Snapshot =>
  ({...s,adjustment:mode==="usual"?undefined:{date:today,mode}});

function Preview({program,s,today,r,sessions,save,mode,close}:Props & {mode: Mode;close:()=>void}) {
  const day=scheduled(s,today,program);
  if(!day || day.kind==="rest") return null;
  const next=adjustment(s,today,mode);
  const preview=answer("Today's workout",next,today,r,sessions,program);
  const week=1+Math.floor((Date.parse(today)-Date.parse(program?.schedule.start??s.start))/604800000);
  const total=(choice:WorkoutMode)=>day.kind==="lift"
    ? day.exercises.reduce((n,e)=>n+setPlan(e,week,today,today,r.status,[],choice).count,0)
    : cardioPlan(day.minutes,r.status,choice).minutes;
  const before=total(modeToday(s,today)),after=total(mode);
  const unit=day.kind==="lift"?"Sets":"Minutes";
  const [label,...lines]=preview.split("\n");
  return <aside className="rw-change">
    <b>{before===after?`${unit} · ${after} (unchanged)`:`${unit} · ${before} → ${after}`}</b>
    <p className="rw-fine">{label}</p>
    {lines.map((line,i)=><p key={i}>{line===r.summary?<strong>{line}</strong>:line}</p>)}
    <p>Only today changes. Your program, food targets and medicines stay the same.</p>
    <nav><button className="rw-button" onClick={async()=>{ if(await save(next)) close(); }}>Apply for today</button>
      <button onClick={close}>Cancel</button></nav>
  </aside>;
}

export default function RoutineChat(props:Props) {
  const {h,s,today,r,sessions,save,program}=props;
  const [text,type]=useState(""),[turns,set]=useState<SavedExchange[]>(()=>readTurns(h));
  const [regimen,attach]=useState(false);
  const [ai,enable]=useState(false),[context,include]=useState(false),[selected,choose]=useState("");
  const hold=useTrainingPause(h,today);
  const [pending,wait]=useState(""),[error,warn]=useState(""),[preview,show]=useState<Mode|null>(null);
  const inflight=useRef<AbortController|null>(null);
  const feed=useRef<HTMLDivElement>(null);
  const sharing=useRef<HTMLDetailsElement>(null);
  const day=scheduled(s,today,program),mode=modeToday(s,today),active=day&&day.kind!=="rest";
  const summary=context?JSON.stringify(routineContext(s,today,r,sessions,program)).slice(0,7400):"";
  const eligible=s.records.filter(x=>!s.records.some(d=>d.status==="disputed"&&d.title.toLowerCase()===x.title.toLowerCase()));
  const record=eligible.find(x=>JSON.stringify(x)===selected);
  const [reportSession,setReportSession]=useState("");
  // Nothing derived from a report, including its title, belongs in the history key.
  const audience=JSON.stringify([context,regimen,record?reportSession:null]);
  const inventory=regimen?s.items.filter(i=>i.status!=="stopped").map(i=>({name:i.name,kind:i.kind,status:i.status,
    ...(i.kind==="supplement"?{checked:!!i.taken?.includes(today),pickup:i.pickup}:{})})):undefined;
  function remember(next:SavedExchange[]){
    set(next);
    if(!keepTurns(h,next.filter(t=>!symptomStop(t.question))))warn("This browser couldn’t save chat history.");
  }
  useEffect(()=>()=>{inflight.current?.abort();inflight.current=null;},[]);
  useEffect(()=>{const box=feed.current;if(box) box.scrollTop=box.scrollHeight;},[turns,pending]);
  function cancel() {
    inflight.current?.abort();inflight.current=null;wait("");warn("");show(null);
  }
  function clear(){cancel();remember([]);type("");}
  async function ask(raw:string) {
    const q=raw.trim();
    if(!q || inflight.current || !isCurrent(h))return;
    type("");warn("");show(null);
    if(sharing.current) sharing.current.open=false;
    function add(result:Reply,cloud:boolean) {
      if(!isCurrent(h))return;
      const proposal=result.proposal;
      if(active && mode!=="rest" && proposal!=="none" && proposal!==mode) show(proposal);
      remember([...turns,{...result,question:q,cloud,scope:audience,date:today}].slice(-24));
    }
    const stop=symptomStop(q);
    if(stop||hold){if(stop)pauseTraining(h,today);add(plain(stop||pauseNotice),false);return;}
    const local=localTurn(q,turns.at(-1),s,today,r,sessions,program);
    const item=s.items.some(x=>q.toLowerCase().includes(x.name.toLowerCase()));
    const privateList=item||/\b(?:medications?|medicines?|meds|supplements?|prescriptions?|dosage)\b/i.test(q);
    const privateReport=/\b(?:apoe|genetic\w*|genes?|dna|reports?|findings?|results?)\b/i.test(q);
    if(!ai || (!regimen&&privateList) || (!record&&privateReport) || caution(q,!!inventory?.length)) {
      add(local,false);return;
    }
    const control=new AbortController();
    inflight.current=control;wait(q);
    const turnsToSend=turns.filter(x=>x.cloud&&x.scope===audience&&x.date===today).slice(-5).map(({question,reply})=>({question,reply}));
    const report=record?{title:record.title,finding:record.finding,status:record.status}:undefined;
    const timer=setTimeout(()=>control.abort(),26000);
    try{
      const res=await accountFetch(h,endpoint,{...jsonInit("POST",{consent:true,question:q,turns:turnsToSend,summary,report,inventory}),signal:control.signal});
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
    <div className="flex items-center justify-between gap-2"><h2>On-device routine helper</h2>
      {(turns.length>0||pending)&&<button className="rw-text" onClick={clear}>Clear chat</button>}</div>
    {!turns.length&&<p>Private on-device helper for today’s routine. You decide what to apply.</p>}
    <p className="rw-fine"><a className="underline" href="/coach">Open Coach</a> for coordinated changes to workouts, meals and supplements · <a className="underline" href="/settings#coach-memory">What Coach knows</a></p>
    <details ref={sharing} open className="rw-sharing">
      <summary>{ai?"AI coach · "+(context?"Training and recovery":record?"Messages":"Messages only")+(record?" · 1 report":""):"On device · Chat settings"}</summary>
    <label className="rw-check"><input type="checkbox" checked={ai} onChange={e=>{cancel();enable(e.target.checked);include(false);choose("");attach(false);}}/>Use conversational AI for this session</label>
    <p className="rw-fine">AI sends your messages and up to five recent AI exchanges to Google or OpenRouter. With AI off, questions stay on this device. Up to 24 exchanges stay on this device for your account until cleared. Symptom alerts stay out of saved history. Only same-day AI messages with matching sharing settings are sent again.</p>
    {ai&&<>
      <label className="rw-check"><input type="checkbox" checked={context} onChange={e=>{cancel();include(e.target.checked);}}/>Include my training week and recovery readings</label>
      <label className="rw-check"><input type="checkbox" checked={regimen} onChange={e=>{cancel();attach(e.target.checked);}}/>Share active and planned medicine and supplement names, status and check-offs</label>
      {inventory&&<details><summary>Preview your list</summary><pre className="rw-context">{JSON.stringify(inventory,null,2)}</pre></details>}
      {context&&<details><summary>Preview the summary sent with each question</summary><pre className="rw-context">{summary}</pre></details>}
      <details><summary>{record?"Attached · "+record.title:"Include one report (optional)"}</summary>
        <p>Only attach a finding if you want the provider to see it. Disputed reports cannot be shared. Medication sharing is separate.</p>
        <label>Finding<select value={selected} onChange={e=>{cancel();choose(e.target.value);setReportSession(crypto.randomUUID());}}>
          <option value="">None</option>{eligible.map((x,i)=><option value={JSON.stringify(x)} key={i}>{x.title} · {x.date}</option>)}</select></label>
        {record&&<p>{record.status} · {record.finding}</p>}
      </details>
      <p className="rw-fine">Some questions get an on-device reply even with AI on. The coach can’t diagnose conditions or change medicines.</p>
    </>}
    </details>
    <div ref={feed} className="rw-chat" role="log" aria-label="Routine conversation">
      {turns.map((t,i)=><article key={i} className="rw-note"><b className="rw-bubble">{t.question}</b><small>{t.cloud?"AI coach":"On device"}{t.date!==today?" · "+t.date:""}</small><p className="whitespace-pre-line">{t.reply}</p></article>)}
      {pending&&<p role="status">{pending} · Thinking…</p>}
    </div>
    {error&&<p role="status">{error}</p>}
    {hold&&<div role="status"><p>Training suggestions are paused here and in Train for today on this device. A pause is separate from your saved plan.</p>
      <button className="rw-text" onClick={()=>{if(confirm("Remove today’s pause on this device? This is not medical clearance. Do not train with symptoms.")){cancel();pauseTraining(h,null);}}}>Remove today’s pause</button></div>}
    {active&&!hold&&<div className="rw-note">
      <b>{mode==="usual"?"Adjust today’s session":"Today · "+options[mode]}</b>
      {s.adjustment?.date===today&&<p><button className="rw-text" onClick={async()=>{if(await save(adjustment(s,today,"usual"))) show(null);}}>Undo today’s change</button></p>}
      {mode!=="rest"&&<nav className="rw-mode">{(Object.keys(options) as Mode[]).map(k=>k!==mode&&<button key={k} disabled={!!pending} aria-pressed={preview===k} onClick={()=>show(k)}>{options[k]}</button>)}</nav>}
      {preview&&<Preview {...props} mode={preview} close={()=>show(null)}/>}
    </div>}
    <form onSubmit={e=>{e.preventDefault();void ask(text);}}>
      <div className="rw-compose"><label>{turns.length?"Follow up":"Your question"}<input value={text} maxLength={900} onChange={e=>type(e.target.value)} placeholder={turns.length?"Ask a follow-up":"I only have 20 minutes today"} /></label>
      <button disabled={!!pending||!text.trim()} className="rw-button">{ai?"Send":"Ask"}</button></div>
      <nav aria-label="Suggested questions">
        {["Today’s workout","HRV",...(ai?["Why?"]:["My meds","Habit ideas"])].map(q=><button type="button" key={q} disabled={!!pending} onClick={()=>void ask(q)}>{q}</button>)}</nav>
    </form>
  </section>;
}
