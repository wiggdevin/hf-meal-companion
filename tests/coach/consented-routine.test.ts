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

it("drops unwanted workout rest when user says to leave workout alone, preserving meal-only and pickup proposals", async () => {
  const {client}=database();
  let n=1;
  const generate=vi.fn().mockResolvedValue(finalStep("I proposed resting your workout today, switching to rest-day meals, and removing Sample from pickups.",{actions:[
    {kind:"routine_change",date,stringArgs:["rest"]},
    {kind:"set_day_type",date,stringArgs:["rest"]},
    {kind:"routine_change",date,stringArgs:["remove_pickup"],name:"Sample"},
  ]}));
  const res=await runTurn(client,client,"u",{threadId:null,messageId:uid("10"),now,tz:"UTC",
    text:"Leave my workout alone. Use rest-day meals today and remove a pending pickup.",routineSharing:{training:true,supplements:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  expect(res.actions).toMatchObject([
    {kind:"set_day_type",dates:[date],dayAs:"rest",reviewWithRoutine:true},
    {kind:"routine_change",step:"remove_pickup",name:"Sample"},
  ]);
  expect(res.actions.every(needsConfirmation)).toBe(true);
  const reply=res.messages.findLast(m=>m.role==="assistant")?.content??"";
  expect(reply).toContain("I left your workout unchanged as you asked.");
  expect(reply).toContain("Use rest-day meals for Sun, Nov 15");
  expect(reply).toContain("Remove from private pickups · Sample");
  expect(reply).not.toMatch(/proposed resting your workout/i);
});

it("converts a mistaken combined rest card into meal-only when workout is excluded and set_day_type was omitted", async () => {
  const {client}=database();
  let n=1;
  const generate=vi.fn().mockResolvedValue(finalStep("Tap Confirm to rest today and remove Sample.",{actions:[
    {kind:"routine_change",date,stringArgs:["rest"]},
    {kind:"routine_change",date,stringArgs:["remove_pickup"],name:"Sample"},
  ]}));
  const res=await runTurn(client,client,"u",{threadId:null,messageId:uid("11"),now,tz:"UTC",
    text:"Leave my workout alone. Use rest-day meals today and remove a pending pickup.",routineSharing:{training:true,supplements:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  expect(res.actions).toMatchObject([
    {kind:"set_day_type",dates:[date],dayAs:"rest",reviewWithRoutine:true},
    {kind:"routine_change",step:"remove_pickup",name:"Sample"},
  ]);
  const reply=res.messages.findLast(m=>m.role==="assistant")?.content??"";
  expect(reply).toContain("Use rest-day meals for Sun, Nov 15");
  expect(reply).toContain("Remove from private pickups · Sample");
});

it("aligns mismatched prose when cards obey workout exclusion but model text still claims a workout rest", async () => {
  const {client}=database();
  let n=1;
  const generate=vi.fn().mockResolvedValue(finalStep("I proposed resting your workout today and using rest-day meals.",{actions:[
    {kind:"set_day_type",date,stringArgs:["rest"]},
    {kind:"routine_change",date,stringArgs:["remove_pickup"],name:"Sample"},
  ]}));
  const res=await runTurn(client,client,"u",{threadId:null,messageId:uid("12"),now,tz:"UTC",
    text:"Leave my workout alone. Use rest-day meals today and remove a pending pickup.",routineSharing:{training:true,supplements:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  const reply=res.messages.findLast(m=>m.role==="assistant")?.content??"";
  expect(reply).toContain("I left your workout unchanged as you asked.");
  expect(reply).not.toMatch(/proposed resting your workout/i);
  expect(reply).toContain("Use rest-day meals for Sun, Nov 15");
});

it("enforces the inverse: keeps meals unchanged while proposing workout-only rest and pickup removal", async () => {
  const {client}=database();
  let n=1;
  const generate=vi.fn().mockResolvedValue(finalStep("I proposed resting your workout and switching to rest-day meals.",{actions:[
    {kind:"routine_change",date,stringArgs:["rest"]},
    {kind:"set_day_type",date,stringArgs:["rest"]},
    {kind:"routine_change",date,stringArgs:["remove_pickup"],name:"Sample"},
  ]}));
  const res=await runTurn(client,client,"u",{threadId:null,messageId:uid("13"),now,tz:"UTC",
    text:"Leave my meals alone. Rest my workout today and remove a pending pickup.",routineSharing:{training:true,supplements:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  expect(res.actions).toMatchObject([
    {kind:"routine_change",step:"rest",keepMeals:true},
    {kind:"routine_change",step:"remove_pickup",name:"Sample"},
  ]);
  const reply=res.messages.findLast(m=>m.role==="assistant")?.content??"";
  expect(reply).toContain("I left your meals unchanged as you asked.");
  expect(reply).toContain("Rest workout only (keep current meals)");
  expect(reply).not.toMatch(/rest-day meals/i);
});

it("emits no routine/meal cards on advice-only turns while keeping independent logs when not globally excluded", async () => {
  const {client}=database();
  let n=1;
  const generate=vi.fn().mockResolvedValue(finalStep("You slept 6h. Tap Confirm to rest today.",{actions:[
    {kind:"routine_change",date,stringArgs:["rest"]},
    {kind:"set_day_type",date,stringArgs:["rest"]},
  ]}));
  const res=await runTurn(client,client,"u",{threadId:null,messageId:uid("14"),now,tz:"UTC",
    text:"Should I rest today? Just give me advice, don't change anything.",routineSharing:{training:true,supplements:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  expect(res.actions).toEqual([]);
  const reply=res.messages.findLast(m=>m.role==="assistant")?.content??"";
  expect(reply).toContain("No changes were proposed because you asked for advice only.");
  expect(reply).not.toMatch(/tap confirm/i);

  const notes:string[]=[];
  const water={kind:"log_water" as const,ml:250};
  const rest={kind:"routine_change" as const,date,step:"rest" as const};
  expect(coordinateRoutine([water,rest],"Log 250 ml water. Should I rest today?",notes)).toEqual([water]);
  expect(notes.length).toBeGreaterThan(0);
});

it("blocks bodyweight-only away travel plans when user says they have a gym", async () => {
  const {client}=database();
  let n=1;
  const generate=vi.fn().mockResolvedValue(finalStep("I set up a bodyweight away plan for 5 days.",{actions:[
    {kind:"routine_change",date,stringArgs:["away"],numericArgs:[5]},
  ]}));
  const res=await runTurn(client,client,"u",{threadId:null,messageId:uid("15"),now,tz:"UTC",
    text:"I'm traveling but I have a gym.",routineSharing:{training:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  expect(res.actions).toEqual([]);
  const reply=res.messages.findLast(m=>m.role==="assistant")?.content??"";
  expect(reply).toContain("you have gym access");
  expect(reply).not.toMatch(/bodyweight away plan/i);
});

it("supersedes stale pending combined rest card on a follow-up correction", async () => {
  const tid=uid("99");
  const {client}=makeDb({
    coach_threads:[{id:tid,user_id:"u",kind:"chat",deleted_at:null}],
    health_routines:[{snapshot,user_id:"u"}],
    constraint_profiles:[{avoid_allergens:[],avoid_food_ref_ids:[],banned_categories:[],custom_rules:[]}],
  });
  let n=1;
  const first=await runTurn(client,client,"u",{threadId:tid,messageId:uid("16"),now,tz:"UTC",
    text:"Rest today and remove Sample from pickup.",routineSharing:{training:true,supplements:true}},{
    generate:vi.fn().mockResolvedValue(finalStep("Review both.",{actions:[
      {kind:"routine_change",date,stringArgs:["rest"]},
      {kind:"routine_change",date,stringArgs:["remove_pickup"],name:"Sample"},
    ]})) as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  let state=nextChatState(initialChatState(first.threadId),{type:"turn",response:first});
  expect(state.actions.map(a=>[a.action.kind,a.status])).toEqual([["routine_change","proposed"],["routine_change","proposed"]]);

  const second=await runTurn(client,client,"u",{threadId:tid,messageId:uid("17"),now,tz:"UTC",
    text:"Actually, leave my workout alone. Use rest-day meals today and remove a pending pickup.",routineSharing:{training:true,supplements:true}},{
    generate:vi.fn().mockResolvedValue(finalStep("Review both.",{actions:[
      {kind:"routine_change",date,stringArgs:["rest"]},
      {kind:"set_day_type",date,stringArgs:["rest"]},
      {kind:"routine_change",date,stringArgs:["remove_pickup"],name:"Sample"},
    ]})) as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  state=nextChatState(state,{type:"turn",response:second});
  const open=state.actions.filter(a=>a.status==="proposed");
  expect(open.map(a=>a.action.kind)).toEqual(["set_day_type","routine_change"]);
  expect(state.actions.filter(a=>a.status==="dismissed")).toHaveLength(2);
});

it("dismisses withdrawn proposed or failed workout cards even when follow-up emits no new actions", () => {
  const restCard=groundedCoachActionSchema.parse({kind:"routine_change",date,step:"rest",name:"Easy run",issued:date,expected:"Easy run",actionId:"w1",flagged:[]});
  const moveCard=groundedCoachActionSchema.parse({kind:"move_workout",moves:[{from:date,to:"2026-11-17",workout:"Easy run"}],actionId:"w2",flagged:[],reviewWithRoutine:true});
  let state=nextChatState(initialChatState("t1"),{type:"turn",response:{
    threadId:"t1",messages:[{id:"u1",role:"user",content:"Rest today.",seq:1},{id:"a1",role:"assistant",content:"Review.",seq:2}],
    actions:[restCard,moveCard],suggestions:[],draft:null,deflected:false,toolsUsed:[],model:{provider:"gemini",modelId:"test"},
  }});
  state=nextChatState(state,{type:"action_confirm",actionId:"w1"});
  state=nextChatState(state,{type:"action_failed",actionId:"w1",reason:"Temporary error"});
  expect(state.actions.map(a=>a.status)).toEqual(["failed","proposed"]);
  state=nextChatState(state,{type:"turn",response:{
    threadId:"t1",messages:[{id:"u2",role:"user",content:"Actually, leave my workout alone.",seq:3},{id:"a2",role:"assistant",content:"Left your workout unchanged.",seq:4}],
    actions:[],suggestions:[],draft:null,deflected:false,toolsUsed:[],model:{provider:"gemini",modelId:"test"},
  }});
  expect(state.actions.map(a=>a.status)).toEqual(["dismissed","dismissed"]);
});

it("handles 'leave my workout as is', 'please tell me whether I should skip', conflicting meal day, and set_targets under meal exclusion", () => {
  const n1:string[]=[];
  expect(coordinateRoutine([
    {kind:"routine_change",date,step:"rest"},
    {kind:"set_day_type",date,dayAs:"training"},
  ],"Leave my workout as is. Use rest-day meals today.",n1)).toEqual([{kind:"set_day_type",date,dayAs:"rest"}]);
  expect(n1.length).toBeGreaterThan(0);

  const n2:string[]=[];
  expect(coordinateRoutine([{kind:"routine_change",date,step:"rest"}],"Please tell me whether I should skip my workout today.",n2)).toEqual([]);
  expect(n2.length).toBeGreaterThan(0);

  const n3:string[]=[];
  expect(coordinateRoutine([
    {kind:"set_targets",dayType:"rest",kcal:1800,proteinG:140},
    {kind:"routine_change",date,step:"rest"},
  ],"Leave my meals alone. Rest my workout today.",n3)).toEqual([{kind:"routine_change",date,step:"rest",keepMeals:true}]);
  expect(n3.length).toBeGreaterThan(0);
});

it("rewrites reply when model promises opposite meal day from the grounded confirmation card", async () => {
  const {client}=database();
  let n=1;
  const generate=vi.fn().mockResolvedValue(finalStep("I have switched you to training-day meals. Tap Confirm.",{actions:[
    {kind:"set_day_type",date,stringArgs:["rest"]},
  ]}));
  const res=await runTurn(client,client,"u",{threadId:null,messageId:uid("18"),now,tz:"UTC",
    text:"Use rest-day meals today.",routineSharing:{training:true}},{
    generate:generate as never,classifyIntent:noClassify(),newId:()=>uid(String(++n)),now:()=>Date.parse(now),
    replyCheck:{searchFoods:async()=>[],profileRules:async()=>null},
  });
  const reply=res.messages.findLast(m=>m.role==="assistant")?.content??"";
  expect(reply).toContain("Use rest-day meals for Sun, Nov 15");
  expect(reply).not.toMatch(/training-day meals/i);
});

it("keeps an unrelated pending meal card open when a workout-only keepMeals card arrives without meal exclusion", () => {
  const mealCard=groundedCoachActionSchema.parse({kind:"set_day_type",dates:[date],dayAs:"rest",actionId:"m1",flagged:[],reviewWithRoutine:true});
  const workoutOnly=groundedCoachActionSchema.parse({kind:"routine_change",date,step:"rest",name:"Easy run",issued:date,expected:"Easy run",keepMeals:true,actionId:"w3",flagged:[]});
  let state=nextChatState(initialChatState("t2"),{type:"turn",response:{
    threadId:"t2",messages:[{id:"u1",role:"user",content:"Use rest-day meals today.",seq:1},{id:"a1",role:"assistant",content:"Review.",seq:2}],
    actions:[mealCard],suggestions:[],draft:null,deflected:false,toolsUsed:[],model:{provider:"gemini",modelId:"test"},
  }});
  state=nextChatState(state,{type:"turn",response:{
    threadId:"t2",messages:[{id:"u2",role:"user",content:"Rest my workout too.",seq:3},{id:"a2",role:"assistant",content:"Review.",seq:4}],
    actions:[workoutOnly],suggestions:[],draft:null,deflected:false,toolsUsed:[],model:{provider:"gemini",modelId:"test"},
  }});
  expect(state.actions.map(a=>a.status)).toEqual(["proposed","proposed"]);
});
