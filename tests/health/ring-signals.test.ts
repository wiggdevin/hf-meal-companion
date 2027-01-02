import { afterEach, expect, it, vi } from "vitest";
import { mergedDays } from "@/lib/server/health-daily";
import { stubSelect } from "./_daily_harness";
import { ringNights } from "@/lib/oura/details";
import { healthIngestSampleSchema, healthKitIngestSampleSchema } from "@/lib/health/contract";
import { ringSamples, signalTypes } from "@/lib/health/ring-signals";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { combineNights } from "@/lib/health/combine-nights";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { readRecoveryWeek, readSavedNights } from "@/lib/server/recovery-week";
import { listManualSleep } from "@/lib/server/workouts";
import type { Night } from "@/lib/health-week/schema";

vi.mock("@/lib/server/workouts", () => ({ listManualSleep: vi.fn(async () => []) }));
const day = "2027-03-14";
const base: Night = {date:day, source:"oura_sync", hrv:60, pulse:52, readiness:80, sleep:450};
const sampleDay = (offset:number, patch: Partial<Night>={}) => ({
  ...base, date:addDays(day,offset), detail:{deep:90,rem:90,light:270},...patch,
});
const workout = {day, id:"private-id",start_datetime:day+"T09:00:00-04:00",end_datetime:day+"T09:30:00-04:00",calories:210,location:"private"};
afterEach(()=>vi.unstubAllEnvs());

it("round-trips a local wake and other collections with unique sample keys and no extra activity", async()=>{
  const nights = ringNights({
    sleep:[{day:"2027-03-13",type:"long_sleep",bedtime_end:"2027-03-14T11:00:00Z",
      total_sleep_duration:27000,deep_sleep_duration:4200,rem_sleep_duration:6000,light_sleep_duration:16800,
      awake_time:1800,efficiency:94,average_breath:14.2}],
    activity:[{day,steps:7000,active_calories:400,score:82}], readiness:[{day,temperature_deviation:-0.1}],
    scores:[{day,score:84}],oxygen:[{day,spo2_percentage:{average:96.4}}],
    stress:[{day,stress_high:5400,recovery_high:0,day_summary:"stressful"}],resilience:[{day,level:"solid"}],
    workouts:[workout,workout,{...workout,id:"another",calories:100}],
  },"2027-03-13",day,"America/New_York");
  const samples = ringSamples(nights);
  expect(new Set(samples.map(s => s.vendor_sample_id)).size).toBe(17);
  expect(JSON.stringify(samples)).not.toMatch(/private|another/);
  const client = stubSelect(samples.map((s,i)=>({...s,id:String(i),health_sources:{kind:"oura"}})));
  const [before,today] = await mergedDays(client,"a","2027-03-13",day);
  expect(before.detail).toBeUndefined();
  expect(today).toMatchObject({steps:null,active_kcal:null,detail:{
    sleepScore:84,activityScore:82,spo2:96.4,tempDelta:-0.1,respiratoryRate:14.2,deep:70,light:280,rem:100,
    awake:30,efficiency:94,stressHigh:90,recoveryHigh:0,stressSummary:"stressful",resilience:"solid",
    workoutMinutes:60,workoutCount:2,workoutCalories:310,
  }});
  vi.stubEnv("HEALTH_INGEST_ENABLED","1");
  const server = await readRecoveryWeek(client,"a",day,"America/New_York",[base]);
  expect(server.summary).toMatch(/daytime stress/i);
  expect(server.detail).toEqual(today.detail);
  expect(listManualSleep).toHaveBeenCalledWith(client,"a",expect.any(String),expect.any(String));
});

it("reads only the authenticated user's nights, including imported-only days", async()=>{
  const query = { select:vi.fn().mockReturnThis(), eq:vi.fn().mockReturnThis(), maybeSingle:vi.fn().mockResolvedValue({data:{nights:[base]}}) };
  const client = {from:vi.fn(()=>query)};
  vi.stubEnv("HEALTH_INGEST_ENABLED","0");
  const server = await readRecoveryWeek(client as never,"owner",day,"UTC");
  expect(server.sleep).toBe(450);
  expect(query.select).toHaveBeenCalledWith("nights:snapshot->nights");
  expect(query.eq).toHaveBeenCalledWith("user_id","owner");
  query.maybeSingle.mockResolvedValue({error:{message:"not available"}});
  await expect(readSavedNights(client as never,"owner")).rejects.toThrow(/mornings/);
});

it("holds on extra signals without counting them together as independent causes to rest",()=>{
  const read=(...nights:Night[])=>recoveryWeek(combineNights([],nights),day);
  expect(read({...base,detail:{tempDelta:0.49,sleepScore:70}}).status).toBe("normal");
  expect(read({...base,detail:{tempDelta:0.5}}).status).toBe("hold");
  expect(read({...base,detail:{sleepScore:69}}).status).toBe("hold");
  const recent=sampleDay(-1,{detail:{stressSummary:"stressful"}});
  expect(read(base,recent).summary).toMatch(/stress yesterday/);
  expect(read(base, sampleDay(-2,{detail:recent.detail})).status).toBe("normal");
  expect(read({...base,detail:{tempDelta:0.6,sleepScore:59,stressSummary:"stressful"}}).status).toBe("hold");
  expect(read({...base,readiness:59,detail:{tempDelta:0.5}}).status).toBe("ease");
  expect(read({...base,detail:{spo2:90,workoutMinutes:120,resilience:"limited"}}).status).toBe("normal");
});

it("needs complete same-source stage readings for at least seven earlier nights",()=>{
  const history=Array.from({length:7},(_,i)=>sampleDay(-1-i));
  const latest=sampleDay(0,{detail:{deep:40,rem:50,light:360}});
  const read=(...nights:Night[])=>recoveryWeek(combineNights([],nights),day);
  expect(read(...history,latest)).toMatchObject({status:"hold",stages:{baseline:0.4,count:7,share:0.2}});
  expect(read(...history.slice(1),latest).status).toBe("normal");
  expect(read(...history,{...latest,source:"manual"}).status).toBe("normal");
  expect(read(...history,{...latest,detail:{deep:40,rem:50}}).status).toBe("normal");
  expect(read(...history,{...latest,detail:{deep:40,rem:50,light:200}}).status).toBe("normal");
});

it("filters canonical readings without extending phone upload permissions", async () => {
  const samples = ringSamples([{ ...base, detail: { deep: 80, sleepScore: 91, tempDelta: -0.25, stressSummary: "normal" } }]);
  const client = stubSelect(samples.map((s, i) => ({ ...s, id: String(i), health_sources: { kind: "oura" } })));
  const [read] = await mergedDays(client, "owner", day, day, ["sleep_deep", "temperature_deviation", "stress_summary"]);
  expect(read.detail).toEqual({ deep: 80, tempDelta: -0.25, stressSummary: "normal" });
  const valid = { ...samples[0], type: "step_count", unit: "count" };
  for (const schema of [healthIngestSampleSchema, healthKitIngestSampleSchema]) {
    expect(schema.safeParse(valid).success).toBe(true);
    for (const [type] of Object.values(signalTypes)) {
      expect(schema.safeParse({ ...valid, type }).success).toBe(false);
    }
  }
  for (const sample of samples) {
    expect(healthIngestSampleSchema.safeParse(sample).success).toBe(false);
    expect(healthKitIngestSampleSchema.safeParse(sample).success).toBe(false);
  }
});
