// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { writeAccountItem } from "@/lib/device/account-storage";
import { emptySnapshot } from "@/lib/health-week/schema";
import { editWorkout, type WorkoutEdit } from "@/lib/health-week/workout-edits";
import { keepPlanDate } from "@/lib/training/device-prefs";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { buildProgramFromTemplate, type ProgramDoc } from "@/lib/training/program-builder";
import { h, setUp, button, tap, openTrain, sets, seedSession, signal } from "./_harness";

setUp({ quiet:true });
const start="2027-03-08", date="2027-03-10";
function plan() {
  const p=buildProgramFromTemplate("strength-foundation",{today:start,days:2,weekdays:[2,4]});
  p.name="Renamed";
  p.days[0].name="Custom A";
  p.once=[{date,exercises:["Row","Goblet squat"]}];
  return p;
}

async function open(p:ProgramDoc, sleep:number, ...edits:WorkoutEdit[]){
  writeAccountItem(h,PROGRAM_DOC_KEY,JSON.stringify(p));
  const snapshot=edits.reduce((s,e)=>editWorkout(s,e,date,p),emptySnapshot(start));
  const original=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{
    if(String(url)==="/api/health/routine?training=1") return Response.json({snapshot:edits.length?snapshot:null});
    if(String(url).startsWith("/api/health/daily?")) return Response.json({days:[
      {local_date:date,morning:{minutes:sleep,hrv:58,hrvSource:"oura"},readiness_score:72}],sources:[]});
    return original(url,init);
  };
  await openTrain();
}

it("reads recovery with no imported snapshot, including expanded readings and per-set guidance on an edited date",async()=>{
  await open(plan(),300);
  await screen.findByText(/Under six hours/);
  await tap("Today’s recovery readings");
  expect(await screen.findByText("Heart rate variability")).toBeTruthy();
  await tap("Start Custom A");
  await button("Finish lift");
  expect(await screen.findByText("Set 1 of 2 · 6 reps")).toBeTruthy();
});

it("starts a Builder workout with the actual dated swap and edited targets",async()=>{
  await open(plan(),480,{kind:"swap",date,exercise:"Row",replacement:"Glute bridge"},
    {kind:"target",date,exercise:"Glute bridge",sets:1,reps:4});
  await tap("Start Custom A");
  await button("Finish lift");
  expect((await sets()).map(x=>x.exercise)).toEqual(["Glute bridge","Goblet squat"]);
  expect(await screen.findByText("Set 1 of 1 · 4 reps")).toBeTruthy();
});

it("shows a moved lift on the chosen day and removes its original start action",async()=>{
  await open(plan(),480,{kind:"move",date,to:"2027-03-11"});
  await screen.findByText("Today’s workout was moved.");
  expect(screen.queryByRole("button",{name:"Start Custom A"})).toBeNull();
  const week=within(screen.getByRole("region",{name:"Your week"}));
  expect(week.getByRole("button",{name:/Thu, 11, Custom A, planned/})).toBeTruthy();
});

it("applies the same scaled duration in the hybrid calendar and the running session",async()=>{
  const p=buildProgramFromTemplate("hybrid-run-lift",{today:start,days:4,weekdays:[0,2,4,6]});
  await open(p,480,{kind:"duration",date,minutes:20},{kind:"mode",mode:"short"});
  const card=within(await screen.findByRole("article",{name:"Today, Easy Run"}));
  await card.findByText("10 min");
  fireEvent.click(card.getByRole("button",{name:"Start run"}));
  await button("Finish run");
  expect(screen.getByText(/10 min · Very easy pace/)).toBeTruthy();
});

it.each(["Custom A", "Renamed · Custom A"])("keeps lighter guidance for an incomplete workout started as %s",async title=>{
  await seedSession("lift",()=>[
    {type:"details",baseRev:1,patch:{title}},
    {type:"set_add",setId:crypto.randomUUID(),exercise:"Row"},
  ]);
  await open(plan(),300);
  await screen.findByText(/Under six hours/);
  expect(await screen.findByText("Set 1 of 2 · 6 reps")).toBeTruthy();
});

it("does not transfer today's targets to an unrelated workout with all the same exercises",async()=>{
  await seedSession("lift",()=>[
    {type:"details",baseRev:1,patch:{title:"Something else"}},
    {type:"set_add",setId:crypto.randomUUID(),exercise:"Row"},
    {type:"set_add",setId:crypto.randomUUID(),exercise:"Goblet squat"},
  ]);
  await open(plan(),300);
  await screen.findByText(/Under six hours/);
  expect(screen.queryByText(/Set 1 of 2 ·/)).toBeNull();
  expect(screen.queryByRole("button",{name:"Use these figures"})).toBeNull();
});

it("retains a move in the open calendar when the connection drops and flags unconfirmed edits",async()=>{
  await open(plan(),480,{kind:"move",date,to:"2027-03-11"});
  await screen.findByText("Today’s workout was moved.");
  const online=vi.spyOn(navigator,"onLine","get").mockReturnValue(false);
  try {
    await signal("offline");
    await screen.findByText(/edits or moves may be missing/);
    const week=within(screen.getByRole("region",{name:"Your week"}));
    expect(week.getByRole("button",{name:/Thu, 11, Custom A, planned/})).toBeTruthy();
    expect(screen.queryByRole("button",{name:"Start Custom A"})).toBeNull();
  } finally { online.mockRestore(); }
});

it("checks once for a standalone routine, skips health reads when empty and refreshes after a Coach change",async()=>{
  let daily=0, routine=0;
  const original=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{
    if(String(url)==="/api/health/routine?training=1") {
      routine++;
      return Response.json({snapshot:routine===1 ? null : {...emptySnapshot(start), adjustment:{date, mode:"rest"}}});
    }
    if(String(url).startsWith("/api/health/daily?")) daily++;
    return original(url,init);
  };
  await openTrain();
  await waitFor(()=>expect(routine).toBe(1));
  await act(async()=>{fireEvent.focus(window);window.dispatchEvent(new Event("jados:oura-synced"));});
  expect([routine,daily]).toEqual([1,0]);
  await act(async()=>{window.dispatchEvent(new Event("jados:routine-updated"));});
  await screen.findByText(/Rest today. Your other days/);
  expect(routine).toBe(2);
});

it("does not issue today's load or set advice for the same named workout assigned to a different date",async()=>{
  const {id}=await seedSession("lift",()=>[
    {type:"details",baseRev:1,patch:{title:"Custom A"}},
    {type:"set_add",setId:crypto.randomUUID(),exercise:"Row"},
  ]);
  keepPlanDate(h,id,"2027-03-17");
  await open(plan(),300);
  await screen.findByText(/Under six hours/);
  expect(screen.queryByText(/Set 1 of 2 ·/)).toBeNull();
  expect(screen.getByText(/2 × 8 · rest/)).toBeTruthy();
});
