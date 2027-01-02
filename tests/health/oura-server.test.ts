import { beforeEach, describe, expect, it, vi } from "vitest";
import { openOauth } from "@/lib/server/crypto";
import { accessTokenFor, completeOura, ouraAuthorizeUrl, pullTwoDays } from "@/lib/server/oura";
import { chainOf, dbOk, jsonRes, sealPair, stubOuraEnv, tokenRes } from "./_oura_harness";

beforeEach(stubOuraEnv);
function connectDb(stateRow: { user_id: string } | null, existing: { id: string } | null = null) {
  const updateRow = vi.fn((_r: unknown) => chainOf(() => dbOk({ id: existing?.id })));
  const insertRow = vi.fn((_r: unknown) => chainOf(() => dbOk({ id: "src-new" })));
  const admin = { from: vi.fn((t: string) => t === "oauth_states" ? { update: () => chainOf(() => dbOk(stateRow)) }
    : { select: () => chainOf(() => dbOk(existing)), update: updateRow, insert: insertRow }) } as never;
  return { admin, updateRow, insertRow };
}
type Write = { data: unknown; error: unknown };
function tokenStore(initial: string, writes: (Write | "apply")[] = [], counts = { accepted: 0, updated: 0, skipped: 0 }) {
  const state = { oauth: initial as string | null, writes: 0 };
  const eqOauth = vi.fn((_c: string, exp: string, row: { oauth: string }) => ({ select: async () => {
    const s = writes[state.writes++];
    if (s && s !== "apply") return s;
    if (state.oauth !== exp) return { data: [], error: null };
    state.oauth = row.oauth; return { data: [{ id: "src" }], error: null };
  } }));
  const from = vi.fn((t: string) => t === "user_settings" ? { select: () => chainOf(() => dbOk({ time_zone: "America/New_York" })) }
    : { select: () => chainOf(() => dbOk(state.oauth ? { oauth: state.oauth } : null)),
      update: (r: { oauth: string }) => ({ eq: () => ({ eq: (c: string, e: string) => eqOauth(c, e, r) }) }) });
  const rpc = vi.fn(async (n: string) => dbOk(n === "health_ingest_event" ? [{ id: "ev-o", is_new: true }] : [counts]));
  return { admin: { from, rpc } as never, state, rpc, eqOauth };
}

