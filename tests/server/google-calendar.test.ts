import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { openOauth, sealOauth } from "@/lib/server/crypto";
import { CALENDAR_SCOPE, calendarConfigured, completeCalendar, disconnectCalendar, readCalendarStatus, startCalendar } from "@/lib/server/google-calendar";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectHttpError } from "./_helpers";

type Row = Record<string, unknown>;
const ORIGIN = "https://app.test", A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", NOW = new Date("2027-01-04T12:00:00Z");
/** The two tables, with the filters that the code uses. A filter it does not know is an error. */
function database() {
  const tables: Record<string, Row[]> = { oauth_states: [], calendar_connections: [] };
  let broken: string | null = null;
  const from = (name: string) => {
    const tests: ((r: Row) => boolean)[] = []; let act: () => Row[] = () => tables[name].filter(hit), kind = "select";
    const hit = (r: Row) => tests.every((t) => t(r)), run = async () => broken === `${name} ${kind}` ? { data: null, error: { code: "XX000" } } : { data: act(), error: null };
    const q = {
      select: () => q, eq: (k: string, v: unknown) => { tests[tests.length] = (r) => r[k] === v; return q; }, is: (k: string, v: null) => { tests[tests.length] = (r) => (r[k] ?? null) === v; return q; },
      gt: (k: string, v: string) => { tests[tests.length] = (r) => String(r[k]) > v; return q; },
      insert: (r: Row) => { kind = "insert"; act = () => { tables[name] = [...tables[name], { ...r }]; return []; }; return q; },
      update: (r: Row) => { kind = "update"; act = () => tables[name].filter(hit).map((o) => Object.assign(o, r)); return q; },
      upsert: (r: Row) => { kind = "upsert"; act = () => { tables[name] = [...tables[name].filter((o) => o.user_id !== r.user_id), { ...tables[name].find((o) => o.user_id === r.user_id), ...r }]; return []; }; return q; },
      delete: () => { kind = "delete"; act = () => { const gone = tables[name].filter(hit); tables[name] = tables[name].filter((r) => !hit(r)); return gone; }; return q; },
      maybeSingle: async () => { const { data, error } = await run(); return { data: data?.[0] ?? null, error }; },
      then: (done: (v: unknown) => unknown, no: (e: unknown) => unknown) => run().then(done, no),
    };
    return q;
  };
  return { tables, client: { from } as unknown as SupabaseClient, fail: (what: string | null) => { broken = what; } };
}
let db = database(), signedIn: string | null = A;
vi.mock("@/lib/server/admin", () => ({ adminClient: () => db.client }));
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => ({ auth: { getClaims: async () => ({ data: signedIn ? { claims: { sub: signedIn } } : null, error: null }) } }) }));
const route = await import("@/app/api/calendar/route"), { GET: callback } = await import("@/app/api/calendar/callback/route");

