import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FREE_BUSY_URL, readBusyTimes } from "@/lib/server/calendar-busy";
import { openOauth, sealOauth } from "@/lib/server/crypto";
import { CALENDAR_SCOPE, readCalendarStatus, TOKEN_URL } from "@/lib/server/google-calendar";
import { calendarDb } from "./_calendar_helpers";
import { expectHttpError } from "./_helpers";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", NOW = new Date("2027-01-04T12:00:00Z"), ZONE = "America/Denver";
let db = calendarDb();
const connect = (user: string, over: { expires_at?: string; access_token?: string; lost_at?: string | null } = {}) => {
  const { lost_at = null, ...tokens } = over;
  db.tables.calendar_connections = [...db.tables.calendar_connections, { user_id: user, lost_at, oauth: sealOauth({ access_token: `at-${user[0]}`, refresh_token: `rt-${user[0]}`, expires_at: "2027-01-04T12:30:00Z", scope: CALENDAR_SCOPE, ...tokens }) }];
};
const kept = (user = A) => { const row = db.tables.calendar_connections.find((r) => r.user_id === user)!; return { ...openOauth(String(row.oauth)), lost_at: row.lost_at }; };
type Asked = { url: string; token: string | null; body: unknown };
/** Google: one answer for each question, in order. */
function google(...answers: (Response | Error)[]) {
  const asked: Asked[] = [], fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers), text = String(init?.body); expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" }); expect(init?.signal).toBeInstanceOf(AbortSignal);
    asked[asked.length] = { url: String(url), token: headers.get("authorization"), body: text.startsWith("{") ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text)) };
    const got = answers[asked.length - 1]; if (!got) throw new Error("nobody expected this question"); if (got instanceof Error) throw got; return got;
  });
  return { asked, fetchFn: fetchFn as unknown as typeof fetch };
}
const busy = (...spans: [string, string][]) => Response.json({ kind: "calendar#freeBusy", calendars: { primary: { busy: spans.map(([start, end]) => ({ start, end })) } } });
const fresh = (over: object = {}, status = 200) => Response.json({ access_token: "at-new", expires_in: 3599, scope: CALENDAR_SCOPE, token_type: "Bearer", ...over }, { status });
const read = (fetchFn: typeof fetch, { from = "2027-01-05", to = from, user = A, zone = ZONE }: { from?: string; to?: string; user?: string; zone?: string } = {}) => readBusyTimes(db.client, user, { from, to }, zone, { fetchFn, now: NOW });

