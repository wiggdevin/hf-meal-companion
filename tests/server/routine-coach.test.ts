import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {ACCOUNT_HEADER} from "@/lib/server/auth";
import {memoryRateLimitStore,resetRateLimits,setRateLimitStore} from "@/lib/server/ratelimit";
import {claimsOf,jsonReq,makeFakeSupabase,repeatUuid} from "./_helpers";
const user=repeatUuid("a");
const getClaims=vi.fn();
const generate=vi.hoisted(()=>vi.fn());
vi.mock("@/lib/ai/adapter",async(orig)=>({...await orig<object>(),generateStructured:generate}));
vi.mock("@/lib/server/admin",()=>({adminClient:()=>({})}));
vi.mock("@/lib/supabase/server",async(orig)=>({...await orig<object>(),createRequestClient:()=>makeFakeSupabase({}, {auth:{getClaims}})}));
const {POST}=await import("@/app/api/health/routine/chat/route");
const body={consent:true,question:"Could we do this more quickly?",summary:"Today is a lift day",turns:[{question:"What's today?",reply:"Upper day."}]};
const post=(input:unknown,account=user)=>POST(jsonReq("https://app.test/api/health/routine/chat",input,{headers:{[ACCOUNT_HEADER]:account}}));
beforeEach(()=>{
  vi.stubEnv("COACH_ENABLED","1");vi.stubEnv("HEALTH_CONTEXT_PROVIDER","gemini");vi.stubEnv("GEMINI_BILLING_ATTESTED","1");
  setRateLimitStore(memoryRateLimitStore());getClaims.mockResolvedValue(claimsOf(user));
  generate.mockResolvedValue({reply:"Try a shorter session.",proposal:"short"});
});
afterEach(()=>{vi.clearAllMocks();vi.unstubAllEnvs();setRateLimitStore(null);resetRateLimits();});
describe("routine conversation",()=>{
  it("requires a matching account, strict fields, consent and the coach switch",async()=>{
    expect((await post(body,repeatUuid("b"))).status).toBe(409);
    expect((await post({...body,consent:false})).status).toBe(400);
    expect((await post({...body,user_id:user})).status).toBe(400);
    expect((await post({...body,report:{title:"Gene",status:"disputed",finding:"Contradiction"}})).status).toBe(400);
    vi.stubEnv("COACH_ENABLED","0"); expect((await post(body)).status).toBe(404);
    expect(generate).not.toHaveBeenCalled();
  });
  it("sends approved context, remembers the last turn and makes no plan writes",async()=>{
    const response=await post(body);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({reply:"Try a shorter session.",proposal:"short"});
    const {payload,userId}=generate.mock.calls[0][0];
    expect(userId).toBe(user);
    expect(JSON.stringify(payload.parts)).toContain("Upper day.");
    expect(JSON.stringify(payload.parts)).not.toContain(user);
  });
  it("keeps urgent issues out of the provider, handles refusal and never exposes provider errors",async()=>{
    const response=await post({...body,question:"Chest pressure today"});
    expect((await response.json()).reply).toContain("emergency");
    expect(generate).not.toHaveBeenCalled();
    generate.mockRejectedValueOnce(new Error("sensitive upstream"));
    const unavailable=await post(body);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain("sensitive");
    vi.stubEnv("GEMINI_BILLING_ATTESTED","0");
    expect((await post(body)).status).toBe(503);
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("does not return a proposal without context or let the model claim a write",async()=>{
    expect((await (await post({...body,summary:""})).json()).proposal).toBe("none");
    generate.mockResolvedValueOnce({reply:"I updated your program.",proposal:"easy"});
    expect((await (await post(body)).json()).reply).not.toContain("I updated");
  });
});
it("keeps independent multi-topic changes, refusing actions attributed to results",async()=>{
  const {constrainReply}=await import("@/lib/server/routine-coach");
  const answer={reply:"Try a short session.",proposal:"short" as const};
  const ask=(question:string)=>constrainReply({...body,consent:true,question},answer);
  expect(ask("Shorten today, then tell me about my results and tomorrow.").proposal).toBe("short");
  expect(ask("Given my APOE result, should I rest today?").proposal).toBe("none");
});