type Asked = { url: string; form: Record<string, string> };
/** Google: one answer for each question, in order. */
function google(...answers: (Response | Error)[]) {
  const asked: Asked[] = [], fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    asked[asked.length] = { url: String(url), form: Object.fromEntries(new URLSearchParams(String(init?.body))) }; expect(init?.redirect).toBe("error"); expect(init?.signal).toBeInstanceOf(AbortSignal);
    const got = answers[asked.length - 1]; if (!got) throw new Error("nobody expected this question"); if (got instanceof Error) throw got; return got;
  });
  vi.stubGlobal("fetch", fetchFn); return { asked, fetchFn: fetchFn as unknown as typeof fetch };
}
const tokens = (over: Row = {}, status = 200) => Response.json({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3599, scope: CALENDAR_SCOPE, token_type: "Bearer", ...over }, { status });
const stateOf = (url: string) => new URL(url).searchParams.get("state")!;
const start = async (user = A, now = NOW) => stateOf((await startCalendar(db.client, user, "/settings", now)).url);
const req = (method: string, body?: unknown, account = signedIn ?? A) => new Request(`${ORIGIN}/api/calendar`, { method, headers: { [ACCOUNT_HEADER]: account, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const landed = async (query: string) => { const res = await callback(new Request(`${ORIGIN}/api/calendar/callback?${query}`)); expect(res.status).toBe(302); expect(res.headers.get("cache-control")).toBe("no-store"); return res.headers.get("location"); };

beforeEach(() => {
  resetRateLimits(); db = database(); signedIn = A;
  for (const [k, v] of Object.entries({ HEALTH_TOKEN_KEY: randomBytes(32).toString("base64"), GOOGLE_CALENDAR_CLIENT_ID: "client-1", GOOGLE_CALENDAR_CLIENT_SECRET: "secret-1", GOOGLE_CALENDAR_REDIRECT_URI: `${ORIGIN}/api/calendar/callback` })) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("asking Google", () => {
  it("asks for busy times only, and for a permission that lasts", async () => {
    const url = new URL((await startCalendar(db.client, A, "/settings", NOW)).url);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: "client-1", redirect_uri: `${ORIGIN}/api/calendar/callback`, response_type: "code", scope: "https://www.googleapis.com/auth/calendar.freebusy", state: expect.any(String), access_type: "offline", prompt: "consent", include_granted_scopes: "false" });
    const [row] = db.tables.oauth_states; expect(row).toMatchObject({ provider: "google_calendar", user_id: A, expires_at: "2027-01-04T12:10:00.000Z" }); expect(JSON.stringify(row)).not.toContain(url.searchParams.get("state")!);
    expect(await start()).not.toBe(await start());
  });
  it("keeps the tokens sealed, once an account, and says that it is connected", async () => {
    const { asked, fetchFn } = google(tokens(), tokens({ access_token: "at-2", refresh_token: "rt-2" }));
    await completeCalendar(db.client, { state: await start(), code: "code-1", userId: A }, { fetchFn, now: NOW });
    expect(asked).toEqual([{ url: "https://oauth2.googleapis.com/token", form: { client_id: "client-1", client_secret: "secret-1", grant_type: "authorization_code", code: "code-1", redirect_uri: `${ORIGIN}/api/calendar/callback` } }]);
    const [row] = db.tables.calendar_connections; expect(JSON.stringify(row)).not.toMatch(/at-1|rt-1/);
    expect(openOauth(String(row.oauth))).toEqual({ access_token: "at-1", refresh_token: "rt-1", expires_at: "2027-01-04T12:59:59.000Z", scope: CALENDAR_SCOPE });
    db.tables.calendar_connections[0].lost_at = NOW.toISOString(); expect(await readCalendarStatus(db.client, A)).toEqual({ configured: true, connected: true, lost: true });
    await completeCalendar(db.client, { state: await start(), code: "code-2", userId: A }, { fetchFn, now: NOW });
    expect(db.tables.calendar_connections).toHaveLength(1); expect(openOauth(String(db.tables.calendar_connections[0].oauth)).refresh_token).toBe("rt-2");
    expect(await readCalendarStatus(db.client, A)).toEqual({ configured: true, connected: true, lost: false }); expect(await readCalendarStatus(db.client, B)).toEqual({ configured: true, connected: false, lost: false });
  });
  it("takes a state once, in time, from the account that started it and from this connection only", async () => {
    const { asked, fetchFn } = google(tokens()), done = (state: string, userId = A, now = NOW) => completeCalendar(db.client, { state, code: "c", userId }, { fetchFn, now }), state = await start();
    await expectHttpError(done(state, B), 400, "bad_state"); await expectHttpError(done(`${state}x`), 400, "bad_state"); await expectHttpError(done(state, A, new Date(NOW.getTime() + 600_000)), 400, "bad_state");
    db.tables.oauth_states[0].provider = "oura"; await expectHttpError(done(state), 400, "bad_state"); db.tables.oauth_states[0].provider = "google_calendar"; expect(asked).toHaveLength(0);
    await done(state); await expectHttpError(done(state), 400, "bad_state"); expect(asked).toHaveLength(1);
  });
  it("keeps nothing when Google says no, answers half, or the permission was left out", async () => {
    for (const [answer, code] of [[tokens({}, 400), "exchange_failed"], [tokens({ refresh_token: undefined }), "exchange_failed"], [tokens({ access_token: undefined }), "exchange_failed"], [new Response("<html>"), "exchange_failed"], [new TypeError("offline"), "calendar_unavailable"], [tokens({ scope: "openid" }), "not_allowed"], [tokens({ scope: undefined }), "not_allowed"], [tokens({ scope: `${CALENDAR_SCOPE}x` }), "not_allowed"]] as const)
      await expectHttpError(completeCalendar(db.client, { state: await start(), code: "c", userId: A }, { fetchFn: google(answer).fetchFn, now: NOW }), code === "not_allowed" ? 400 : 502, code);
    expect(db.tables.calendar_connections).toEqual([]);
  });
  it("says that it failed when the database does", async () => {
    const { fetchFn } = google(tokens()), state = await start();
    for (const [what, run] of [["oauth_states insert", () => start()], ["oauth_states update", () => completeCalendar(db.client, { state, code: "c", userId: A }, { fetchFn, now: NOW })], ["calendar_connections select", () => readCalendarStatus(db.client, A)], ["calendar_connections delete", () => disconnectCalendar(db.client, A, fetchFn)],
      ["calendar_connections upsert", () => completeCalendar(db.client, { state, code: "c", userId: A }, { fetchFn, now: NOW })]] as const) { db.fail(what); await expectHttpError(run(), 500, "internal"); }
  });
});

describe("forgetting it", () => {
  const connected = (user: string, refresh: string) => { db.tables.calendar_connections = [...db.tables.calendar_connections, { user_id: user, oauth: sealOauth({ access_token: "at", refresh_token: refresh, expires_at: NOW.toISOString(), scope: CALENDAR_SCOPE }), lost_at: null }]; };
  it("removes the tokens of this account and takes the permission back", async () => {
    connected(A, "rt-a"); connected(B, "rt-b"); const { asked, fetchFn } = google(new Response(null, { status: 200 }));
    expect(await disconnectCalendar(db.client, A, fetchFn)).toEqual({ revoked: true }); expect(asked).toEqual([{ url: "https://oauth2.googleapis.com/revoke", form: { token: "rt-a" } }]); expect(db.tables.calendar_connections.map((r) => r.user_id)).toEqual([B]);
    expect(await disconnectCalendar(db.client, A, fetchFn)).toEqual({ revoked: true }); expect(asked).toHaveLength(1);
    connected(A, "rt-a"); expect(await disconnectCalendar(db.client, A, google(Response.json({ error: "invalid_token" }, { status: 400 })).fetchFn), "taken back at Google before").toEqual({ revoked: true });
  });
  it("forgets them also when Google does not answer, and says that the permission may still stand", async () => {
    for (const answer of [new TypeError("offline"), new Response(null, { status: 503 }), new Response("<html>", { status: 400 }), Response.json({ error: "invalid_request" }, { status: 400 }), Response.json({ error: "invalid_token" }, { status: 503 })]) { connected(A, "rt-a"); expect(await disconnectCalendar(db.client, A, google(answer).fetchFn)).toEqual({ revoked: false }); expect(db.tables.calendar_connections).toEqual([]); }
    db.tables.calendar_connections = [{ user_id: A, oauth: "not sealed" }]; expect(await disconnectCalendar(db.client, A, google().fetchFn)).toEqual({ revoked: false });
  });
});

describe("the routes", () => {
  it("offer nothing until every setting is there", async () => {
    for (const name of ["HEALTH_TOKEN_KEY", "GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET", "GOOGLE_CALENDAR_REDIRECT_URI"]) expect(calendarConfigured({ HEALTH_TOKEN_KEY: "k", GOOGLE_CALENDAR_CLIENT_ID: "i", GOOGLE_CALENDAR_CLIENT_SECRET: "s", GOOGLE_CALENDAR_REDIRECT_URI: "r", [name]: "" }), name).toBe(false);
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", ""); db.fail("calendar_connections select");
    expect(await (await route.GET(req("GET"))).json()).toEqual({ configured: false, connected: false, lost: false });
    const res = await route.POST(req("POST", { returnTo: "/settings" })); expect([res.status, (await res.json() as { error: string }).error]).toEqual([404, "calendar_off"]); expect(await landed("state=x&code=y")).toBe(`${ORIGIN}/settings?calendar=calendar_off`);
  });
  it("start, connect, read and forget for the person who is signed in", async () => {
    const res = await route.POST(req("POST", { returnTo: "/settings?tab=x" })), { url } = await res.json() as { url: string }; expect(res.headers.get("cache-control")).toBe("private, no-store");
    const { asked } = google(tokens(), new Response(null, { status: 200 })); expect(await landed(`state=${stateOf(url)}&code=c`)).toBe(`${ORIGIN}/settings?tab=x&calendar=connected`);
    expect(await (await route.GET(req("GET"))).json()).toEqual({ configured: true, connected: true, lost: false });
    expect(await (await route.DELETE(req("DELETE"))).json()).toEqual({ revoked: true }); expect(asked).toHaveLength(2); expect(await (await route.GET(req("GET"))).json()).toMatchObject({ connected: false });
  });
  it("do not give one person's calendar to another", async () => {
    const mine = await start(A, new Date()), { asked } = google(tokens());
    signedIn = B; expect(await landed(`state=${mine}&code=c`)).toBe(`${ORIGIN}/settings?calendar=bad_state`);
    signedIn = null; expect(await landed(`state=${mine}&code=c`)).toBe(`${ORIGIN}/settings?calendar=signed_out`);
    expect(asked).toHaveLength(0); expect(db.tables.calendar_connections).toEqual([]);
    signedIn = B; expect((await route.GET(req("GET", undefined, A))).status).toBe(409);
  });
  it("go back only to a page of this app, and say when the person said no", async () => {
    for (const bad of ["https://evil.test/", "//evil.test", "/api/export", ""]) expect((await route.POST(req("POST", { returnTo: bad }))).status, bad).toBe(400);
    const to = (path: string) => `n.${Buffer.from(path).toString("base64url")}`;
    expect(await landed(`state=${to("https://evil.test/")}&error=access_denied`)).toBe(`${ORIGIN}/settings?calendar=denied`); expect(await landed(`state=${to("/train")}&error=access_denied`)).toBe(`${ORIGIN}/train?calendar=denied`);
    expect(await landed("code=c")).toBe(`${ORIGIN}/settings?calendar=bad_state`); expect(await landed(`state=${to("/train")}`)).toBe(`${ORIGIN}/train?calendar=bad_state`);
  });
});