beforeEach(() => {
  db = calendarDb();
  for (const [k, v] of Object.entries({ HEALTH_TOKEN_KEY: randomBytes(32).toString("base64"), GOOGLE_CALENDAR_CLIENT_ID: "client-1", GOOGLE_CALENDAR_CLIENT_SECRET: "secret-1", GOOGLE_CALENDAR_REDIRECT_URI: "https://app.test/api/calendar/callback" })) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("when a person is busy", () => {
  it("asks for the days of this person, in their zone, with their own token", async () => {
    connect(A); connect(B); const { asked, fetchFn } = google(busy(["2027-01-05T16:00:00Z", "2027-01-05T17:30:00Z"]), busy());
    expect(await read(fetchFn, { from: "2027-01-05", to: "2027-01-06" })).toEqual({ calendar: "main calendar only", zone: ZONE, days: [{ date: "2027-01-05", weekday: "Tuesday", busy: ["09:00-10:30"] }, { date: "2027-01-06", weekday: "Wednesday", busy: [] }] });
    expect(asked).toEqual([{ url: FREE_BUSY_URL, token: "Bearer at-a", body: { timeMin: "2027-01-05T07:00:00.000Z", timeMax: "2027-01-07T07:00:00.000Z", timeZone: ZONE, items: [{ id: "primary" }] } }]);
    expect((await read(fetchFn, { user: B })).days[0].busy).toEqual([]); expect(asked[1].token).toBe("Bearer at-b");
  });
  it("puts times in order, joins what overlaps, and cuts at midnight", async () => {
    connect(A); const { fetchFn } = google(busy(
      ["2027-01-05T20:00:00Z", "2027-01-05T21:00:00Z"], ["2027-01-05T16:00:00Z", "2027-01-05T18:00:00Z"], ["2027-01-05T16:30:00Z", "2027-01-05T17:00:00Z"], ["2027-01-05T18:00:00Z", "2027-01-05T18:15:00Z"], ["2027-01-05T22:00:00Z", "2027-01-05T22:00:00Z"],
      ["2027-01-05T23:30:00-07:00", "2027-01-06T01:00:00-07:00"], ["2027-01-07T00:00:00-07:00", "2027-01-08T00:00:00-07:00"], ["2027-01-08T22:00:00-07:00", "2027-01-09T00:00:00-07:00"]));
    expect((await read(fetchFn, { from: "2027-01-05", to: "2027-01-09" })).days.map((d) => d.busy)).toEqual([["09:00-11:15", "13:00-14:00", "23:30-24:00"], ["00:00-01:00"], ["all day"], ["22:00-24:00"], []]);
  });
  it("holds on the days when the clock changes", async () => {
    connect(A); const { asked, fetchFn } = google(busy(["2027-03-14T15:00:00Z", "2027-03-14T16:00:00Z"], ["2027-03-15T15:00:00Z", "2027-03-15T16:00:00Z"]));
    expect((await read(fetchFn, { from: "2027-03-13", to: "2027-03-15" })).days.map((d) => d.busy)).toEqual([[], ["09:00-10:00"], ["09:00-10:00"]]);
    expect(asked[0].body).toMatchObject({ timeMin: "2027-03-13T07:00:00.000Z", timeMax: "2027-03-16T06:00:00.000Z" });
  });
  it("takes one to fourteen real days", async () => {
    connect(A); const { asked, fetchFn } = google(busy(), busy());
    for (const [from, to] of [["2027-01-05", "2027-01-04"], ["2027-01-05", "2027-01-19"], ["2027-02-30", "2027-03-01"], ["2027-02-25", "2027-02-30"], ["2027-01-05", "2027-02-30"], ["2027-13-01", "2027-13-01"], ["tomorrow", "tomorrow"]]) await expectHttpError(read(fetchFn, { from, to }), 400, "bad_range");
    expect(asked).toHaveLength(0); expect((await read(fetchFn, { from: "2027-01-05", to: "2027-01-18" })).days).toHaveLength(14); expect((await read(fetchFn)).days).toHaveLength(1);
  });
});

describe("the token", () => {
  it("is made new before it ends, and kept sealed", async () => {
    for (const expires_at of ["2027-01-04T11:00:00Z", "2027-01-04T12:00:59Z", "unknown"]) {
      db = calendarDb(); connect(B); connect(A, { expires_at }); const { asked, fetchFn } = google(fresh(), busy()); expect((await read(fetchFn)).days[0].busy).toEqual([]);
      if (expires_at === "unknown") { expect(asked).toHaveLength(2); continue; }
      expect(asked[0]).toEqual({ url: TOKEN_URL, token: null, body: { client_id: "client-1", client_secret: "secret-1", grant_type: "refresh_token", refresh_token: "rt-a" } }); expect(asked[1].token).toBe("Bearer at-new");
      expect(kept()).toEqual({ access_token: "at-new", refresh_token: "rt-a", expires_at: "2027-01-04T12:59:59.000Z", scope: CALENDAR_SCOPE, lost_at: null }); expect(kept(B).access_token).toBe("at-b"); expect(JSON.stringify(db.tables)).not.toMatch(/at-new|rt-a/);
    }
  });
  it("is made new once when Google does not take it, and a new refresh token replaces the old one", async () => {
    connect(A); const { asked, fetchFn } = google(new Response(null, { status: 401 }), fresh({ refresh_token: "rt-new" }), busy()); await read(fetchFn);
    expect(asked.map((q) => q.url)).toEqual([FREE_BUSY_URL, TOKEN_URL, FREE_BUSY_URL]); expect(kept()).toMatchObject({ access_token: "at-new", refresh_token: "rt-new" });
    const again = google(new Response(null, { status: 401 }), fresh({ access_token: "at-3" }), new Response(null, { status: 401 })); await expectHttpError(read(again.fetchFn), 502, "calendar_unavailable"); expect(again.asked).toHaveLength(3);
  });
  it("is lost when Google says so: nobody asks again until the person connects again", async () => {
    connect(B); connect(A, { expires_at: "2027-01-04T11:00:00Z" }); const { asked, fetchFn } = google(fresh({ error: "invalid_grant", access_token: undefined }, 400));
    await expectHttpError(read(fetchFn), 409, "calendar_lost"); expect(await readCalendarStatus(db.client, A)).toEqual({ configured: true, connected: true, lost: true }); expect(await readCalendarStatus(db.client, B)).toMatchObject({ lost: false });
    await expectHttpError(read(fetchFn), 409, "calendar_lost"); expect(asked).toHaveLength(1);
  });
  it("of a person who connects again at the same moment stays", async () => {
    for (const answer of [fresh({ error: "invalid_grant", access_token: undefined }, 400), fresh()]) {
      db = calendarDb(); connect(A, { expires_at: "2027-01-04T11:00:00Z" });
      const { fetchFn } = google(busy()), racing = (async (url: string, init?: RequestInit) => { if (url !== TOKEN_URL) return fetchFn(url, init); db.tables.calendar_connections = []; connect(A, { access_token: "at-again" }); return answer; }) as unknown as typeof fetch;
      await read(racing).catch(() => undefined); expect(kept()).toMatchObject({ access_token: "at-again", lost_at: null });
    }
  });
  it("is not marked as lost by another trouble", async () => {
    for (const answer of [fresh({ error: "invalid_client", access_token: undefined }, 401), fresh({ error: "invalid_request", access_token: undefined }, 400), fresh({ error: "invalid_grant" }, 503), new Response("<html>"), new Response(null, { status: 503 }), new TypeError("offline")]) {
      db = calendarDb(); connect(A, { expires_at: "2027-01-04T11:00:00Z" }); await expectHttpError(read(google(answer, busy()).fetchFn), 502, "calendar_unavailable"); expect(kept().lost_at).toBeNull();
    }
  });
});

describe("without an answer", () => {
  it("never says that a person is free", async () => {
    connect(A);
    for (const answer of [new TypeError("offline"), new Response("<html>"), new Response(null, { status: 403 }), Response.json({ calendars: { primary: { busy: [] } } }, { status: 500 }), Response.json({ calendars: {} }), Response.json({}), Response.json({ calendars: { primary: { errors: [{ reason: "notFound" }], busy: [] } } }), Response.json({ calendars: { primary: { busy: [{ start: "soon", end: "later" }] } } }), Response.json({ calendars: { primary: {} } })])
      { const { asked, fetchFn } = google(answer, fresh(), busy()); await expectHttpError(read(fetchFn), 502, "calendar_unavailable"); expect(asked).toHaveLength(1); }
    await expectHttpError(read(google().fetchFn, { zone: "Mars/Base" }), 502, "calendar_unavailable");
  });
  it("asks Google nothing without a connection, a key or the settings", async () => {
    const { asked, fetchFn } = google(); connect(B); await expectHttpError(read(fetchFn), 404, "calendar_not_connected");
    connect(A, { lost_at: "2027-01-01T00:00:00Z" }); await expectHttpError(read(fetchFn), 409, "calendar_lost");
    db.tables.calendar_connections = [{ user_id: A, oauth: "not sealed", lost_at: null }]; await expectHttpError(read(fetchFn), 502, "calendar_unavailable");
    db.fail("calendar_connections select"); await expectHttpError(read(fetchFn), 502, "calendar_unavailable");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", ""); await expectHttpError(read(fetchFn), 404, "calendar_off"); expect(asked).toHaveLength(0);
  });
});