describe("Oura server", () => {
  const row = (oauth: string) => ({ id: "src", user_id: "u", oauth });
  const fresh = () => vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => tokenRes("at1", "rt1"));

  it("builds authorize URL without secret and handles completeOura connect/reconnect/errors", async () => {
    const u = new URL(ouraAuthorizeUrl("abc"));
    expect([u.origin + u.pathname, ...["client_id", "response_type", "scope", "state"].map((k) => u.searchParams.get(k)),
      u.search.includes("secret")]).toEqual(["https://cloud.ouraring.com/oauth/authorize", "cid", "code", "daily", "abc", false]);
    const first = connectDb({ user_id: "user-1" }), fetchFn = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => tokenRes());
    expect(await completeOura(first.admin, { state: "good", code: "c", userId: "user-1" }, { fetchFn })).toEqual({ sourceId: "src-new" });
    const stored = first.insertRow.mock.calls[0][0] as { oauth: string };
    expect([String((fetchFn.mock.calls[0][1] as RequestInit).body).includes("client_secret=secret"),
      stored.oauth.includes("access_token"), openOauth(stored.oauth).access_token, first.insertRow.mock.calls[0][0],
      first.updateRow.mock.calls.length]).toEqual([true, false, "at",
      expect.objectContaining({ user_id: "user-1", kind: "oura", revoked_at: null }), 0]);
    const again = connectDb({ user_id: "user-1" }, { id: "src-o" });
    expect(await completeOura(again.admin, { state: "good", code: "c", userId: "user-1" }, { fetchFn })).toEqual({ sourceId: "src-o" });
    expect([again.updateRow.mock.calls[0][0], again.insertRow.mock.calls.length])
      .toEqual([expect.objectContaining({ revoked_at: null }), 0]);
    const bad = connectDb(null);
    await expect(completeOura(bad.admin, { state: "nope", code: "c", userId: "user-1" })).rejects.toMatchObject({ status: 400, code: "bad_state" });
    expect([bad.insertRow, bad.updateRow].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    // The state is looked up with the signed-in account and with this service.
    const eq = vi.fn(), states = { eq: (...f: unknown[]) => { eq(...f); return states; }, is: () => states, gt: () => states, select: () => states, maybeSingle: () => dbOk(null) };
    await expect(completeOura({ from: () => ({ update: () => states }) } as never, { state: "s", code: "c", userId: "user-2" })).rejects.toMatchObject({ code: "bad_state" });
    expect(eq.mock.calls).toEqual([["state_hash", expect.any(String)], ["provider", "oura"], ["user_id", "user-2"]]);
    const failFetch = vi.fn(async () => new Response("nope", { status: 400 }));
    await expect(completeOura(connectDb({ user_id: "user-1" }).admin, { state: "good", code: "c", userId: "user-1" }, { fetchFn: failFetch }))
      .rejects.toMatchObject({ status: 502, code: "exchange_failed" });
  });

  it("requires both consent and an explicit grant, preserves it on refresh, and honors reductions", async () => {
    const issue = (scope?: string) => async () => jsonRes({ access_token: "at", refresh_token: "rt", scope });
    const connect = async (state: string, scope?: string, redirectScope?: string) => {
      const db = connectDb({ user_id: "user-1" });
      await completeOura(db.admin, { state, code: "c", userId: "user-1", redirectScope }, { fetchFn: issue(scope) });
      return (db.insertRow.mock.calls[0][0] as { oauth: string }).oauth;
    };
    expect(openOauth(await connect("good.path", "daily spo2")).scope).toBe("daily");
    expect(openOauth(await connect("good.path.spo2")).scope).toBe("daily");
    expect(openOauth(await connect("good.path.spo2", undefined, "daily spo2")).scope).toBe("daily spo2");
    expect(openOauth(await connect("good.path.spo2", "daily", "daily spo2")).scope).toBe("daily");
    const stored = tokenStore(await connect("good.path.spo2", "daily spo2"));
    for (const [scope, expected] of [[undefined, "daily spo2"], ["daily", "daily"], ["daily spo2", "daily"]]) {
      await accessTokenFor(stored.admin, row(stored.state.oauth!), { force: true, fetchFn: issue(scope) });
      expect(openOauth(stored.state.oauth!).scope).toBe(expected);
    }
  });

  it("rotates tokens via CAS, pulls two days in account zone, deduplicates 401 refreshes, and retries writes", async () => {
    const now = new Date("2026-09-15T14:00:00Z");
    expect(await accessTokenFor({ from: vi.fn() } as never, row(sealPair("at", "rt", "2026-09-15T23:00:00Z")), { now })).toBe("at");
    const old = sealPair("at", "rt", "2026-09-15T14:01:00Z"), rot = tokenStore(old), rotFetch = fresh();
    expect(await accessTokenFor(rot.admin, row(old), { fetchFn: rotFetch, now })).toBe("at1");
    expect(rot.eqOauth).toHaveBeenCalledWith("oauth", old, expect.anything());
    expect(String((rotFetch.mock.calls[0][1] as RequestInit).body)).toContain("grant_type=refresh_token");

    const pull = tokenStore(sealPair(), [], { accepted: 4, updated: 0, skipped: 2 });
    const pullFetch = vi.fn(async (url: string | URL | Request) => {
      const p = String(url);
      if (p.includes("daily_activity")) return jsonRes({ data: [{ id: "a1", day: "2026-09-14", steps: 9000, active_calories: 400 }] });
      if (p.includes("daily_readiness")) return jsonRes({ data: [{ id: "r1", day: "2026-09-14", score: 70 }] });
      return jsonRes({ data: [{ id: "s1", day: "2026-09-14", bedtime_start: "2026-09-13T23:00:00Z",
        bedtime_end: "2026-09-14T07:00:00Z", total_sleep_duration: 26640, time_in_bed: 29160 }] });
    });
    expect(await pullTwoDays(pull.admin, row(pull.state.oauth!), "2026-09-15", { fetchFn: pullFetch }))
      .toEqual({ inserted: 4, updated: 0, skipped: 2 });
    const q = String(pullFetch.mock.calls[0][0]);
    const applied = pull.rpc.mock.calls.find((c) => c[0] === "health_ingest_apply") as unknown as
      [string, { p_samples: { type: string; tz: string }[] }];
    expect([q.includes("start_date=2026-09-13"), q.includes("end_date=2026-09-15"),
      applied[1].p_samples.filter((x) => x.type === "sleep_asleep").map((x) => x.tz)]).toEqual([true, true, ["America/New_York"]]);

    const store = tokenStore(sealPair("at0", "rt0")); let exchanges = 0;
    const f401 = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("/oauth/token")) {
        expect(String(init?.body)).toContain("refresh_token=rt0"); return tokenRes(`at${++exchanges}`, `rt${exchanges}`);
      }
      return new Headers(init?.headers).get("authorization") === "Bearer at0" ? new Response("", { status: 401 }) : jsonRes({ data: [] });
    });
    await pullTwoDays(store.admin, row(store.state.oauth!), "2026-09-15", { fetchFn: f401 });
    expect([exchanges, openOauth(store.state.oauth!).refresh_token]).toEqual([1, "rt1"]);

    const other = tokenStore(sealPair("at0", "rt0")), stale = other.state.oauth!, unused = vi.fn();
    other.state.oauth = sealPair("fresh", "rt9");
    expect([await accessTokenFor(other.admin, row(stale), { fetchFn: unused, force: true }), unused.mock.calls.length])
      .toEqual(["fresh", 0]);
    const fail = { data: null, error: { message: "boom" } };
    for (const [exp, writes, swap, want] of [
      ["2026-09-15T14:01:00Z", [{ data: [], error: null }], sealPair("winner", "rtw"), "winner"],
      ["2099-01-01T00:00:00Z", [fail, "apply"], null, "at1"],
    ] as [string, (Write | "apply")[], string | null, string][]) {
      const s = tokenStore(sealPair("at0", "rt0", exp), writes), passed = s.state.oauth!;
      if (swap) s.state.oauth = swap;
      expect(await accessTokenFor(s.admin, row(passed), { fetchFn: fresh(), now, force: !swap })).toBe(want);
      if (!swap) expect(openOauth(s.state.oauth!).refresh_token).toBe("rt1");
    }
    const dead = tokenStore(sealPair("at0", "rt0"), [fail, fail]);
    await expect(accessTokenFor(dead.admin, row(dead.state.oauth!), { fetchFn: fresh(), force: true }))
      .rejects.toMatchObject({ status: 500, code: "token_store_failed" });
    expect(dead.state.writes).toBe(2);
  });
});
