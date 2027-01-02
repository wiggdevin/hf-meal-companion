"use client";
import { temporaryOn } from "@/lib/health-week/temporary";
import Link from "next/link";
import PageTitle from "@/components/ui/PageTitle";
import HeaderAvatar from "@/components/HeaderAvatar";
import {openCoach} from "@/components/dock/open-coach";
import {useEffect,useMemo,useState,useSyncExternalStore} from "react";
import {accountFetch,accountJson,currentAccountOrNull,isCurrent,type AccountHandle} from "@/lib/device/account";
import {readAccountItem,writeAccountItem} from "@/lib/device/account-storage";
import {useToday} from "@/components/training/useToday";
import {jsonInit} from "@/lib/client-http";
import {waitingForOura} from "@/lib/oura/sync-client";
import {refreshOnVisit} from "@/lib/oura/auto-refresh";
import {fetchDaily} from "@/lib/health-client";
import type {DailyHealthRow} from "@/lib/health/contract";
import {recoveryWeek} from "@/lib/health/recovery-week";
import {combineNights} from "@/lib/health/combine-nights";
import {useTrainingPause,pauseNotice} from "@/lib/health-week/training-pause";
import {habitIdeas} from "@/lib/health-week/habits";
import {readRoutine,routineChanged,ROUTINE_CHANGED} from "@/lib/health-week/client";
import {keepTurns} from "@/lib/health-week/chat-history";
import RoutineChat from "@/components/health-week/RoutineChat";
import {modeToday,options} from "@/lib/health-week/dialogue";
import {emptySnapshot,snapshotSchema,type Snapshot} from "@/lib/health-week/schema";
import {activeBlock,workoutOnDate} from "@/lib/health-week/workout-edits";
import {parseProgramDoc,storedActiveProgram,subscribeActiveProgram} from "@/lib/training/active-program";
import {isRoutineProgram} from "@/lib/training/imported-guide";
import {strengthBlock} from "@/lib/health-week/program";
import {commitProgram} from "@/lib/training/program-client";
import {syncTrainingPlan} from "@/lib/training/plan-sync";
import {accountEpoch,subscribeSchedule} from "@/lib/training/schedule";
import {mondayFor,shiftCalendarDay,weekdayIndex,WEEKDAYS} from "@/lib/today/calendar";
import {NightEntry, Records} from "@/components/health-week/Records";
import Regimen from "@/components/health-week/Regimen";
import Signals from "@/components/health-week/Signals";
import Workout, { useHistory } from "@/components/health-week/Workout";
import Pantry from "@/components/health-week/Pantry";
import "./routine.css";

const endpoint="/api/health/routine";
type Saved = {rev:number;snapshot:Snapshot|null};


export default function RoutinePage(){
  const epoch=useSyncExternalStore(subscribeSchedule,accountEpoch,()=>undefined);
  const h=useMemo(()=>epoch===undefined?null:currentAccountOrNull(),[epoch]);
  return <main className="page-safe-top rw">
    <PageTitle title="My routine" trailing={<HeaderAvatar/>}/>
    {h?<Reader key={epoch} h={h}/>:<p>Opening your account…</p>}
  </main>;
}

