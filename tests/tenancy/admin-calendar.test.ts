/** Spec 3.5 canary for `/api/calendar` and its callback: Google's answer goes to the account that asked, and to no other. */
import "./local-only";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readBusyTimes } from "@/lib/server/calendar-busy";
import { openOauth } from "@/lib/server/crypto";
import { HAS_BRANCH, HAS_DB, adminClient, anonClient, authReq, must, mustInsert, pair, resetRateLimits, rowsOf, snapB } from "./_admin-canary-helpers";

const { GET, POST, DELETE } = await import("@/app/api/calendar/route");
const { GET: callback } = await import("@/app/api/calendar/callback/route");
const SCOPE = "https://www.googleapis.com/auth/calendar.freebusy", canary = `calendar canary ${randomUUID()}`;

describe.skipIf(!HAS_BRANCH || !HAS_DB)("the calendar connection of each account (canary)", () => {
  const real = globalThis.fetch, asked: string[] = [], shown: (string | null)[] = [];
  const clear = async ({ a, b }: { a: { id: string }; b: { id: string } }) => {
    for (const table of ["calendar_connections", "oauth_states"]) await must(adminClient().from(table).delete().in("user_id", [a.id, b.id]));
  };
  const c = pair({ cookies: true, unstub: true, teardown: clear, setup: async (p) => { await clear(p); await mustInsert("calendar_connections", { user_id: p.b.id, oauth: canary }); } });
  const call = (cookie: string, method: "GET" | "POST" | "DELETE", body?: unknown) => ({ GET, POST, DELETE })[method](authReq({ cookie }, "/api/calendar", { method, body }));
  const state = async (cookie: string) => new URL(((await (await call(cookie, "POST", { returnTo: "/settings" })).json()) as { url: string }).url).searchParams.get("state") ?? "";
  const back = async (cookie: string, s: string) => (await callback(new Request(`https://app.test/api/calendar/callback?state=${s}&code=c`, { headers: { cookie } }))).headers.get("location");
  beforeEach(() => {
    resetRateLimits(); asked.length = 0; shown.length = 0;
    for (const [k, v] of Object.entries({ HEALTH_TOKEN_KEY: randomBytes(32).toString("base64"), GOOGLE_CALENDAR_CLIENT_ID: "cid", GOOGLE_CALENDAR_CLIENT_SECRET: "secret", GOOGLE_CALENDAR_REDIRECT_URI: "https://app.test/api/calendar/callback" })) vi.stubEnv(k, v);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://www.googleapis.com/calendar/")) { shown[shown.length] = new Headers(init?.headers).get("authorization"); return Response.json({ calendars: { primary: { busy: [{ start: "2027-01-05T09:00:00Z", end: "2027-01-05T10:00:00Z" }] } } }); }
      if (!url.startsWith("https://oauth2.googleapis.com/")) return real(input, init);
      asked[asked.length] = url; return Response.json({ access_token: "at-a", refresh_token: "rt-a", expires_in: 3599, scope: SCOPE });
    });
  });
  afterAll(() => { vi.unstubAllGlobals(); });

  it("connects A, twice over, and forgets A; B keeps its own row", () => snapB(c.b.id, async () => {
    for (const round of [1, 2]) expect(await back(c.aCookie, await state(c.aCookie)), String(round)).toBe("https://app.test/settings?calendar=connected");
    const rows = await rowsOf("calendar_connections", c.a.id, "*", adminClient()) as { oauth: string; lost_at: string | null }[];
    expect(rows).toHaveLength(1); expect([openOauth(rows[0].oauth).refresh_token, rows[0].lost_at]).toEqual(["rt-a", null]);
    expect(await (await call(c.aCookie, "GET")).json()).toEqual({ configured: true, connected: true, lost: false });
    expect(await (await call(c.aCookie, "DELETE")).json()).toEqual({ revoked: true });
    expect(await (await call(c.aCookie, "GET")).json()).toEqual({ configured: true, connected: false, lost: false });
  }));
  it("does nothing with A's state where B is signed in", () => snapB(c.b.id, async () => {
    const mine = await state(c.aCookie); expect(await back(c.bCookie, mine)).toBe("https://app.test/settings?calendar=bad_state"); expect(await back("", mine)).toBe("https://app.test/settings?calendar=signed_out");
    expect(asked).toEqual([]); expect(await rowsOf("calendar_connections", c.a.id, "*", adminClient())).toEqual([]);
  }));
  it("reads A's busy times with A's tokens, and makes only those new", () => snapB(c.b.id, async () => {
    await back(c.aCookie, await state(c.aCookie)); const later = new Date(Date.now() + 7_200_000);
    expect((await readBusyTimes(adminClient(), c.a.id, { from: "2027-01-05", to: "2027-01-05" }, "UTC", { now: later })).days[0].busy).toEqual(["09:00-10:00"]);
    expect([asked.length, shown]).toEqual([2, ["Bearer at-a"]]); const [row] = await rowsOf("calendar_connections", c.a.id, "oauth", adminClient()) as { oauth: string }[];
    expect(Date.parse(openOauth(row.oauth).expires_at)).toBeGreaterThan(later.getTime()); await call(c.aCookie, "DELETE");
  }));
  it("shows the row to no client, not even its owner's", async () => {
    for (const client of [c.asA, c.asB, anonClient()]) {
      expect((await client.from("calendar_connections").select("user_id")).error).not.toBeNull();
      expect((await client.from("calendar_connections").delete().eq("user_id", c.b.id)).error).not.toBeNull();
    }
    expect((await c.asB.from("calendar_connections").update({ oauth: "x" }).eq("user_id", c.b.id)).error).not.toBeNull();
    expect(await rowsOf("calendar_connections", c.b.id, "oauth", adminClient())).toEqual([{ oauth: canary }]);
  });
});
