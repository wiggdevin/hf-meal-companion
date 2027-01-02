/** GET/POST /api/health/routine over a strict Supabase stand-in (RLS and the table itself in training-plan-db.test.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { claimsOf, jsonReq, makeFakeSupabase, repeatUuid, type DbRow, type QueryState } from "./_helpers";

const [A, B] = [repeatUuid("a"), repeatUuid("b")];
let rows: DbRow[], failing: { code: string } | null, requests: QueryState[];
const getClaims = vi.fn();
const fake = () => makeFakeSupabase({ health_routines: rows }, { auth: { getClaims }, onQuery: (s) => {
  requests.push(s);
  if (failing) return { data: null, error: { code: failing.code, message: "secret database detail" } };
  if (s.table !== "health_routines") return { data: null, error: { code: "PGRST205", message: `unknown table ${s.table}` } };
  const taken = s.op === "insert" && rows.some((r) => r.user_id === (s.payload as DbRow).user_id);
  return taken ? { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } } : undefined;
} });
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => fake() }));
const { GET, POST } = await import("@/app/api/health/routine/route");

const URL_PATH = "https://app.test/api/health/routine";
const signedInAs = (user: string) => getClaims.mockResolvedValue(claimsOf(user));
const get = (user = A) => { signedInAs(user); return GET(jsonReq(URL_PATH, undefined, { headers: { [ACCOUNT_HEADER]: user } })); };
const post = (body: unknown, user = A) => { signedInAs(user); return POST(jsonReq(URL_PATH, body, { headers: { [ACCOUNT_HEADER]: user } })); };
beforeEach(() => { setRateLimitStore(memoryRateLimitStore()); [rows, failing, requests] = [[], null, []]; });
afterEach(() => { vi.restoreAllMocks(); setRateLimitStore(null); resetRateLimits(); });
import { emptySnapshot } from "@/lib/health-week/schema";
const snapshot=emptySnapshot("2030-01-07");
describe("private routine",()=>{
  it("binds the user, checks revisions, allows clearing, and never caches",async()=>{
    const record=await post({baseRev:0,snapshot});
    expect(record.status).toBe(200);
    expect(record.headers.get("cache-control")).toBe("no-store");
    expect(await (await get(B)).json()).toEqual({rev:0,snapshot:null});
    expect((await post({baseRev:1,snapshot:null},B)).status).toBe(409);
    expect((await post({baseRev:0,snapshot:null})).status).toBe(409);
    expect(await (await get()).json()).toMatchObject({rev:1,snapshot});
    expect(await (await post({baseRev:1,snapshot:null})).json()).toMatchObject({rev:2,snapshot:null});
  });
  it("rejects arbitrary fields, invalid values and wrong accounts",async()=>{
    expect((await post({baseRev:0,snapshot,user_id:B})).status).toBe(400);
    expect((await post({baseRev:0,snapshot:{...snapshot,items:[{}]}})).status).toBe(400);
    signedInAs(A);
    expect((await GET(jsonReq(URL_PATH,undefined,{headers:{[ACCOUNT_HEADER]:B}}))).status).toBe(409);
    expect(rows).toHaveLength(0);
  });
});