function Reader({h}:{h:AccountHandle}){
  const [saved,setSaved]=useState<Saved|null>(null),[busy,setBusy]=useState(false),[message,notify]=useState("");
  const [linked,link]=useState<boolean>();
  const [ringError,showRingError]=useState("");
  const [clearCount,cleared]=useState(0);
  const [sync,setSync]=useState("Checking connected devices…");
  const today=useToday(),[rows,setRows]=useState<DailyHealthRow[]>([]);
  const paused=useTrainingPause(h,today);
  useEffect(()=>{
    let live=true;
    const refresh=()=>void readRoutine(h).then(row=>{
      if(live&&isCurrent(h))setSaved(old=>old&&old.rev>=row.rev?old:row);
    }).catch(()=>{if(live)notify("Couldn’t load your records. Reconnect and reload.");});
    refresh();
    window.addEventListener(ROUTINE_CHANGED,refresh);
    return ()=>{live=false;window.removeEventListener(ROUTINE_CHANGED,refresh);};
  },[h]);
  useEffect(()=>{
    let generation=0,live=true;
    const read=()=>{
      const id=++generation, date=today;
      void fetchDaily(h,shiftCalendarDay(date,-29),date,{cache:false,recovery:true}).then(result=>{
        if(id!==generation||!isCurrent(h))return;
        const connected=result.response?.sources?.some(x=>x.kind==="oura"&&!x.revoked);
        setRows(result.response?.days??[]);link(connected);
        setSync(result.response?"":"Device sync unavailable. Showing only saved readings.");
        if(!connected) showRingError("");
        else void refreshOnVisit(h,date).then(notice=>{
          if(live&&isCurrent(h)&&notice)showRingError(notice);
        });
      }).catch(()=>{if(id===generation){setRows([]);setSync("Device sync unavailable. Showing only saved readings.");}});
    };
    const synced=()=>{showRingError("");read();};
    read();
    const timer=setInterval(()=>{if(document.visibilityState==="visible")read();},300000);
    window.addEventListener("focus",read);window.addEventListener("jados:oura-synced",synced);
    return ()=>{live=false;generation++;clearInterval(timer);window.removeEventListener("focus",read);window.removeEventListener("jados:oura-synced",synced);};
  },[h,today]);
  const rawProgram=useSyncExternalStore(subscribeActiveProgram,storedActiveProgram,()=>null);
  const program=useMemo(()=>activeBlock(parseProgramDoc(rawProgram),today),[rawProgram,today]);
  const history=useHistory(h,today);
  const ready=saved!==null;
  useEffect(()=>{
    if(!ready)return;
    const reveal=()=>{
      const part=document.getElementById(location.hash.slice(1));
      const fold=part?.closest("details");
      if(fold)fold.open=true;
      if(part)(fold??part).scrollIntoView({block:"start"});
    };
    reveal();
    window.addEventListener("hashchange",reveal);
    return ()=>window.removeEventListener("hashchange",reveal);
  },[ready]);
  if(!saved)return <p role="status">{message||"Loading your routine…"}</p>;
  const s=saved.snapshot??emptySnapshot(mondayFor(today));
  const days=combineNights(rows,s.nights),reading=recoveryWeek(days,today);
  const r=(sync||ringError||waitingForOura(h))&&reading.status==="normal"
    ? {...reading,status:"unknown" as const,summary:"Waiting for fresh data. Avoid increasing the load."} : reading;
  const period=temporaryOn(s,today);
  const mode=modeToday(s,today);
  const ideas=habitIdeas(s);
  const current=workoutOnDate(s,today,program);
  async function save(snapshot:Snapshot|null){
    if(!saved||busy||!isCurrent(h))return false;
    if(snapshot && !snapshotSchema.safeParse(snapshot).success){notify("Check your entries before saving.");return false;}
    setBusy(true);
    try{
      const res=await accountFetch(h,endpoint,jsonInit("POST",{baseRev:saved.rev,snapshot}));
      if(res.status===409){notify("Changed elsewhere. Reload before saving.");return false;}
      if(!res.ok) throw new Error();
      const data=await accountJson<Saved>(h,res);
      if(!snapshot){keepTurns(h,[]);cleared(n=>n+1);}
      setSaved(data);routineChanged();notify("Saved to your account.");return true;
    }catch{notify("Save not confirmed. Reload and check your account before retrying.");return false;}
    finally{setBusy(false);}
  }
  return <>
    <section className="rw-hero"><small>{WEEKDAYS[weekdayIndex(today)]} · {today}</small>
      <h2>{paused?"Training paused":mode==="usual"?current?.name??"Your routine":options[mode]}</h2>
      {(paused||mode!=="usual"||r.status==="ease"||!current||current.note!==current.name)&&<p>{paused?pauseNotice:mode==="rest"?"Rest today.":current&&current.kind!=="rest"&&(mode!=="usual"||r.status==="ease")?"Check today’s adjusted targets below. Keep effort easy or rest.":current?.note??"Bring in your results or build a week below."}</p>}
      {period&&<p>{{away:"Travel",light:"Light training",break:"Rest"}[period.kind]} through {period.through} · <button className="rw-text" disabled={busy} onClick={()=>void save({...s,temporary:period.from<today?{...period,through:shiftCalendarDay(today,-1)}:undefined})}>End early</button></p>}
      <nav><Link className="rw-button" href="/coach" onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&openCoach())e.preventDefault()}}>Ask Coach</Link>
        <Link href="/train">Open Train</Link></nav>
    </section>
    {message&&<div className="rw-alert" role="status">{message} <button type="button" onClick={()=>notify("")}>Dismiss</button></div>}
    <fieldset disabled={busy}>
      <div className="rw-panel">{sync&&<p role="status">{sync}</p>}{ringError&&<p role="status">{ringError}</p>}<Signals days={days} today={today} guidance={paused?pauseNotice:mode==="rest"?"Rest today.":(mode!=="usual"&&r.status==="normal")?"Stay with today’s reduced session.":r.summary}/></div>

      {s.habits.length>0&&<Checklist h={h} habits={s.habits} date={today} key={today+JSON.stringify(s.habits)}/>}
      <details className="rw-fold"><summary>Workouts and schedule</summary>
        <section id="training" className="rw-panel"><h2>{program?.name??s.name}</h2>
        {paused?<p>{pauseNotice}</p>:(s.days.length>0||program)&&<Workout program={program} temporary={s.temporary} workoutEdits={s.workoutEdits} mode={mode} key={(program?.schedule.start??s.start)+today} history={history} days={s.days} today={today} start={s.start} recovery={r.status}/>}
        <EditWeek s={s} save={save} key={"edit-"+saved.rev}/>
        <Activate key={"activate-"+saved.rev} s={s} h={h} today={today}/>
      </section>
      </details>
      <details className="rw-fold"><summary>Medicines and supplements</summary>
        <Regimen s={s} today={today} save={save}/>
      </details>
      <details className="rw-fold"><summary>Groceries and recipes</summary>
        <div className="rw-panel"><Pantry today={today} pendingSupplements={s.items.filter(x=>x.pickup).map(x=>x.name)}/></div>
      </details>
      <details className="rw-fold"><summary>Import results and records ({s.records.length})</summary>
        <Records s={s} rev={saved.rev} today={today} save={save}/>
      </details>
      <NightEntry linked={linked} s={s} save={save} today={today}/>
      {ideas.length>0&&<details className="rw-panel"><summary>Habits to try from your reports</summary>
        <p>Optional ideas based on your report topics. These don’t confirm a risk or change your targets.</p>
        {ideas.map(x=><article className="rw-note" key={x.habit}><b>{x.title}</b><p>{x.habit}</p>
          {s.habits.includes(x.habit)?<span>On your checklist</span>:s.habits.length<24&&<button className="rw-text" onClick={()=>void save({...s,habits:[...s.habits,x.habit]})}>Add to daily checklist</button>}</article>)}
      </details>}
      <details className="rw-fold"><summary>On-device routine helper and history</summary>
        <RoutineChat {...{program}} sessions={history} h={h} save={save} key={today+":"+clearCount+":"+program?.id} s={s} today={today} r={r}/>
      </details>
    </fieldset>
  </>;
}

