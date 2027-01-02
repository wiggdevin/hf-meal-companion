// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {bindAccount,markAccountReady,unbindAccount} from "@/lib/device/account";
import {emptySnapshot,snapshotSchema,type Snapshot} from "@/lib/health-week/schema";
import {recoveryWeek} from "@/lib/health/recovery-week";
import RoutineChat from "@/components/health-week/RoutineChat";
import {refreshOnVisit} from "@/lib/oura/auto-refresh";

const today="2030-01-07";
const s=snapshotSchema.parse({...emptySnapshot(today),days:[{weekday:0,name:"Upper",kind:"lift",minutes:45,note:"Private note",
  exercises:[{name:"Row",sets:3,low:8,high:10,unit:"reps"}]}],records:[
  {title:"Caffeine",date:today,finding:"Private finding",source:"lab",status:"unverified"},
  {title:"Disagreement",date:today,finding:"No",source:"lab",status:"disputed"}]});
function setup(){
  const h=bindAccount(crypto.randomUUID());markAccountReady(h);
  const save=vi.fn(async (_s:Snapshot)=>true);
  const fetcher=vi.fn(async (_u:string,_i:RequestInit)=>Response.json({reply:"We can make this shorter.",proposal:"short"}));
  vi.stubGlobal("fetch",fetcher);
  const view=render(<RoutineChat h={h} s={s} save={save} r={recoveryWeek([],today)} sessions={[]} today={today}/>);
  return {h,save,fetcher,view};
}
function ask(text:string){
  const field=screen.getByPlaceholderText(/20 minutes today|Ask a follow-up/);
  fireEvent.change(field,{target:{value:text}});
  fireEvent.submit(field.closest("form")!);
}
afterEach(()=>{cleanup();unbindAccount();vi.unstubAllGlobals();});
it("threads AI replies but isolates local lookups, requires a preview and commits only today",async()=>{
  const {fetcher,save}=setup();
  ask("My meds");
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(/Use conversational AI/));
  fireEvent.click(screen.getByLabelText(/Include my training/));
  ask("Can we do this in less time?");
  await screen.findByText("We can make this shorter.");
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText("Sets · 2 → 1")).toBeTruthy();
  expect(fetcher.mock.calls[0][1].body).not.toMatch(/Private note|Private finding|My meds|Caffeine/);
  ask("What if I need a little more time?");
  await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(fetcher.mock.calls[1][1].body)).turns).toEqual([{question:"Can we do this in less time?",reply:"We can make this shorter."}]);
  fireEvent.click(await screen.findByText("Apply for today"));
  expect(save).toHaveBeenCalledWith({...s,adjustment:{date:today,mode:"short"}});
});
it.each([false,true])("keeps a symptom hold across short follow-ups in AI mode %s",async(ai)=>{
  const {fetcher,save}=setup();
  if(ai)fireEvent.click(screen.getByLabelText(/Use conversational AI/));
  ask("My medication is making me vomit");
  expect(screen.getByText(/Pause the workout/)).toBeTruthy();
  ask("Shorter workout");
  expect(screen.queryByText("Apply for today")).toBeNull();
  expect(screen.queryByText("Shorten the session")).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();expect(save).not.toHaveBeenCalled();
});
it("guards against an old response after the user withdraws consent",async()=>{
  const {fetcher}=setup();
  let resolve!:(r:Response)=>void;
  fetcher.mockReturnValueOnce(new Promise<Response>(r=>{resolve=r;}));
  const toggle=screen.getByLabelText(/Use conversational AI/);
  fireEvent.click(toggle);ask("Hello");
  fireEvent.click(toggle);
  resolve(Response.json({reply:"Old answer",proposal:"short"}));
  await new Promise(r=>setTimeout(r,0));
  expect(screen.queryByText("Old answer")).toBeNull();
});
it("limits refresh on visits, never persists raw readings in the cooldown",async()=>{
  const {h,fetcher}=setup();
  fetcher.mockImplementation(async()=>Response.json({counts:{inserted:1,updated:0,skipped:0},nights:[]}));
  const t=Date.parse(today);
  await refreshOnVisit(h,today,t);await refreshOnVisit(h,today,t+300000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await refreshOnVisit(h,today,t+3600001);expect(fetcher).toHaveBeenCalledTimes(2);
  unbindAccount();await refreshOnVisit(h,today,t+7200002);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("keeps the pause, without the question, through a remount and clears it separately",()=>{
 const {view,h,save}=setup();
 ask("My knee hurts");view.unmount();
 render(<RoutineChat h={h} s={s} save={save} r={recoveryWeek([],today)} sessions={[]} today={today}/>);
 expect(screen.queryByText("My knee hurts")).toBeNull();
 expect(screen.queryByText("Shorten the session")).toBeNull();
 vi.stubGlobal("confirm",()=>true);
 fireEvent.click(screen.getByText("Remove today’s pause"));
 expect(screen.getByText("Shorten the session")).toBeTruthy();
});
it("keeps a failed automatic sync conservative across screens until a new pull succeeds",async()=>{
 const {h,fetcher}=setup();
 const {waitingForOura,refreshOura}=await import("@/lib/oura/sync-client");
 fetcher.mockImplementationOnce(async()=>new Response(null,{status:503}));
 expect(await refreshOnVisit(h,today)).toMatch(/unavailable/);
 expect(waitingForOura({...h})).toBe(true);
 fetcher.mockImplementationOnce(async()=>Response.json({counts:{inserted:1,updated:0,skipped:0},nights:[]}));
 await refreshOura(h,true);
 expect(waitingForOura(h)).toBe(false);
});
it("preserves the visible conversation through saves, consent changes and reload without persisting the attached finding",async()=>{
  const {view,h,save,fetcher}=setup();
  fireEvent.click(screen.getByLabelText(/Use conversational AI/));
  fireEvent.click(screen.getByLabelText(/Include my training/));
  const select=screen.getByLabelText(/Finding/).closest("select")!;
  fireEvent.change(select,{target:{value:select.options[1].value}});
  ask("Shorten today. What about tomorrow and my report?");
  await screen.findByText("Apply for today");
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body)).report.finding).toBe("Private finding");
  fireEvent.change(select,{target:{value:""}});
  view.rerender(<RoutineChat h={h} s={{...s,records:[]}} save={save} r={recoveryWeek([],today)} sessions={[]} today={today}/>);
  expect(screen.getByText("We can make this shorter.")).toBeTruthy();
  view.unmount();
  expect(JSON.stringify(localStorage)).not.toContain("Private finding");
  const again=render(<RoutineChat h={h} s={s} save={save} r={recoveryWeek([],today)} sessions={[]} today={today}/>);
  expect(screen.getByText("We can make this shorter.")).toBeTruthy();
  expect((screen.getByLabelText(/Use conversational AI/) as HTMLInputElement).checked).toBe(false);
  again.unmount();unbindAccount();setup();
  expect(screen.queryByText("We can make this shorter.")).toBeNull();
});
