// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { watchOuraVisits } from "@/lib/oura/visit";
import { fetchDaily, readCachedDaily } from "@/lib/health-client";
import { emptyDay } from "@/lib/health/daily";

let stop: (()=>void) | undefined;
afterEach(()=>{stop?.();unbindAccount();vi.unstubAllGlobals();localStorage.clear();});
const ready=()=>{ const h=bindAccount(crypto.randomUUID()); markAccountReady(h); return h; };

it("checks the signed-in connection and throttles concurrent and successive visits",async()=>{
  const fetchFn=vi.fn(async (url:string)=>Response.json(url.endsWith("ouraLinked=1")?{linked:true}:
    {counts:{inserted:2,updated:0,skipped:0},partial:false,nights:[]}));
  vi.stubGlobal("fetch",fetchFn);
  stop=watchOuraVisits();
  expect(fetchFn).not.toHaveBeenCalled();
  ready();
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(()=>expect(fetchFn).toHaveBeenCalledTimes(2));
  expect(fetchFn.mock.calls[1][0]).toBe("/api/health/oura/sync");
  stop();
  stop=watchOuraVisits();
  document.dispatchEvent(new Event("visibilitychange"));
  await Promise.resolve();
  expect(fetchFn).toHaveBeenCalledTimes(2);
});
it("does not sync an unlinked account or continue after a switch", async()=>{
  let resolve!: (r:Response)=>void;
  const fetchFn=vi.fn().mockImplementationOnce(()=>new Promise<Response>(r=>{ resolve=r; }))
    .mockImplementation(async()=>Response.json({linked:false}));
  vi.stubGlobal("fetch",fetchFn);
  ready();stop=watchOuraVisits();
  ready();resolve(Response.json({linked:true}));
  await vi.waitFor(()=>expect(fetchFn).toHaveBeenCalledTimes(2));
  expect(fetchFn.mock.calls.map(c=>c[0])).toEqual(["/api/health/daily?ouraLinked=1","/api/health/daily?ouraLinked=1"]);
});
it("shows live and imported readings together in Body without putting private details in the chart cache", async()=>{
  const h=ready(), date="2027-03-12";
  const fetchImpl=vi.fn(async ()=>Response.json({
    days:[{...emptyDay(date),steps:4400,detail:{tempDelta:0.5}}],sources:[],
    savedReadings:[{date,source:"oura_json",steps:123,hrv:52,pulse:50,readiness:75,sleep:450,detail:{deep:75}}],
  }));
  const res=await fetchDaily(h,date,date,{body:true,fetchImpl});
  expect(res.response?.days[0]).toMatchObject({steps:4400,morning:{minutes:450,hrv:52},detail:{tempDelta:0.5,deep:75}});
  expect(JSON.stringify(readCachedDaily(h))).not.toMatch(/oura_json|deep|tempDelta|savedReadings|morning/);
  expect(readCachedDaily(h)?.response.days[0].steps).toBe(4400);
});
