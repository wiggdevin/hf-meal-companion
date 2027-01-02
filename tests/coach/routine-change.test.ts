// @vitest-environment jsdom
import "fake-indexeddb/auto";
import {IDBFactory} from "fake-indexeddb";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {coachActionWireSchemaFor,groundActions,type CoachAction} from "@/lib/coach/actions";
import {applyCoachAction,resetApplyState,undoCoachAction} from "@/lib/coach/apply-client";
import {ROUTINE_CHANGED} from "@/lib/health-week/client";
import {duePickups} from "@/lib/health-week/supplements";
import {emptySnapshot,snapshotSchema,type Snapshot} from "@/lib/health-week/schema";
import {workoutOnDate} from "@/lib/health-week/workout-edits";
import {__resetStoreCache,loadStore,saveStore} from "@/lib/store";
import {resetTestAccount} from "@/tests/helpers/account";
import {F} from "@/tests/helpers/meal-foods";
import {makeReadyStore} from "@/tests/today/_fixtures";
import {STAMP} from "./fixtures/rules-stamp";

const date="2030-01-07",nextDate="2030-01-08",owner="ab5583e2-df81-419a-b812-4c306dfcbe74";
const now=new Date(date+"T08:00:00Z");
const rule={avoid_allergens:[],banned_categories:[],avoid_food_ref_ids:[],conditions:[],custom_rules:[],notes:""};
const start=snapshotSchema.parse({...emptySnapshot(date),
  days:[{weekday:0,kind:"lift",name:"Upper",minutes:45,note:"Private",exercises:[{name:"Row",sets:4,low:8,high:10,unit:"reps"}]}],
  items:["medicine","supplement"].map((kind,i)=>({kind,name:i?"Sample":"Prescription",date,status:"planned",pickup:false,note:"Private"}))});