function EditWeek({s,save}:{s:Snapshot;save:(s:Snapshot)=>Promise<boolean>}){
  const [index,select]=useState(0),[error,setError]=useState("");
  const day=s.days.find(d=>d.weekday===index);
  return <details><summary>Build or edit my week</summary>
    <label>Day<select value={index} onChange={e=>select(Number(e.target.value))}>{WEEKDAYS.map((w,i)=><option key={w} value={i}>{w}</option>)}</select></label>
    <form key={index} onSubmit={async e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget),field=(k:string)=>String(form.get(k)).trim();
      const exercises=field("moves").split("\n").filter(Boolean).map(line=>{
        const [name,sets,low,high,unit]=line.split("|").map(t=>t.trim());
        return {name,sets:Number(sets),low:Number(low),high:Number(high),unit:unit||"reps"};
      });
      const result=snapshotSchema.safeParse({...s,start:mondayFor(field("start")),name:field("name"),
        habits:field("habits").split("\n").filter(Boolean),
        days:[...s.days.filter(d=>d.weekday!==index),{weekday:index,name:field("title"),kind:field("kind"),minutes:Number(field("minutes")),note:field("note"),exercises}]});
      if(!result.success){setError("Check fields and exercises. Use unique names and the format below. Leave exercises blank for rest and cardio.");return;}
      await save(result.data);
    }}>
      <label>Plan name<input name="name" defaultValue={s.name} maxLength={46} required/></label>
      <label>Week of (starts Monday)<input name="start" type="date" required defaultValue={s.start}/></label>
      <label>Session<input name="title" maxLength={40} required defaultValue={day?.name}/></label>
      <label>Type<select name="kind" defaultValue={day?.kind??"lift"}><option value="lift">Strength</option><option value="cardio">Cardio</option><option value="rest">Rest</option></select></label>
      <label>Minutes<input type="number" name="minutes" min="0" max="240" required defaultValue={day?.minutes}/></label>
      <label>Session note<textarea name="note" required maxLength={500} defaultValue={day?.note}/></label>
      <label>Exercises, one per line. Name | sets | low | high | reps, seconds or per side
        <textarea name="moves" rows={5} placeholder="Squat | 2 | 8 | 12 | reps" defaultValue={day?.exercises.map(x=>[x.name,x.sets,x.low,x.high,x.unit].join(" | ")).join("\n")}/></label>
      <label>Daily checklist, one item per line<textarea name="habits" defaultValue={s.habits.join("\n")}/></label>
      <button className="rw-button">Save {WEEKDAYS[index]}</button>{error&&<p role="alert">{error}</p>}
    </form>
  </details>;
}

