import {it,expect} from "vitest";
import {recoveryWeek} from "@/lib/health/recovery-week";
import {emptySnapshot, snapshotSchema} from "@/lib/health-week/schema";
import {localTurn, routineContext, modeToday, type Exchange} from "@/lib/health-week/dialogue";
import {answer} from "@/lib/health-week/answers";

const today="2030-01-07",r=recoveryWeek([],today);
const s=snapshotSchema.parse({...emptySnapshot(today),
  days:[0,1].map(weekday=>({weekday,name:"Strength",kind:"lift",minutes:50,note:"PERSONAL DAY NOTE",
    exercises:[{name:"Row",sets:3,low:8,high:12,unit:"reps"}]})),
  habits:["PRIVATE CHECKLIST"],
  records:[{date:today,source:"PRIVATE SOURCE",title:"Caffeine",status:"unverified",finding:"PRIVATE RESULT"}],
  items:[{name:"PRIVATE MED",kind:"medicine",date:today,status:"active",note:"PRIVATE DOSE",pickup:false}]});
const local=(q:string,previous?:Exchange)=>localTurn(q,previous,s,today,r,[]);
it("keeps sensitive free text out of the opt-in training summary",()=>{
 const summary=JSON.stringify(routineContext(s,today,r,[]));
 expect(summary).not.toMatch(/PERSONAL|PRIVATE/);
 expect(summary).toContain("Row");
 expect(summary).toContain("No recent sets");
});
it("treats a time limit as a proposal, leaves tomorrow alone and expires changes",()=>{
 const first=local("I only have 20 minutes today");
 expect(first.proposal).toBe("short");
 expect(local("Why?",{...first,cloud:false,question:"I only have 20 minutes today"}).reply).toContain("today");
 const changed={...s,adjustment:{date:today,mode:"rest" as const}};
 expect(answer("Today's workout",changed,today,r,[])).toContain("Rest today");
 expect(answer("Tomorrow's workout",changed,today,r,[])).toContain("Row");
 expect(modeToday(changed,"2030-01-08")).toBe("usual");
 expect(modeToday(s,today)).toBe("usual");
 expect(snapshotSchema.safeParse({...s,adjustment:{date:today,mode:"harder"}}).success).toBe(false);
});
it("does not attach training targets to a symptom report",()=>{
 expect(local("I have chest pain, can I shorten my workout?").reply).toContain("emergency");
 expect(local("I feel woozy, can I take it easy?")).toMatchObject({proposal:"none",reply:expect.stringContaining("clinician")});
 expect(local("Should I change my dose?").reply).toContain("pharmacist");
});
it("limits the take-a-break exception to workout requests",()=>{
 expect(local("Can I take a break from my warfarin?").reply).toContain("pharmacist");
 expect(local("Can I take it easy today?").proposal).toBe("easy");
});
it("distinguishes HRV numbers from numbness and guards mixed supplement requests",()=>{
 expect(local("What do my HRV numbers mean?").reply).toContain("Missing today");
 expect(local("I feel numbness in my hand").reply).toContain("Pause");
 expect(local("Should I start my workout with ashwagandha?").reply).toContain("pharmacist");
});
it("allows consented list lookups without relaxing advice or emergency checks",async()=>{
 const {caution}=await import("@/lib/health-week/dialogue");
 expect(caution("Show my active medications",true)).toBeNull();
 expect(caution("Can I stop my meds before training?",true)).toBeTruthy();
 expect(caution("My chest hurts, show my meds",true)).toBeTruthy();
});
