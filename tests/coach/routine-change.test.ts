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

it("keeps meal days untouched when keepMeals is set on rest or move, and undoes cleanly",async()=>{
  const restAction={...(await request("rest")) as Extract<CoachAction,{kind:"routine_change"}>,keepMeals:true as const};
  const undoRest=await confirm(restAction);
  expect(s.adjustment).toEqual({date,mode:"rest"});
  expect(loadStore().days[date]?.dayTypeOverride).toBeUndefined();
  await undoRest();
  expect(s.adjustment).toBeUndefined();
  expect(loadStore().days[date]?.dayTypeOverride).toBeUndefined();

  const moveAction={...(await request("move",{through:nextDate})) as Extract<CoachAction,{kind:"routine_change"}>,keepMeals:true as const};
  const undoMove=await confirm(moveAction);
  expect(workoutOnDate(s,date)?.kind).toBe("rest");
  expect(workoutOnDate(s,nextDate)?.name).toBe("Upper");
  expect(loadStore().days[date]?.dayTypeOverride).toBeUndefined();
  expect(loadStore().days[nextDate]?.dayTypeOverride).toBeUndefined();
  await undoMove();
  expect(workoutOnDate(s,date)?.name).toBe("Upper");
});

it("rejects stale confirmations (wrong day, changed supplement status, changed workout) and supports retry after 409",async()=>{
  const rest=await request("rest");
  const tomorrow=new Date(nextDate+"T08:00:00Z");
  expect(await applyCoachAction(rest,{owner,rules:STAMP,tz:"UTC",now:tomorrow,confirmed:true})).toMatchObject({status:"failed",reason:"Ask for a fresh confirmation today."});

  const active=await request("active",{name:"Sample"});
  s={...s,items:s.items.map(x=>x.name==="Sample"?{...x,status:"stopped"}:x)};
  expect(await run(active)).toMatchObject({status:"failed",reason:"Your entry changed. Ask again."});
  s=start;

  s={...s,days:[{...s.days[0],name:"Lower"}]};
  expect(await run(rest)).toMatchObject({status:"failed",reason:"Your workout changed. Please ask again."});
  s=start;

  // Transient 409 conflict fails once, then retry succeeds cleanly.
  const baseFetch=globalThis.fetch;
  let conflictOnce=true;
  vi.stubGlobal("fetch",vi.fn(async(url:string,init:RequestInit)=>{
    if(conflictOnce && String(url).includes("/api/health/routine") && init.method==="POST"){
      conflictOnce=false;
      return new Response(null,{status:409});
    }
    return baseFetch(url,init);
  }));
  const pickup=await request("pickup",{name:"Sample"});
  expect(await run(pickup)).toMatchObject({status:"failed",reason:"The routine changed elsewhere. Refresh before editing."});
  const retried=await run(pickup);
  expect(retried.status).toBe("applied");
  expect(duePickups(s)).toMatchObject([{name:"Sample"}]);
});

it("reports partial failure when workout saves but food-day sync fails, and undoes the workout cleanly",async()=>{
  const planDayClient=await import("@/lib/plan-day-client");
  const spy=vi.spyOn(planDayClient,"savePlanDay").mockRejectedValueOnce(new Error("storage error"));
  const action=await request("rest");
  const res=await run(action);
  spy.mockRestore();
  expect(res.status).toBe("applied");
  if(res.status!=="applied")throw Error("expected applied");
  expect(res.notices?.some(n=>n.includes("Workout saved. Food day did not sync"))).toBe(true);
  expect(s.adjustment).toEqual({date,mode:"rest"});
  expect(loadStore().days[date]?.dayTypeOverride).toBeUndefined();
  if(res.token){
    await undoCoachAction(action.actionId,res.token,{owner});
    expect(s.adjustment).toBeUndefined();
  }
});

it("supports cross-device undo via server token when another phone has no local receipt",async()=>{
  const syncClient=await import("@/lib/sync/client");
  const syncSpy=vi.spyOn(syncClient,"syncOnce").mockResolvedValue({pull:{hasMore:false,projectionError:null}} as never);
  const action=await request("rest");
  const done=await run(action);
  expect(done.status).toBe("applied");
  // Wait for async startRecording to post token to /api/coach/undo
  await new Promise(r=>setTimeout(r,20));

  // Simulate Phone B BEFORE Phone A's queued meal-day write syncs: Undo must refuse and leave server routine & receipt intact.
  const syncedStore=loadStore();
  localStorage.clear();resetApplyState();
  await resetTestAccount(owner);
  const unsyncedStore=makeReadyStore([F.eggs,F.oats,F.tuna,F.rice,F.banana,F.oliveOil]);
  saveStore({...unsyncedStore,settings:{...unsyncedStore.settings,trainingWeekdays:[1]}});
  await expect(undoCoachAction(action.actionId,null,{owner})).rejects.toThrow(/has not reached this phone yet/i);
  expect(s.adjustment).toEqual({date,mode:"rest"});

  // Once Phone A's meal-day write syncs to Phone B, cross-device Undo restores BOTH routine and meal day.
  saveStore(syncedStore);
  await undoCoachAction(action.actionId,null,{owner});
  expect(s.adjustment).toBeUndefined();
  expect(loadStore().days[date]?.dayTypeOverride).toBeUndefined();
  syncSpy.mockRestore();
});

it("rejects stale same-day effort/pickup changes and protects original undo state on lost-response retry",async()=>{
  // Stale pickup flag change (same status "planned", pickup changed false -> true elsewhere).
  const pickup=await request("pickup",{name:"Sample"});
  s={...s,items:s.items.map(x=>x.name==="Sample"?{...x,pickup:true}:x)};
  expect(await run(pickup)).toMatchObject({status:"failed",reason:"Your entry changed. Ask again."});
  s=start;

  // Stale same-day effort adjustment change (usual -> easy elsewhere).
  const groundedRest=await groundActions(owner,[wire("rest")],rule,{newActionId:()=>crypto.randomUUID(),searchFoods:async()=>[],
    training:{today:date},routine:{schedule:[{date,name:"Upper",kind:"lift"}],adjustment:"usual",supplements:[]}});
  s={...s,adjustment:{date,mode:"easy"}};
  expect(await run(groundedRest.actions[0])).toMatchObject({status:"failed",reason:"Your workout changed. Please ask again."});
  s=start;

  // Lost response after server committed the rest adjustment: retry must NOT record rest as before-state.
  const baseFetch=globalThis.fetch;
  let dropOnce=true;
  vi.stubGlobal("fetch",vi.fn(async(url:string,init:RequestInit)=>{
    const res=await baseFetch(url,init);
    if(dropOnce && String(url).includes("/api/health/routine") && init.method==="POST"){
      dropOnce=false;
      throw new Error("Network connection lost");
    }
    return res;
  }));
  const rest=await request("rest");
  expect((await run(rest)).status).toBe("failed");
  expect(s.adjustment).toEqual({date,mode:"rest"});
  expect(await run(rest)).toMatchObject({status:"failed",reason:/already be saved/i});
});
