import { effortOn,temporaryOn } from "@/lib/health-week/temporary";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RoutineSharing } from "@/lib/coach/types";
import { emptySnapshot, snapshotSchema, type Snapshot } from "@/lib/health-week/schema";
import { workoutOnDate,activeBlock } from "@/lib/health-week/workout-edits";
import { parseProgramDoc } from "@/lib/training/active-program";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { readRecoveryWeek } from "./recovery-week";
import { readTrainingPlan } from "./training-plan";

export function sharedFindings(s:Snapshot, question:string) {
  const words=question.toLowerCase().match(/[\p{L}\d]{3,}/gu)??[];
  const score=(title:string)=>words.filter(w=>title.toLowerCase().includes(w)).length;
  const ranked=[...s.records].sort((a,b)=>score(b.title)-score(a.title)||b.date.localeCompare(a.date));
  const disputed=ranked.filter(r=>r.status==="disputed");
  const held=new Set(disputed.map(r=>r.title.toLowerCase()));
  const clear=ranked.filter(r=>!held.has(r.title.toLowerCase()));
  return { disputedCount:disputed.length, disputedTitles:disputed.slice(0,10).map(r=>r.title),
    eligibleCount:clear.length, relevant:clear.slice(0,6).map(({title,finding,status,date})=>({title,finding:finding.slice(0,320),status,date})) };
}

// No raw notes, provider IDs, doses from notes, shopping URLs, uploads or account identifiers.
export async function coachRoutine(client:SupabaseClient,userId:string,today:string,tz:string,question:string,share:RoutineSharing) {
  if(!Object.values(share).some(Boolean))return;
  const {data,error}=await client.from("health_routines").select("snapshot").eq("user_id",userId).maybeSingle();
  if(error)throw Error("Private routine unavailable");
  const s=data?.snapshot?snapshotSchema.parse(data.snapshot):emptySnapshot(today);
  const [plan,recovery]=await Promise.all([
    share.training?readTrainingPlan(client,userId):null,
    share.training?readRecoveryWeek(client,userId,today,tz,s.nights):null,
  ]);
  const parsed=plan?.program?parseProgramDoc(JSON.stringify(plan.program)):null;
  if(plan?.unreadable||(plan?.program&&!parsed))throw Error("Training plan unavailable");
  const program=activeBlock(parsed,today);
  const schedule=share.training?Array.from({length:7},(_,i)=>{
    const date=shiftCalendarDay(today,i),day=workoutOnDate(s,date,program);
    return day?{date,name:day.name,kind:day.kind,minutes:day.minutes,
      exercises:day.exercises.slice(0,12).map(e=>i===0?[e.name,e.sets,e.low,e.high,e.unit]:e.name)}:{date,kind:"unknown"};
  }):undefined;
  return {
    ...(share.training?{schedule,temporary:temporaryOn(s,today),adjustment:effortOn(s,today)??"usual",recovery}:{}),
    ...(share.medicines?{medicines:s.items.filter(i=>i.kind==="medicine"&&i.status==="active").map(i=>i.name)}:{}),
    ...(share.supplements?{supplements:s.items.filter(i=>i.kind==="supplement").map(x=>({
      name:x.name,status:x.status,checked:!!x.taken?.includes(today),pickup:x.pickup
    }))}:{}),
    ...(share.findings?{findings:sharedFindings(s,question)}:{}),
  };
}
