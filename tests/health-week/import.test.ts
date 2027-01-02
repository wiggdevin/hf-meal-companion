import { expect,it } from "vitest";
import { emptySnapshot } from "@/lib/health-week/schema";
import { combineNights, importText } from "@/lib/health-week/import";
import { answer } from "@/lib/health-week/answers";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { strengthBlock } from "@/lib/health-week/program";
import { trainingPlanSaveSchema } from "@/lib/server/training-plan";

const date="2030-01-07",blank=emptySnapshot(date);
it("reviews quoted CSV records without duplicate results or dose recommendations",()=>{
  const raw='date,source,title,finding\n2030-01-07,Panel,Vitamin C,"Low, recheck"';
  const s=importText(raw,blank,date);
  expect(importText(raw,s,date).records).toHaveLength(1);
  expect(answer("My vitamin results",s,date,recoveryWeek([],date))).toContain("Low, recheck");
  expect(answer("What dose of vitamin C?",s,date,recoveryWeek([],date))).toContain("pharmacist");
  expect(()=>importText("<html>report</html>",blank,date)).toThrow();
});
it("maps ring seconds to wake minutes, preserves absent fields and rejects invalid nights",()=>{
  const raw="date,Total Sleep Duration,Average HRV,Readiness Score\n2030-01-07,18000,31,";
  const s=importText(raw,blank,date);
  const merged=combineNights([],s.nights);
  expect(recoveryWeek(merged,date)).toMatchObject({sleep:300,hrv:{value:31},readiness:null,status:"ease"});
  expect(combineNights(merged,[{...s.nights[0],hrv:99}])).toEqual(merged);
  expect(()=>importText(raw+"155",blank,date)).toThrow();
  expect(()=>importText(raw.replace(date,"2030-01-08"),blank,date)).toThrow();
});
it("copies strength targets alone into the native program, no private notes or records",()=>{
  const days=[1,3].map(weekday=>({name:"Strength",weekday,kind:"lift" as const,minutes:45,note:"Private note",
    exercises:[{name:"Row",sets:3,low:8,high:10,unit:"reps" as const}]}));
  const program=strengthBlock({...blank,days},crypto.randomUUID(),new Date().toISOString());
  expect(program?.schedule.weekdays).toEqual([1,3]);
  expect(JSON.stringify(program)).not.toContain("Private note");
  expect(trainingPlanSaveSchema.parse({baseRev:0,program,week:null}).program).toMatchObject({days:days.map(d=>({guide:{targets:d.exercises}}))});
});
it.each(["I keep fainting when I train","My chest hurts, should I train?","I can’t breathe today"])("preempts workouts for %s",q=>{
  expect(answer(q,blank,date,recoveryWeek([],date))).toContain("emergency");
});
it("retains low readiness alongside synced sleep",()=>{
  const readings=importText("date,readiness\n2030-01-07,40",blank,date);
  const synced=combineNights([],[{source:"manual",date,sleep:440,hrv:40,pulse:55,readiness:null}]);
  expect(recoveryWeek(combineNights(synced,readings.nights),date)).toMatchObject({status:"ease",sleep:440,readiness:40});
});
it("never returns a session from a symptom story or clearance request",()=>{
  const s={...blank,days:[{name:"Example",weekday:0,kind:"rest" as const,note:"Recovery session",minutes:0,exercises:[]}]};
  const r=recoveryWeek([],date);
  expect(answer("My chest feels tight, should I train?",s,date,r)).toContain("emergency");
  expect(answer("Can I work out today with a sore knee?",s,date,r)).not.toContain("Example");
  expect(answer("Today’s workout",s,date,r)).toContain("Example");
  expect(answer("Today’s workout",s,"2030-02-04",r)).not.toContain("Example");
});
it("keeps differing findings on a single date",()=>{
  const entries=importText('date,source,title,finding\n2030-01-07,Lab,T,one\n2030-01-07,Lab,T,two',blank,date);
  expect(entries.records).toHaveLength(2);
});

it.each(["What does my HRV say today?", "How’s my sleep?", "How was my readiness score this morning?", "Show me my Oura data"])("answers %s with recorded signals and no invented baseline", q=>{
  expect(answer(q,blank,date,recoveryWeek([],date))).toContain("Missing today · sleep, HRV, resting pulse, readiness, steps, active energy");
  const s=importText("date,sleep_minutes,hrv,pulse,readiness\n2030-01-07,300,35,55,42",blank,date);
  const result=answer(q,s,date,recoveryWeek(combineNights([],s.nights),date));
  expect(result).toContain("35 ms");
  expect(result).toContain("0 of 7");
  expect(result).toContain("Skip increases");
});
it("distinguishes a finding from a matching item",()=>{
  const s=importText("date,source,title,finding\n2030-01-07,Panel,Vitamin C,Recheck",blank,date);
  s.records.unshift(...["Vitamin A","Vitamin B12","Vitamin D"].map(title=>({...s.records[0],title,finding:"Other"})));
  s.items.push({name:"Vitamin C",status:"planned",kind:"supplement",date,pickup:false,note:"Bring label"});
  const r=recoveryWeek([],date);
  expect(answer("What does my vitamin C report say?",s,date,r)).toContain("Recheck");
  expect(answer("My vitamin C",s,date,r)).toContain("Bring label");
  expect(answer("My vitamin C report",{...s,records:s.records.slice(0,3)},date,r)).toContain("No matching report");
  expect(answer("My vitamin C report",s,date,r)).not.toContain("Other");
  const both=answer("My vitamin D and vitamin C reports",s,date,r);
  expect(both).toContain("Vitamin D");
  expect(both).toContain("Vitamin C");
});
it("uses the set cards' progression and keeps today's evidence out of tomorrow",()=>{
  const start="2029-12-24";
  const s={...blank,start,days:[0,1].map(weekday=>({name:"Upper",weekday,kind:"lift" as const,note:"Warm up",minutes:40,
    exercises:[{name:"Row",sets:2,low:8,high:12,unit:"reps" as const}]}))};
  const set={load:50,reps:12,unit:"lb" as const,side:null,bodyweight:false,rpe:7};
  const history=[start,"2029-12-31"].map(day=>({date:day,kind:"lift" as const,lifts:[{exercise:"Row",sets:[set,set]}]}));
  const r=recoveryWeek(combineNights([],[{date,source:"manual",pulse:null,sleep:450,hrv:null,readiness:80}]),date);
  expect(answer("What's my workout today?",s,date,r,history)).toContain("55 lb");
  expect(answer("Tomorrow's workout",s,date,r,history)).not.toContain("lb");
  const sunday="2030-01-13";
  expect(answer("Monday’s workout",s,sunday,r,history)).toContain("2030-01-14");
  expect(answer("Monday’s workout",s,sunday,r,history)).toBe(answer("Tomorrow’s workout",s,sunday,r,history));
  expect(answer("My pulse",s,date,r)).toContain("Missing today · HRV, resting pulse");
  expect(answer("My weights",s,date,r,"offline")).toContain("Sync");
  expect(answer("sets and reps",s,date,{...r,status:"ease"},history)).not.toContain("lb");
  expect(answer("I feel woozy. What does my HRV say today?",s,date,r,history)).not.toContain(r.summary);
});
