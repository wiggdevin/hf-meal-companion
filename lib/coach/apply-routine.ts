"use client";
import type {CoachAction} from "./actions";
import {isSupplementStep,periodStep} from "./actions/routine-change";
import {applyDayType,undoDayType} from "./apply-day-type";
import type {ApplyContext,ApplyResult,UndoWriteContext,UndoToken} from "./apply-shared";
import {accountFetch,accountHandle,accountJson,assertCurrent} from "@/lib/device/account";
import {readRoutine,writeRoutine} from "@/lib/health-week/client";
import {emptySnapshot,type Snapshot} from "@/lib/health-week/schema";
import {replaceItem,stepItem,supplementIndex,type Item,type SupplementStep} from "@/lib/health-week/supplements";
import {activeBlock,editWorkout,workoutOnDate,type WorkoutEdit} from "@/lib/health-week/workout-edits";
import {effortOn} from "@/lib/health-week/temporary";
import {NOT_HERE_YET_REASON} from "./undo-newest";
import {loadStore} from "@/lib/store";
import {parseProgramDoc} from "@/lib/training/active-program";
import {mondayFor,shiftCalendarDay} from "@/lib/today/calendar";
import {dateInZone} from "@/lib/zoned-time";
import {trainingPaused} from "@/lib/health-week/training-pause";

type Change=Extract<CoachAction,{kind:"routine_change"}>;
import type {Before,Fields,FoodDay} from "./routine-receipt";
const facts=({date,status,taken,pickup}:Item):Fields=>({date,status,taken,pickup});
const same=(a:unknown,b:unknown)=>JSON.stringify(a,(_k,v:unknown)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([x],[y])=>x.localeCompare(y))):v)===
  JSON.stringify(b,(_k,v:unknown)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([x],[y])=>x.localeCompare(y))):v);
function edit(a:Change):WorkoutEdit {
  const {step,date}=a;
  switch(step){
    case "easy":case "rest":case "short":case "usual":return {kind:"mode",mode:step};
    case "move":return {kind:step,date,to:a.through!};
    case "target":return {kind:step,date,exercise:a.name!,...(a.firstCount?{sets:a.firstCount}:{}),...(a.secondCount?{reps:a.secondCount}:{})};
    case "duration":return {kind:step,date,minutes:a.firstCount!};
    case "swap":return {kind:step,date,exercise:a.name!,replacement:a.title!};
    default:throw Error("Unsupported workout change.");
  }
}
export function restoreRoutine(s:Snapshot,c:Before):Snapshot {
  const stale=()=>{throw Error("This entry changed after that action. Undo the newer change first.");};
  if(c.type==="item"){
    const i=supplementIndex(s,c.name),item=s.items[i];
    if(same(facts(item),c.before))return s;
    if(!same(facts(item),c.after))return stale();
    return replaceItem(s,i,{...item,...facts({...item,...c.before,taken:c.before.taken})});
  }
  if(c.type==="temporary"){
    if(same(s.temporary,c.before))return s;
    if(!same(s.temporary,c.after))return stale();
    return {...s,temporary:c.before};
  }
  if(c.type==="mode"){
    if(same(s.adjustment,c.before))return s;
    if(!same(s.adjustment,c.after))return stale();
    return {...s,adjustment:c.before};
  }
  const edits=s.workoutEdits??[];
  if(edits.length===c.depth && !edits.some(x=>same(x,c.after)))return s;
  if(edits.length!==c.depth+1||!same(edits.at(-1),c.after))return stale();
  return {...s,workoutEdits:edits.slice(0,-1)};
}

