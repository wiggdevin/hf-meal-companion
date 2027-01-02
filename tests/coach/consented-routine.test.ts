import {groundedCoachActionSchema} from "@/lib/coach/actions";
import {initialChatState,nextChatState} from "@/lib/coach/chat-state";
import {expect,it,vi} from "vitest";
import {runTurn} from "./fixtures/run-turn";
import {finalStep,makeDb,noClassify,stubCoachEnv,uid} from "./_w4c3_turn_harness";
import {emptySnapshot,snapshotSchema} from "@/lib/health-week/schema";
import {coachRoutine} from "@/lib/server/coach-routine";
import {coordinateRoutine, reviewRoutinePlan} from "@/lib/server/coach-turn/routine-actions";
import {needsConfirmation} from "@/lib/coach/actions/confirm";

stubCoachEnv();
const date="2026-11-15",now=date+"T09:14:00Z";
const snapshot=snapshotSchema.parse({...emptySnapshot("2026-11-09"),
  days:[{weekday:6,kind:"cardio",name:"Easy run",minutes:40,note:"Private text",exercises:[]}],
  records:["disputed","reported","unverified"].map((status,i)=>({title:i===2?"Other":"Held",status,date,source:"Private lab",finding:i===2?"Clear text":"Suppressed"})),
  nights:[{source:"oura_json",date,sleep:360,hrv:50,pulse:60,readiness:60,detail:{tempDelta:0.7,stressHigh:40,sleepScore:56}}],
  items:["medicine","supplement"].map((kind,i)=>({kind,status:"active",name:i?"Sample":"Prescription",note:"Private notes",pickup:false,date})),
});
function database(){
  return makeDb({health_routines:[{snapshot,user_id:"u"}],constraint_profiles:[{avoid_allergens:[],avoid_food_ref_ids:[],banned_categories:[],custom_rules:[]}]});
}
it("keeps separate grants, withholds disputed and same-title duplicate contents, sends no free notes",async()=>{
  const {client}=database();
  const read=(grants:Parameters<typeof coachRoutine>[5])=>coachRoutine(client,"u",date,"UTC","today",grants);
  expect(await read({})).toBeUndefined();
  expect(await read({medicines:true})).toEqual({medicines:["Prescription"]});
  const result=await read({findings:true,supplements:true});
  expect(result?.findings).toMatchObject({disputedCount:1,eligibleCount:1,relevant:[{finding:"Clear text"}]});
  expect(JSON.stringify(result)).not.toMatch(/Suppressed|Private|Prescription|hrv|Easy run/);
});
it("sends recovery and grounded account data to the main Coach, awaiting confirmation for both actions",async()=>{
  const {client}=database(),id=uid("1");
  const generate=vi.fn().mockResolvedValue(finalStep("Review these changes.",{actions:[
    {kind:"routine_change",date,stringArgs:["rest"]},
    {kind:"set_day_type",date,stringArgs:["rest"]},
    {kind:"routine_change",date,stringArgs:["taken"],name:"Sample"}]}));
  const result=await runTurn(client,client,"u",{threadId:null,messageId:id,now,tz:"UTC",
    text:"Rest today and log Sample as taken.",routineSharing:{training:true,supplements:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>id,now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  const prompt=JSON.stringify(generate.mock.calls[0]);
  expect(prompt.includes("tempDelta")).toBe(true);
  expect(prompt.includes("Private notes")).toBe(false);
  expect(result.actions).toMatchObject([{kind:"routine_change",step:"rest"},{kind:"routine_change",step:"taken",name:"Sample"}]);
  expect(result.actions.every(needsConfirmation)).toBe(true);
});
it("keeps unrelated meal actions and suppresses decisions attributed to genetic findings",()=>{
  const changes=[{kind:"routine_change" as const,step:"rest" as const,date},{kind:"set_day_type" as const,date:"2026-11-16",dayAs:"training" as const}];
  expect(coordinateRoutine(changes,"Rest today. What does my report mean?")).toEqual(changes);
  expect(coordinateRoutine(changes,"Given my APOE result should I rest today?")).toEqual([]);
});
it("leaves independent logs intact and explains any held plan change",()=>{
  const log={kind:"log_water" as const,ml:200};
  const rest={kind:"routine_change" as const,date,step:"rest" as const};
  const notes:string[]=[];
  expect(coordinateRoutine([log,rest],"Record my water and rest today. Show my results.",notes)).toEqual([log,rest]);
  expect(notes).toEqual([]);
  expect(coordinateRoutine([log,rest],"Record my water. Given my genetic report, rest today.",notes)).toEqual([log]);
  expect(notes).toHaveLength(1);
});

it("holds a separate meal day alongside a pickup through replay and dismissal", async () => {
  const {client}=database();
  let n=1;
  const generate=vi.fn().mockResolvedValue(finalStep("Review both changes.",{actions:[
    {kind:"set_day_type",date,stringArgs:["rest"]},
    {kind:"routine_change",date,stringArgs:["remove_pickup"],name:"Sample"},
  ]}));
  const response=await runTurn(client,client,"u",{threadId:null,messageId:uid("1"),now,tz:"UTC",
    text:"Review a rest day and remove Sample from pickup. Let me confirm each.",routineSharing:{training:true,supplements:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  expect(response.actions.map(a=>a.kind)).toEqual(["set_day_type","routine_change"]);
  const actions=response.actions.map(a=>groundedCoachActionSchema.parse(a));
  expect(actions.every(needsConfirmation)).toBe(true);
  let state=nextChatState(initialChatState(response.threadId),{type:"turn",response:{...response,actions}});
  expect(state.actions.map(a=>a.status)).toEqual(["proposed","proposed"]);
  for(const action of actions) state=nextChatState(state,{type:"action_dismiss",actionId:action.actionId});
  expect(state.actions.map(a=>a.status)).toEqual(["dismissed","dismissed"]);
});

it("retains the review requirement on shared workout, meal and ingredient edits through replay", () => {
  const item = { name: "Rice", grams: 100, verdict: "allowed", foodRefId: uid("42"), catalogFoodRevisionId: 1,
    kcalPer100g: 130, proteinPer100g: 2, carbsPer100g: 28, fatPer100g: 1 };
  const slot = "meal-1";
  const edits = [
    { kind: "move_workout", moves: [{ from: date, to: "2026-11-17", workout: "Run" }] },
    { kind: "change_exercises", workout: "Upper", date, changes: [{ add: "Row" }] },
    { kind: "set_slot_meal", slot, title: "Rice", from: date, through: date, dates: [date], items: [item] },
    { kind: "add_slot_item", date, slot, item },
    { kind: "remove_slot_item", date, slot, ...item, name: "Beans", foodRefId: uid("45") },
    { kind: "set_slot_item", date, slot, ...item },
    { kind: "skip_slot", date, slot },
    { kind: "restore_slot", date, slot },
  ].map((a, i) => groundedCoachActionSchema.parse({ ...a, actionId: String(i), flagged: [] }));
  // A full meal, adding rice and removing beans from the same slot are distinct proposals.
  let state = initialChatState("thread");
  for (const action of reviewRoutinePlan(edits.slice(2, 5), { training: true })) {
    state = nextChatState(state, { type: "turn", response: {
      threadId: "thread", messages: [{ id: action.actionId, role: "assistant", content: "Review", seq: state.actions.length + 1 }],
      suggestions: [], draft: null, toolsUsed: [], deflected: false, model: { provider: "gemini", modelId: "test" },
      actions: [action],
    } });
  }
  expect(state.actions.map(a => a.status)).toEqual(["proposed", "proposed", "proposed"]);
  expect(reviewRoutinePlan(edits)).toBe(edits);
  expect(reviewRoutinePlan(edits, { findings: true })).toBe(edits);
  for (const sharing of [{ training: true }, { supplements: true }]) {
    for (const a of reviewRoutinePlan(edits, sharing)) {
      expect(needsConfirmation(groundedCoachActionSchema.parse(a)), a.kind).toBe(true);
    }
  }
});

it("keeps separate dates open and replaces only the day proposed again", () => {
  let state = initialChatState("thread");
  for (const [i, day] of [date, "2026-11-17", date].entries()) {
    const id = String(i);
    state = nextChatState(state, { type: "turn", response: {
      threadId: "thread", messages: [{ id, role: "assistant", content: "Review", seq: i+1 }],
      suggestions: [], draft: null, toolsUsed: [], deflected: false, model: { provider: "gemini", modelId: "test" },
      actions: [{ kind: "set_day_type", dayAs: "rest", dates: [day], flagged: [], actionId: id, reviewWithRoutine: true }],
    } });
  }
  expect(state.actions.map(a => a.status)).toEqual(["dismissed", "proposed", "proposed"]);
});
it("limits periods to one card and withholds movement suggestions for injuries",()=>{
  const away={kind:"routine_change" as const,step:"away" as const,date,firstCount:14};
  const pause={...away,step:"break" as const};
  expect(coordinateRoutine([away,pause],"I hurt my knee and have pain. Let me rest.")).toEqual([pause]);
  expect(coordinateRoutine([away,pause],"No gym for two weeks")).toEqual([away]);
});