let rev=0,s:Snapshot=start;
beforeEach(async()=>{
  globalThis.indexedDB=new IDBFactory();
  localStorage.clear();__resetStoreCache();resetApplyState();
  await resetTestAccount(owner);
  const store=makeReadyStore([F.eggs,F.oats,F.tuna,F.rice,F.banana,F.oliveOil]);
  saveStore({...store,settings:{...store.settings,trainingWeekdays:[1]}});
  rev=1;s=start;
  const records=new Map();
  vi.stubGlobal("fetch",vi.fn(async (url:string,init:RequestInit)=>{
    if(String(url).includes("/api/coach/undo")){
      if(init.method==="POST"){
        const row=JSON.parse(String(init.body));
        records.set(row.actionId,{...row,undoneAt:row.undone?now.toISOString():null,serverUndoable:false,phoneUndoable:true});
        return Response.json({ok:true});
      }
      const record=records.get(new URL(String(url),"https://example.org").searchParams.get("actionId"));
      return Response.json({undos:record?[record]:[],next:null});
    }
    if(String(url).includes("/api/training/plan"))return Response.json({plan:null});
    if(!String(url).includes("/api/health/routine"))throw Error("Unknown request");
    if(init.method==="POST"){
      const body=JSON.parse(String(init.body));
      if(body.baseRev!==rev)return new Response(null,{status:409});
      s=snapshotSchema.parse(body.snapshot);rev++;
    }
    return Response.json({snapshot:s,rev});
  }));
});
afterEach(()=>vi.unstubAllGlobals());
const wire=(step:string,extra:object={})=>coachActionWireSchemaFor(date).parse({kind:"routine_change",date,stringArgs:[step],...extra});
async function request(step:string,extra:object={}){
  const result=await groundActions(owner,[wire(step,extra)],rule,{newActionId:()=>crypto.randomUUID(),searchFoods:async()=>[],
    training:{today:date},routine:{schedule:[{date,name:"Upper",kind:"lift"}],supplements:s.items.filter(x=>x.kind==="supplement")}});
  return result.actions[0];
}
const run=(action:CoachAction,confirmed=true)=>applyCoachAction(action,{owner,rules:STAMP,tz:"UTC",now,confirmed});
async function confirm(action:CoachAction){
  const done=await run(action);
  if(done.status!=="applied"||!done.token)throw Error(JSON.stringify(done));
  const token=JSON.parse(JSON.stringify(done.token));
  return ()=>undoCoachAction(action.actionId,token,{owner});
}
it("shares supplement adherence and pickups with Shop and restores them without touching medication",async()=>{
  const event=vi.fn();window.addEventListener(ROUTINE_CHANGED,event);
  expect(await request("active",{name:"Prescription"})).toBeUndefined();
  expect(await request("taken",{name:"Sample"})).toBeUndefined();
  const active=await request("active",{name:"Sample"});
  expect((await run(active,false)).status).toBe("failed");expect(rev).toBe(1);
  const restore=await confirm(active);
  const remove=await confirm(await request("pickup",{name:"Sample"}));
  const clear=await confirm(await request("taken",{name:"Sample"}));
  expect(duePickups(s)).toMatchObject([{name:"Sample",taken:[date]}]);
  const reopen=await confirm(await request("stopped",{name:"Sample"}));
  expect(duePickups(s)).toEqual([]);
  await reopen();await clear();await remove();await restore();
  expect(s).toEqual(start);expect(event).toHaveBeenCalledTimes(8);
  window.removeEventListener(ROUTINE_CHANGED,event);
});
it("moves the workout and both dated food overrides together and undoes the original card",async()=>{
  const undo=await confirm(await request("move",{through:nextDate}));
  expect(workoutOnDate(s,date)?.kind).toBe("rest");
  expect(workoutOnDate(s,nextDate)?.name).toBe("Upper");
  expect(loadStore().days[date]?.dayTypeOverride).toBe("rest");
  expect(loadStore().days[nextDate]?.dayTypeOverride).toBe("training-10");
  await undo();
  expect(workoutOnDate(s,date)?.name).toBe("Upper");
  expect(loadStore().days[date]?.dayTypeOverride).toBeUndefined();
  expect(loadStore().days[nextDate]?.dayTypeOverride).toBeUndefined();
});
it("reduces sets and reps from the model wire, then restores them",async()=>{
  const undo=await confirm(await request("target",{name:"Row",numericArgs:[2,6]}));
  expect(workoutOnDate(s,date)?.exercises[0]).toMatchObject({sets:2,low:6,high:6});
  await undo();
  expect(workoutOnDate(s,date)?.exercises).toEqual(start.days[0].exercises);
});

it("confirms and undoes equipment-free travel without replacing the saved program",async()=>{
  const action=await request("away",{numericArgs:[14]});
  expect((await run(action,false)).status).toBe("failed");
  const undo=await confirm(action);
  expect(s.temporary).toEqual({kind:"away",from:date,through:"2030-01-20"});
  expect(workoutOnDate(s,"2030-01-14")?.exercises.every(x=>x.bodyweightOnly&&x.holdLoad)).toBe(true);
  expect(workoutOnDate(s,"2030-01-21")?.exercises[0].name).toBe("Row");
  expect((await run(await request("light",{numericArgs:[7]}))).status).toBe("failed");
  await undo();
  expect(s).toEqual(start);
});
it("matches rest-day guidance within an inclusive break and rejects unbounded periods",async()=>{
  const {foodDay}=await import("@/lib/today/food-day");
  expect(await request("break",{numericArgs:[29]})).toBeUndefined();
  const undo=await confirm(await request("break",{numericArgs:[7]}));
  expect(foodDay(date,s,null,null).expected).toBe("rest");
  expect(foodDay("2030-01-14",s,null,null).expected).toBe("training");
  await undo();
  expect(s).toEqual(start);
});
it("uses a full four weeks at most, and rest overrides a lighter workout",async()=>{
  const {effortOn}=await import("@/lib/health-week/temporary");
  s={...s,adjustment:{date,mode:"easy"}};
  const undo=await confirm(await request("break",{numericArgs:[28]}));
  expect(effortOn(s,date)).toBe("rest");
  expect(effortOn(s,"2030-02-03")).toBe("rest");
  expect(effortOn(s,"2030-02-04")).toBeNull();
  await undo();
  expect(effortOn(s,date)).toBe("easy");
});