export async function applyRoutine(a:Change,ctx:ApplyContext):Promise<ApplyResult>{
  const h=ctx.account??accountHandle(),today=dateInZone(ctx.now??new Date(),ctx.tz);
  if(!ctx.confirmed||!today||today!==a.issued)return {status:"failed",reason:"Ask for a fresh confirmation today."};
  try {
    const row=await readRoutine(h),s=row.snapshot??emptySnapshot(mondayFor(today));
    let next:Snapshot,change:Before;
    const sync:{date:string;dayAs:"rest"|"training"}[]=[];
    if(isSupplementStep(a.step)){
      const i=supplementIndex(s,a.name!),x=s.items[i];
      const item=stepItem(x,a.step as SupplementStep,today);
      const stateNow=`${x.status}:${x.pickup?1:0}:${x.taken?.includes(today)?1:0}`;
      if(ctx.again&&same(facts(x),facts(item)))throw Error("This change may already be saved. Check Routine before trying again.");
      if(a.date!==today||x.status!==a.expected||(a.expectedState&&stateNow!==a.expectedState))throw Error("Your entry changed. Ask again.");
      change={type:"item",name:x.name,before:facts(x),after:facts(item)};
      next=replaceItem(s,i,item);
    }else{
      if(trainingPaused(h,today)&&a.step!=="rest"&&a.step!=="break")throw Error("Training suggestions are paused. Review Routine before changing this session.");
      const res=await accountFetch(h,"/api/training/plan",{cache:"no-store"});
      if(!res.ok)throw Error("Couldn’t verify your training plan.");
      const {plan}=await accountJson<{plan:{program:unknown;unreadable?:boolean}|null}>(h,res);
      const parsed=plan?.program?parseProgramDoc(JSON.stringify(plan.program)):null;
      if(plan?.unreadable||(plan?.program&&!parsed))throw Error("Check your saved plan first.");
      const program=activeBlock(parsed,today);
      if(periodStep(a.step)){
        if(a.date!==today||!a.firstCount||a.firstCount>28||!a.through||shiftCalendarDay(today,a.firstCount-1)!==a.through)
          throw Error("Check the start and end of this change.");
        if(ctx.again&&s.temporary&&same(s.temporary,{kind:a.step,from:today,through:a.through}))
          throw Error("This change may already be saved. Check Routine before trying again.");
        if(s.temporary && s.temporary.through>=today)throw Error("End the current temporary plan in Routine first.");
        if(!Array.from({length:7},(_,i)=>workoutOnDate(s,shiftCalendarDay(today,i),program)).some(d=>d&&d.kind!=="rest"))
          throw Error("Review your training week first.");
        next={...s,temporary:{kind:a.step,from:today,through:a.through}};
        change={type:"temporary",before:s.temporary,after:next.temporary};
      }else{
      if(s.temporary && a.date<=s.temporary.through && a.date>=s.temporary.from && a.step!=="rest" && a.step!=="usual")
        throw Error("End the temporary plan in Routine before editing that workout.");
      const day=workoutOnDate(s,a.date,program),cmd=edit(a);
      if(!day||day.kind==="rest"||day.name!==a.expected||(cmd.kind==="mode"&&a.date!==today))throw Error("Your workout changed. Please ask again.");
      next=editWorkout(s,cmd,today,program);
      if(cmd.kind==="mode"){
        if(ctx.again&&same(s.adjustment,next.adjustment))throw Error("This change may already be saved. Check Routine before trying again.");
        if(a.expectedState&&(effortOn(s,today)??"usual")!==a.expectedState)throw Error("Your workout changed. Please ask again.");
      }
      change=cmd.kind==="mode"?{type:"mode",before:s.adjustment,after:next.adjustment}:{type:"edit",depth:next.workoutEdits!.length-1,after:next.workoutEdits!.at(-1)!};
      if(!a.keepMeals){
        if(a.step==="rest"||a.step==="move")sync.push({date:a.date,dayAs:"rest"});
        if(a.step==="move")sync.push({date:a.through!,dayAs:"training"});
      }
      }
    }
    await writeRoutine(h,row.rev,next);
    const food:FoodDay[]=[],notices:string[]=[];
    for(const {date,dayAs} of sync){
      assertCurrent(h);
      try {
        const result=await applyDayType({kind:"set_day_type",actionId:a.actionId,flagged:[],dates:[date],dayAs},h);
        if(result.status==="failed")throw Error();
        if(result.token?.kind==="set_day_type")food.push(...result.token.days);
        notices.push(...result.notices??[]);
      }catch{notices.push("Workout saved. Food day did not sync for "+date+". Check Today or undo this change.");}
    }
    return {status:"applied",token:{kind:"routine_change",change,food},notices};
  }catch(e){return {status:"failed",reason:e instanceof Error&&e.name==="Error"?e.message:"Check your current plan before retrying."};}
}
export async function undoRoutine(t:Extract<UndoToken,{kind:"routine_change"}>,ctx?:UndoWriteContext){
  const h=ctx?.account??accountHandle(),row=await readRoutine(h);
  if(!row.snapshot)throw Error("Routine no longer available.");
  const next=restoreRoutine(row.snapshot,t.change);
  const changed=next!==row.snapshot;
  if(ctx?.elsewhere&&changed&&t.food.length){
    const days=loadStore().days;
    if(t.food.every(d=>(days[d.date]?.dayTypeOverride??null)===d.previous))throw Error(NOT_HERE_YET_REASON);
  }
  if(changed)await writeRoutine(h,row.rev,next);
  if(t.food.length){
    const outcome=await undoDayType({kind:"set_day_type",days:t.food},h);
    if(!ctx?.elsewhere&&changed&&outcome?.already)return outcome.note?{note:outcome.note}:undefined;
    return outcome;
  }
  if(!changed)return ctx?.elsewhere?undefined:{already:true as const};
}
