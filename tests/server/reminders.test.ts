/** GET/POST/DELETE /api/reminders over a stand-in database. The real functions run in tests/migrations/reminders-db.test.ts. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemindersAnswer } from "@/lib/reminders/types";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { claimsOf, expectJson, jsonReq, makeFakeSupabase, repeatUuid, type DbRow } from "./_helpers";

const [A, B, R1, R2, NEW] = ["a", "b", "1", "2", "3"].map(repeatUuid);
const getClaims = vi.fn(), rpc = vi.fn();
let tables: Record<string, DbRow[]>, adminUsed: number, readError: { code: string; message: string } | null;
const fake = (extra = {}) => makeFakeSupabase(tables, { rpc, auth: { getClaims }, onQuery: (s) => s.op === "select" && readError ? { data: null, error: readError } : undefined, ...extra });
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => fake({ rpc: undefined }) }));
vi.mock("@/lib/server/admin", async (orig) => ({ ...(await orig<object>()), adminClient: () => { adminUsed += 1; return fake(); } }));
const { DELETE, GET, POST } = await import("@/app/api/reminders/route");

const PATH = "https://app.test/api/reminders", ONCE = { id: NEW, text: "Take the chicken out", time: "17:00", date: "2026-12-30", days: null, zone: "Europe/Berlin" };
const row = (user_id: string, id: string, body: string, over: DbRow = {}): DbRow =>
  ({ user_id, id, body, at_time: "08:00:00", on_date: null, on_days: [1, 3], time_zone: "Europe/Berlin", next_at: "2026-12-28T07:00:00+00:00", last_at: null, last_result: null, ...over });
const call = (run: (req: Request) => Promise<Response>, url: string, body?: unknown, user = A, method?: "DELETE") => {
  getClaims.mockResolvedValue(claimsOf(user)); return run(jsonReq(url, body, { headers: { [ACCOUNT_HEADER]: user }, ...(method && { method }) }));
};
const read = async (user = A) => expectJson<RemindersAnswer>(await call(GET, PATH, undefined, user), 200);
const post = (body: unknown, user = A) => call(POST, PATH, body, user);
const answers = (status: string, next_at: string | null = null) => rpc.mockResolvedValue({ data: { status, next_at }, error: null });
beforeEach(() => {
  setRateLimitStore(memoryRateLimitStore()); rpc.mockReset(); [adminUsed, readError] = [0, null]; answers("set", "2026-12-30T16:00:00+00:00");
  vi.stubEnv("VAPID_PRIVATE_KEY", Buffer.alloc(32, 7).toString("base64"));
  tables = { reminders: [row(A, R1, "Stretch"), row(A, R2, "Call home", { on_days: null, on_date: "2026-12-24", next_at: null, last_at: "2026-12-24T07:00:00+00:00", last_result: "sent" }), row(B, R1, "Water the plants")] };
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); setRateLimitStore(null); resetRateLimits(); });

describe("the reminders of a person", () => {
  it("reads those of one account, as its own session", async () => {
    expect(await read()).toEqual({ key: expect.stringMatching(/^B[\w-]{86}$/), reminders: [
      { id: R1, text: "Stretch", time: "08:00", date: null, days: [1, 3], zone: "Europe/Berlin", nextAt: "2026-12-28T07:00:00.000Z", lastAt: null, lastResult: null },
      { id: R2, text: "Call home", time: "08:00", date: "2026-12-24", days: null, zone: "Europe/Berlin", nextAt: null, lastAt: "2026-12-24T07:00:00.000Z", lastResult: "sent" },
    ] });
    expect((await read(B)).reminders.map((r) => r.text)).toEqual(["Water the plants"]); expect(adminUsed).toBe(0);
  });
  it("sets one for the account that is signed in, in one clean line", async () => {
    const res = await expectJson<RemindersAnswer & { status: string; nextAt: string }>(await post({ ...ONCE, text: "  Take the\n chicken\u200b out 👩‍🍳 " }), 200);
    expect([res.status, res.nextAt, res.reminders.length]).toEqual(["set", "2026-12-30T16:00:00.000Z", 2]);
    await post({ ...ONCE, date: null, days: [5, 1, 5] }, B);
    expect(rpc.mock.calls).toEqual([
      ["reminder_set", { p_user_id: A, p_id: NEW, p_body: "Take the chicken out 👩‍🍳", p_time: "17:00", p_date: "2026-12-30", p_days: null, p_zone: "Europe/Berlin" }],
      ["reminder_set", { p_user_id: B, p_id: NEW, p_body: "Take the chicken out", p_time: "17:00", p_date: null, p_days: [1, 5], p_zone: "Europe/Berlin" }],
    ]);
    for (const status of ["past", "full"]) { answers(status); expect(await expectJson(await post(ONCE), 200)).toMatchObject({ status, nextAt: null }); }
  });
  it("gives the database the new name of a time zone", async () => {
    await post({ ...ONCE, zone: "Asia/Calcutta" });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_zone: "Asia/Kolkata" });
  });
  it("refuses what is no reminder", async () => {
    for (const wrong of [{ text: "" }, { text: " \u200b " }, { text: "a".repeat(141) }, { text: "a\ud800" }, { time: "24:00" }, { time: "8:00" }, { date: "2026-02-30" }, { date: null }, { days: [1] }, { date: null, days: [] },
      { date: null, days: [0] }, { date: null, days: [8] }, { zone: "Mars/One" }, { zone: "" }, { zone: "+05:30" }, { zone: "+05:00" }, { zone: "-0300" }, { id: "x" }, { user_id: B }]) expect((await post({ ...ONCE, ...wrong })).status, JSON.stringify(wrong)).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    expect((await post({ ...ONCE, text: "👩‍🍳".repeat(28) })).status, "140 signs, as the database counts them").toBe(200);
  });
  it("deletes one of the account, and answers what it was", async () => {
    const gone = async (id: string, user = A) => expectJson<RemindersAnswer & { removed: { text: string } | null }>(await call(DELETE, `${PATH}?id=${id}`, undefined, user, "DELETE"), 200);
    expect(await gone(R1)).toMatchObject({ removed: { text: "Stretch", days: [1, 3] }, reminders: [{ text: "Call home" }] }); expect((await gone(R1)).removed).toBeNull();
    expect((await gone(R2, B)).removed, "of somebody else").toBeNull(); expect(tables.reminders.map((r) => r.body)).toEqual(["Call home", "Water the plants"]);
    expect((await call(DELETE, PATH, undefined, A, "DELETE")).status).toBe(400);
  });
  it("sets none while nothing can be sent, and still shows and deletes", async () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", ""); expect(await (await post(ONCE)).json()).toMatchObject({ error: "reminders_off" }); expect(rpc).not.toHaveBeenCalled();
    expect(await read()).toMatchObject({ key: null, reminders: [{}, {}] }); expect((await call(DELETE, `${PATH}?id=${R1}`, undefined, A, "DELETE")).status).toBe(200);
  });
  it("says what is wrong with the storage in words of its own", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [code, status, error] of [["55P03", 503, "busy"], ["22023", 400, "bad_request"], ["PGRST202", 503, "unavailable"], ["XX000", 500, "internal"]] as const) {
      rpc.mockResolvedValue({ data: null, error: { code, message: "secret detail" } }); const res = await post(ONCE), text = await res.text();
      expect([res.status, JSON.parse(text).error], code).toEqual([status, error]); expect(text).not.toContain("secret");
    }
    rpc.mockResolvedValue({ data: { status: "odd" }, error: null }); expect((await post(ONCE)).status).toBe(500);
    readError = { code: "42P01", message: "no table" }; expect((await call(GET, PATH)).status).toBe(503);
  });
  it("answers nobody who is signed out", async () => {
    for (const run of [GET, POST, DELETE]) { getClaims.mockResolvedValue({ data: null, error: null }); expect((await run(jsonReq(PATH, run === POST ? ONCE : undefined))).status).toBe(401); }
  });
});
