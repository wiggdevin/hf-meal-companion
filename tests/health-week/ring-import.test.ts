import { expect, it } from "vitest";
import { combineNights, importText, withNights } from "@/lib/health-week/import";
import { emptySnapshot } from "@/lib/health-week/schema";
import { recoveryWeek } from "@/lib/health/recovery-week";

const date = "2027-03-14", blank = emptySnapshot(date);
it("joins Oura exports by day without erasing sleep or zeroes and keeps the heart source", () => {
  const sleep = importText("day;type;total_sleep_duration;deep_sleep_duration;light_sleep_duration;rem_sleep_duration;time_in_bed;average_hrv;lowest_heart_rate;average_breath;awake_time;efficiency\n" +
    date + ";long_sleep;26040;4500;15000;6540;29220;44,5;51;14,5;3180;89\n" + date + ";late_nap;600;0;600;0;600;10;53;11;0;100", blank, date);
  const readiness = importText("day,score,temperature_deviation\n" + date + ",72,-0.4",sleep,date,"daily_readiness.csv");
  const activity = importText("date,Steps,Activity Burn,Activity Score\n" + date + ",0,500,88",readiness,date);
  const oxygen = importText("Date,Average SpO2,Average HRV\n" + date + ",98.6%,",activity,date);
  const result = withNights(oxygen,[{date,source:"manual",hrv:null,pulse:54,sleep:null,readiness:null}],date);
  expect(result.nights).toHaveLength(1);
  expect(recoveryWeek(combineNights([],result.nights),date)).toMatchObject({
    sleep:434, readiness:72, steps:0, active:500, inBed:487,
    rhr:{value:54,source:"manual"}, hrv:{value:44.5,source:"oura_csv"},
    detail:{deep:75,light:250,rem:109,awake:53,respiratoryRate:14.5,efficiency:89,tempDelta:-0.4,activityScore:88,spo2:98.6},
  });
});
it("rejects invalid measurements, duplicate dates, SQL-like spreadsheet formulas and ambiguous scores", () => {
  for (const [header,value] of [["spo2","110"],["steps","-5"],["hrv","=40"],["score","80"],["temp_delta","38"]]) {
    expect(()=>importText("day,"+header+"\n"+date+","+value,blank,date)).toThrow();
  }
  expect(()=>importText("day,hrv\n"+date+",60\n"+date+",70",blank,date)).toThrow();
});
it("reads nested oxygen percentages from an Oura daily export",()=>{
  const data=importText('day,spo2_percentage\n'+date+',"{""average"": 97.25}"',blank,date);
  expect(data.nights[0].detail?.spo2).toBe(97.25);
});
it("does not double count overlapping exports or erase live activity",()=>{
  const data=importText("Date,Steps,Active Calories,Readiness Score\n"+date+",2145,180,75",blank,date);
  const second=importText("Date,Steps,Active Calories,Readiness Score\n"+date+",3000,245,40",blank,date);
  const synced=combineNights([],data.nights);
  expect(recoveryWeek(combineNights(synced,second.nights),date)).toMatchObject({steps:2145,active:180,readiness:75});
});
it("merges Oura v2 collection JSON by local wake date without replacing private history or importing identity", async()=>{
  const { importPreview } = await import("@/lib/health-week/import");
  const saved = {...blank,name:"My existing routine",habits:["Walk"]};
  const source = {
    sleep:[{id:"private",day:"2027-03-13",type:"long_sleep",bedtime_end:date+"T06:15:00+09:00",total_sleep_duration:25200,
      average_hrv:56,lowest_heart_rate:50,average_breath:14.25,deep_sleep_duration:4200}],
    daily_sleep:{data:[{day:date,score:86}],next_token:null},daily_activity:[{day:date,steps:5230,score:70}],
    daily_readiness:[{day:date,score:75,temperature_deviation:0.5}],daily_spo2:[{day:date,spo2_percentage:{average:97.5}}],
    daily_stress:[{day:date,stress_high:3600,recovery_high:900,day_summary:"normal"}],
    daily_resilience:[{day:date,level:"solid"}],personal_info:[{id:"private"}],
    workout:[{day:date,start_datetime:date+"T09:00Z",end_datetime:date+"T09:30Z",label:"private",calories:255}],
  };
  const preview=importPreview(JSON.stringify(source),saved,date);
  expect(preview).toMatchObject({full:false,data:{name:"My existing routine",habits:["Walk"],nights:[{
    source:"oura_json",date,hrv:56,pulse:50,steps:5230,sleep:420,readiness:75,
    detail:{deep:70,respiratoryRate:14.25,stressHigh:60,recoveryHigh:15,stressSummary:"normal",resilience:"solid",
      sleepScore:86,activityScore:70,tempDelta:0.5,spo2:97.5,workoutCount:1,workoutMinutes:30,workoutCalories:255},
  }]}});
  expect(JSON.stringify(preview)).not.toContain("private");
  const updated=importPreview(JSON.stringify([{day:date,score:68}]),preview.data,date,"daily_sleep.json");
  expect(updated.data.nights[0]).toMatchObject({hrv:56,detail:{sleepScore:68,deep:70}});
  expect(importPreview(JSON.stringify(updated.data),saved,date).full).toBe(true);
});
it("rejects future dates, paginated fragments, ambiguous score files and invalid oxygen in JSON",()=>{
  for (const data of [[{day:date,score:77}],{daily_sleep:[{day:"2027-03-15",score:90}]},
    {data:[{day:date,steps:543}],next_token:"page2"},{daily_spo2:[{day:date,spo2_percentage:{average:101}}]},
    {personal_info:[{name:"Unsupported"}]}]) {
    expect(()=>importText(JSON.stringify(data),blank,date)).toThrow();
  }
});
it("merges Oura stress, resilience and multiple workout CSV rows into separate energy and time",()=>{
  const stress=importText("day,stress_high,recovery_high,day_summary\n"+date+",1800,1200,stressful",blank,date);
  const resilience=importText("day,level\n"+date+",adequate",stress,date);
  const workouts=importText("day;start_datetime;end_datetime;calories\n"+date+";"+date+"T09:00Z;"+date+"T09:15Z;98,5\n"+
    date+";"+date+"T10:00Z;"+date+"T10:30Z;100",resilience,date);
  expect(workouts.nights[0].detail).toMatchObject({stressHigh:30,recoveryHigh:20,stressSummary:"stressful",resilience:"adequate",
    workoutCount:2,workoutMinutes:45,workoutCalories:198.5});
  expect(workouts.nights[0].active).toBeUndefined();
});
it("matches compact Membership Hub filenames and explicit Oura v2 collection and model keys",()=>{
  const sleep=importText("day,score\n"+date+",77",blank,date,"dailysleep.csv");
  const ready=importText("day,score\n"+date+",82",sleep,date,"dailyreadiness.csv");
  const data=importText("day,score\n"+date+",74",ready,date,"dailyactivity.csv");
  expect(data.nights[0]).toMatchObject({readiness:82,detail:{sleepScore:77,activityScore:74}});
  const value = {
    publicsleepmodel:[{day:date,type:"long_sleep",total_sleep_duration:27000}],
    PublicDailySleep:{data:[{day:date,score:77}],next_token:null},
    PublicDailyActivity:[{day:date,score:74}], PublicDailyReadiness:[{day:date,score:82}],
    DailyResilienceModel:[{day:date,level:"adequate"}], PublicDailyStress:[{day:date,day_summary:"restored"}],
    PublicDailySpO2:[{day:date,spo2_percentage:{average:98}}],
  };
  expect(importText(JSON.stringify(value),blank,date).nights[0]).toMatchObject({sleep:450,readiness:82,
    detail:{sleepScore:77,activityScore:74,resilience:"adequate",stressSummary:"restored",spo2:98}});
  expect(importText(JSON.stringify({PublicModifiedSleepModel:value.publicsleepmodel}),blank,date).nights[0].sleep).toBe(450);
  expect(importText(JSON.stringify([{day:date,score:83}]),blank,date,"publicdailysleep.json").nights[0].detail?.sleepScore).toBe(83);
});