function Activate({s,h,today}:{s:Snapshot;h:AccountHandle;today:string}){
  const [message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  const count=s.days.filter(d=>d.kind==="lift").length;
  if(count<2||count>4)return <p>Train supports two to four strength days a week.</p>;
  if(mondayFor(s.start)!==s.start)return <p>Choose a Monday start under Build or edit my week before using Train.</p>;
  if(shiftCalendarDay(mondayFor(s.start),28)<=today)return <p>That training block is complete. Choose a new start week under Edit before copying it to Train.</p>;
  async function start(){
    if(!confirm("Use these strength days as your four-week Train program? This replaces your current schedule. Saved routines stay in your library."))return;
    setBusy(true);
    try{
      const doc=strengthBlock(s,crypto.randomUUID(),new Date().toISOString());
      if(!doc)return;
      await syncTrainingPlan(h);
      const previous=await accountFetch(h,"/api/training/plan",{cache:"no-store"});
      if(!previous.ok)throw new Error();
      const {plan}=await accountJson<{plan:{program?:typeof doc}|null}>(h,previous);
      if(plan?.program && isRoutineProgram(plan.program) && plan.program.days.every(d=>d.guide.mode==="lift"&&d.guide.targets) && JSON.stringify(plan.program.days.map(x=>[x.weekday,x.name,x.exercises]))===JSON.stringify(doc.days.map(x=>[x.weekday,x.name,x.exercises]))){
        doc.days.forEach((d,i)=>{d.routineId=plan.program!.days[i].routineId;});
      }
      const saved=await commitProgram(h,doc);
      if(saved.state!=="committed"){setMessage(saved.message);return;}
      await syncTrainingPlan(h);
      const res=await accountFetch(h,"/api/training/plan",{cache:"no-store"});
      const verified=res.ok&&(await accountJson<{plan:{program?:{id:string}}|null}>(h,res)).plan?.program?.id===doc.id;
      setMessage(verified?"Saved to Train and verified in your account.":"Check Train before trying again. Account sync isn’t confirmed.");
    }catch{setMessage("Check your connection and Train. Couldn’t confirm the change.");}finally{setBusy(false);}
  }
  return <><p>Only strength days copy to Train. Cardio and rest stay here. Repeat after editing your week.</p>
    <button className="rw-button" disabled={busy} onClick={()=>void start()}>Use strength days in Train</button><p role="status">{message}</p></>;
}

function Checklist({h,habits,date}:{h:AccountHandle;habits:string[];date:string}){
  const key="routine-completed", stamp=date+"|"+JSON.stringify(habits).split("").reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,1);
  const [flags,change]=useState<boolean[]>(()=>{
    const value=readAccountItem(h,key)??"";
    return habits.map((_,i)=>value.startsWith(stamp+":")&&value[stamp.length+1+i]==="1");
  });
  const [saved,keep]=useState(true);
  return <section className="rw-panel"><h2>Today’s checklist</h2>
    <p>{flags.filter(Boolean).length} of {flags.length} · {saved?"On this device":"This visit only"}</p>
    {habits.map((x,i)=><label key={i} className="rw-check">
      <input type="checkbox" checked={flags[i]} onChange={()=>{
        const next=flags.map((v,j)=>i===j?!v:v);
        keep(writeAccountItem(h,key,stamp+":"+next.map(Number).join("")));change(next);
      }}/>{x}
    </label>)}
  </section>;
}
