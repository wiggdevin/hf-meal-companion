import { describe, expect, it } from "vitest";
import { emptySnapshot, snapshotSchema } from "@/lib/health-week/schema";
import { editWorkout, workoutCalendar, workoutEdit, workoutOnDate } from "@/lib/health-week/workout-edits";
import { answer } from "@/lib/health-week/answers";
import { routineContext } from "@/lib/health-week/dialogue";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { buildProgramFromTemplate } from "@/lib/training/program-builder";
import { adjustedPlans, routineCue, type RoutineDay } from "@/lib/training/routine-day";
import { cardioPlan } from "@/lib/training/cardio-plan";

const today = "2027-03-10", start = "2027-03-08", tomorrow = "2027-03-11";
const s = emptySnapshot(start), r = recoveryWeek([],today);
const plan = () => buildProgramFromTemplate("strength-foundation", { today:start, weekdays:[2,4],days:2 });

describe("one calendar in Coach, Routine and Train", () => {
  it("uses native weekly targets and exercises, including a renamed and edited Builder day", () => {
    const p=plan(), slot=p.days[0];
    slot.name="Edited";
    p.once=[{date:today,exercises:["Row","Goblet squat"]}];
    const day=workoutOnDate(s,today,p)!;
    expect(day.exercises.map(e=>e.name)).toEqual(["Row","Goblet squat"]);
    expect(day.exercises[0]).toMatchObject({sets:3,low:6,high:8});
    expect(answer("today's workout",s,today,r,[],p)).toContain("6–8 / 6–8 / 6–8");
    expect(routineContext(s,today,r,[],p).days[0]).toMatchObject({name:"Edited",exercises:["Row","Goblet squat"]});
    expect(workoutOnDate(s,"2027-03-17",p)!.exercises[0]).toMatchObject({low:8,high:10});
  });

  it("persists a reduction, swap and move, leaving the base program and all other weeks untouched", () => {
    const p=plan(), original=JSON.stringify(p);
    p.once=[{date:today,exercises:["Row","Goblet squat"]}];
    const fewer=editWorkout(s,{kind:"target",exercise:"  ROW ",date:today,sets:2,reps:5},today,p);
    const swap=editWorkout(fewer,{kind:"swap",exercise:"Goblet squat",date:today,replacement:"Glute bridge"},today,p);
    const moved=editWorkout(swap,{kind:"move",date:today,to:tomorrow},today,p);
    const after=workoutCalendar(snapshotSchema.parse(moved),p), day=after.on(tomorrow)!;
    expect(after.on(today)?.kind).toBe("rest");
    expect(day.exercises[0]).toMatchObject({name:"Row",sets:2,low:5,high:5});
    expect(day.exercises[1]).toMatchObject({name:"Glute bridge",holdLoad:true});
    expect(workoutOnDate(moved,"2027-03-17",p)).toEqual(workoutOnDate(s,"2027-03-17",p));
    expect(workoutOnDate(swap,today,p)).toMatchObject({kind:"lift"});
    expect(workoutOnDate(fewer,today,p)?.exercises[1].name).toBe("Goblet squat");
    expect(workoutOnDate(moved,today,{...p,id:"another"})?.kind).toBe("lift");
    const data:RoutineDay={date:tomorrow,start,program:after.program,changes:after.changes,day,
      summary:"",readings:[],recovery:"normal",mode:"usual"};
    const train=adjustedPlans({today:tomorrow,program:p,slots:[],schedule:null,endurance:[],runs:[],trained:[],knownFrom:null},data);
    expect(train.slots.find(x=>x.date===tomorrow)?.day.exercises).toEqual(["Row","Glute bridge"]);
    expect(train.slots.find(x=>x.date===today)).toBeUndefined();
    expect(routineCue(p,tomorrow,data,[])?.targets[0].plan.count).toBe(2);
    expect(JSON.stringify({...p,once:undefined})).toEqual(original);
  });

  it("rejects unknown changes, increases, collisions and stale day signatures",()=>{
    const p=plan(), exercise=p.days[0].exercises[0];
    expect(workoutEdit.safeParse({kind:"target",date:today,exercise}).success).toBe(false);
    expect(workoutEdit.safeParse({kind:"target",date:today,exercise,sets:1,load:65}).success).toBe(false);
    expect(()=>editWorkout(s,{kind:"target",date:today,exercise,sets:4},today,p)).toThrow();
    expect(()=>editWorkout(s,{kind:"target",date:today,exercise,reps:9},today,p)).toThrow();
    expect(()=>editWorkout(s,{kind:"move",date:today,to:"2027-03-12"},today,p)).toThrow();
    expect(()=>editWorkout(s,{kind:"move",date:today,to:start},today,p)).toThrow();
    expect(()=>editWorkout(s,{kind:"swap",date:today,exercise,replacement:"Unrecognized"},today,p)).toThrow();
    const adjusted=editWorkout(s,{kind:"duration",date:today,minutes:12},today,p);
    expect(workoutOnDate(adjusted,today,p)?.minutes).toBe(12);
    p.days[0].exercises.reverse();
    expect(workoutOnDate(adjusted,today,p)?.minutes).toBeGreaterThan(12);
  });

  it("uses a concrete effort and duration for recovery, chat and date edits without double scaling",()=>{
    const p=buildProgramFromTemplate("hybrid-run-lift",{today:start,weekdays:[0,2,4,6],days:4});
    const twenty=editWorkout(s,{kind:"duration",date:today,minutes:20},today,p);
    const easy=editWorkout(twenty,{kind:"mode",mode:"easy"},today,p);
    expect(workoutOnDate(easy,today,p)).toMatchObject({kind:"cardio",minutes:20});
    expect(answer("today's workout",easy,today,r,[],p)).toContain("15 min · Very easy pace.");
    expect(routineContext(easy,today,{...r,status:"ease"},[],p).days[0]).toMatchObject({minutes:10});
    expect(cardioPlan(35,"hold").minutes).toBe(26);
    expect(cardioPlan(35,"ease","short").minutes).toBe(17);
    expect(cardioPlan(35,"normal","rest").minutes).toBe(0);
    expect(cardioPlan(35,"normal").intensity).toMatch(/conversational/);
  });
});

it("keeps custom target counts and limits swaps that would increase difficulty or add a side",()=>{
  const p=plan(),day=p.days[0];
  const name="Glute bridge", target={name,sets:4,low:6,high:8,unit:"reps" as const};
  day.exercises=[name];
  day.guide={mode:"lift",sets:4,reps:"6–8",targets:[target],restSeconds:90,rpe:"7"};
  expect(workoutOnDate(s,today,p)?.exercises[0]).toMatchObject({sets:4,weekly:true});
  for(const replacement of ["Single-leg glute bridge","Dumbbell glute bridge","Split squat"]) {
    expect(()=>editWorkout(s,{kind:"swap",exercise:name,date:today,replacement},today,p)).toThrow(/simpler/);
  }
  p.origin="health-routine";
  p.sourceTitle="Renamed custom program";
  expect(workoutOnDate(s,today,p)?.exercises[0]).toMatchObject({sets:2});
});
