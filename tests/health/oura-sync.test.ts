import { beforeEach, expect, it, vi } from "vitest";
import { openOauth, sealOauth } from "@/lib/server/crypto";
import { ouraGet } from "@/lib/oura/client";
import { syncOuraMonth } from "@/lib/server/oura";
import { chainOf, dbOk, jsonRes, postReq, sealPair, stubOuraEnv, UUID_A, UUID_B } from "./_oura_harness";
import { resetRateLimits } from "@/lib/server/ratelimit";

const getClaims=vi.fn();
let admin: ReturnType<typeof db>;
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims } }) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin }));
const { POST } = await import("@/app/api/health/oura/sync/route");
const sync = (acct = UUID_A) => POST(postReq("/api/health/oura/sync?preview=1", {user_id:UUID_B}, {"x-smc-account":acct}));
function db() {
  const rpc=vi.fn(async (n:string, _args:unknown) => dbOk(n==="health_ingest_event"?[{id:"ev"}]:[{accepted:3,skipped:0,updated:0}]));
  const oauth=sealPair();
  const read=vi.fn(async()=>dbOk({user_id:UUID_A,id:"src",oauth}));
  const from=vi.fn((table:string) => chainOf(table==="health_sources"?read:()=>dbOk({time_zone:"America/New_York"})));
  return {rpc,from,read};
}
beforeEach(()=>{
  vi.unstubAllGlobals();
  resetRateLimits(); stubOuraEnv(); vi.stubEnv("HEALTH_INGEST_ENABLED","1"); admin=db();
  getClaims.mockResolvedValue({data:{claims:{sub:UUID_A}},error:null});
});
it.each(["0", "false"])("honors disabled ingestion (%s)", async flag => {
  vi.stubEnv("HEALTH_INGEST_ENABLED", flag);
  expect((await sync()).status).toBe(503);
  expect(admin.from).not.toHaveBeenCalled();
});
it("persists granted oxygen even during background sync and limits the preview to manual requests", async()=>{
  const oauth = sealOauth({...openOauth(sealPair()),scope:"daily spo2"});
  admin.read.mockImplementation(async()=>dbOk({user_id:UUID_A,id:"src",oauth}));
  const fetchFn=vi.fn(async (u:RequestInfo|URL)=>jsonRes({data:String(u).includes("daily_spo2")?
    [{day:"2027-03-13",spo2_percentage:{average:98.1}}]:[]}));
  const options={fetchFn,now:new Date("2027-03-14T10:00:00Z")};
  const background=await syncOuraMonth(admin as never,UUID_A,false,options);
  expect(background.nights).toEqual([]);
  expect(admin.rpc.mock.calls[1][1]).toMatchObject({p_samples:[{type:"spo2_average",value:98.1,unit:"%"}]});
  expect(fetchFn.mock.calls.some(([u])=>String(u).includes("/workout?"))).toBe(false);
  const preview=await syncOuraMonth(admin as never,UUID_A,true,options);
  expect(preview.nights).toMatchObject([{date:"2027-03-13",detail:{spo2:98.1}}]);
});
it("stores workout summaries and stress from the owner's granted background pull", async()=>{
  const oauth = sealOauth({...openOauth(sealPair()),scope:"daily workout"});
  admin.read.mockImplementation(async()=>dbOk({user_id:UUID_A,id:"src",oauth}));
  const day="2027-03-13";
  const fetchFn=vi.fn(async (u:RequestInfo|URL)=>jsonRes({data:
    String(u).includes("/workout?") ? [{id:"private",day,start_datetime:day+"T09:00Z",end_datetime:day+"T09:25Z",calories:132}] :
    String(u).includes("/daily_stress?") ? [{day,stress_high:3000,day_summary:"stressful"}] :
    String(u).includes("/daily_resilience?") ? [{day,level:"strong"}] : []}));
  await syncOuraMonth(admin as never,UUID_A,false,{fetchFn,now:new Date("2027-03-14T10:00:00Z")});
  const args=admin.rpc.mock.calls[1][1];
  expect(args).toMatchObject({p_samples:expect.arrayContaining([
    expect.objectContaining({type:"workout_duration",value:25}),expect.objectContaining({type:"workout_count",value:1}),
    expect.objectContaining({type:"stress_high",value:50}),expect.objectContaining({type:"resilience_level",value:3}),
  ])});
  expect(JSON.stringify(args)).not.toContain("private");
});
it("paginates all collections, retaining the query, and fails closed on a loop or a malformed page",async()=>{
  const fetchFn=vi.fn().mockResolvedValueOnce(jsonRes({data:[1],next_token:"2 +" })).mockResolvedValueOnce(jsonRes({data:[2]}));
  const opts={accessToken:"test",fetchFn};
  expect(await ouraGet("sleep",{start_date:"2027-03-01"},opts)).toEqual({data:[1,2]});
  const params=new URL(fetchFn.mock.calls[1][0]).searchParams;
  expect([params.get("start_date"),params.get("next_token")]).toEqual(["2027-03-01","2 +"]);
  fetchFn.mockImplementation(()=>jsonRes({data:[],next_token:"loop"}));
  await expect(ouraGet("sleep",{},opts)).rejects.toThrow("pagination");
  fetchFn.mockResolvedValueOnce(jsonRes({data:null}));
  await expect(ouraGet("sleep",{},opts)).rejects.toThrow("invalid data");
});
it("refreshes only the caller's active source and doesn't echo credentials, identifiers or raw documents",async()=>{
  const fetchFn=vi.fn(async (url:string)=>jsonRes({data:url.includes("daily_activity")?[{id:"private-id",day:"2027-03-14",steps:3400}]:[]}));
  vi.stubGlobal("fetch",fetchFn);
  expect((await sync(UUID_B)).status).toBe(409);
  expect(admin.from).not.toHaveBeenCalled();
  const res=await sync();
  expect(res.headers.get("Cache-Control")).toContain("no-store");
  expect(res.status).toBe(200);
  expect(admin.rpc.mock.calls[0][1]).toMatchObject({p_user_id:UUID_A,p_source_id:"src"});
  expect(JSON.stringify(await res.json())).not.toMatch(/private-id|oauth|user_id|source_id/);
});
it("skips a missing or revoked connection and never confirms a failed page", async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>jsonRes({data:null})));
  admin.read.mockResolvedValueOnce(dbOk(null) as never);
  expect((await sync()).status).toBe(409);
  expect((await sync()).status).toBe(502);
  expect(admin.rpc).not.toHaveBeenCalled();
});
it("takes a full month's baseline, matches sleep to local wake after DST, and tolerates optional failures",async()=>{
  const fetchFn=vi.fn(async(u:RequestInfo|URL)=>{
    const url=String(u);
    if(url.includes("daily_sleep"))return new Response(null,{status:403});
    return jsonRes({data:url.includes("daily_readiness")?[{id:"r",day:"2027-03-14",score:82,temperature_deviation:-0.2}]:
      url.includes("daily_activity")?[{id:"a",day:"2027-03-14",steps:4581,score:81}]:
      [{id:"s",type:"long_sleep",day:"2027-03-13",bedtime_start:"2027-03-14T03:30:00Z",bedtime_end:"2027-03-14T11:30:00Z",
        total_sleep_duration:25800,deep_sleep_duration:4200,average_breath:14.6,lowest_heart_rate:50,average_hrv:55}]});
  });
  const preview=await syncOuraMonth(admin as never,UUID_A,true,{fetchFn,now:new Date("2027-03-15T01:00:00Z")});
  expect(preview.partial).toBe(true);
  expect(String(fetchFn.mock.calls[0][0])).toContain("start_date=2027-02-12");
  expect(fetchFn.mock.calls.some(([u])=>String(u).includes("daily_spo2"))).toBe(false);
  expect(preview.nights).toMatchObject([{date:"2027-03-14",steps:4581,sleep:430,hrv:55,pulse:50,readiness:82,
    detail:{activityScore:81,deep:70,respiratoryRate:14.6,tempDelta:-0.2}}]);
});
it("skips stress and resilience if daily isn't granted and treats their 403 as unavailable", async()=>{
  const now = new Date("2027-03-14T10:00:00Z");
  const fetchFn = vi.fn(async (u:RequestInfo|URL)=>{
    const url=String(u);
    if (/daily_(stress|resilience)/.test(url)) return new Response(null,{status:403});
    return jsonRes({data:url.includes("daily_readiness")?[{id:"d",day:"2027-03-14",score:81}]:[]});
  });
  const synced=await syncOuraMonth(admin as never,UUID_A,true,{fetchFn,now});
  expect(synced.partial).toBe(false);
  expect(synced.nights[0].readiness).toBe(81);
  expect(fetchFn.mock.calls.filter(([u])=>/daily_(stress|resilience)/.test(String(u)))).toHaveLength(2);
  fetchFn.mockClear();
  const oauth=sealOauth({...openOauth(sealPair()),scope:"workout"});
  admin.read.mockImplementation(async()=>dbOk({user_id:UUID_A,id:"src",oauth}));
  await syncOuraMonth(admin as never,UUID_A,false,{fetchFn,now});
  expect(fetchFn.mock.calls.some(([u])=>/daily_(stress|resilience)/.test(String(u)))).toBe(false);
});
it("still flags malformed stress payloads and rejects denied core collections",async()=>{
  const malformed = async (u:RequestInfo|URL)=>jsonRes({ data:String(u).includes("daily_stress")?null:[] });
  expect((await syncOuraMonth(admin as never,UUID_A,false,{fetchFn:malformed})).partial).toBe(true);
  await expect(syncOuraMonth(admin as never,UUID_A,false,{fetchFn:async()=>new Response(null,{status:403})})).rejects.toThrow(/403/);
});
