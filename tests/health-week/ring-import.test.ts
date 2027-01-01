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
