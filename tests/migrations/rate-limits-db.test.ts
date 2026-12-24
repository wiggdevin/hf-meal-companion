// Scale S2 (20261218090000): rate_limits static contract and shared-limiter DB behavior.
import "../tenancy/local-only";
import { describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, anonClient, runSql } from "../helpers/supabase";
import { cnt, expectLiveSafe, expectSvcOnly, fnExec, migPair, seq, sqlCode, tblPriv, tx } from "./_mig-b-helpers";

const [UP, DOWN] = migPair("20261218090000_rate_limits.sql");
type Hit = { allowed: boolean; remaining: number; reset_at: string };
const mk = (p: string) => `test:${p}:${crypto.randomUUID()}`;
const hit = async (p_key: string, p_limit: number, p_window_seconds = 60): Promise<Hit> => {
  const { data, error } = await adminClient().rpc("rate_limit_hit", { p_key, p_limit, p_window_seconds });
  if (error) throw new Error(error.message); return (data as Hit[])[0];
};
/** The hits of one run, all counted in one window. A run that crossed the end of a window is thrown away and repeated
 *  once, just after that boundary; `run` takes a new key each time. A second crossing fails, so a function that moves
 *  its window on every hit cannot pass. */
const inOneWindow = async (run: () => Promise<Hit[]>): Promise<Hit[]> => {
  const windows = (hits: Hit[]) => new Set(hits.map((h) => h.reset_at)).size;
  const first = await run(), hits = windows(first) === 1 ? first : await run();
  expect(windows(hits)).toBe(1);
  return hits;
};
describe("20261218090000 rate_limits (text)", () => {
  it("is live-safe and service_role only", () => {
    for (const f of [UP, DOWN]) expectLiveSafe(f);
    expectSvcOnly(sqlCode(UP), "public.rate_limit_hit(text, integer, integer)");
    for (const s of ["primary key (key, window_start)", "force row level security",
      "revoke all on table public.rate_limits from public, anon, authenticated"]) expect(sqlCode(UP)).toContain(s);
  });
  it("counts in one INSERT .. ON CONFLICT DO UPDATE .. RETURNING statement", () => expect(sqlCode(UP)).toMatch(
    /insert into public\.rate_limits[\s\S]*?on conflict \(key, window_start\)\s+do update[\s\S]*?returning r\.count into v_count;/));
});
describe.skipIf(!HAS_DB || !HAS_BRANCH)("20261218090000 rate_limits (database)", () => {
  it("allows exactly `limit` hits, then refuses, and reports remaining and the window's reset", async () => {
    let [key, startedAt] = ["", 0];
    const hits = await inOneWindow(async () => {
      [key, startedAt] = [mk("seq"), Date.now()];
      const run: Hit[] = []; for (let i = 0; i < 5; i++) run.push(await hit(key, 3)); return run;
    });
    expect([hits.map((h) => h.allowed), hits.map((h) => h.remaining)]).toEqual([[true, true, true, false, false], [2, 1, 0, 0, 0]]);
    expect([Date.parse(hits[0].reset_at) > startedAt, Date.parse(hits[0].reset_at) % 60_000]).toEqual([true, 0]);
    expect(runSql(`select count from public.rate_limits where key = '${key}'`)).toBe("4");
  });
  it("N parallel hits never allow more than the limit", async () => {
    const hits = await inOneWindow(() => { const key = mk("par"); return Promise.all(seq(40, () => hit(key, 10))); });
    expect([hits.length, hits.filter((r) => r.allowed).length]).toEqual([40, 10]);
  });
  it("keys are independent: one caller's flood leaves another's window untouched", async () => {
    const [a, b] = [mk("a"), mk("b")]; for (let i = 0; i < 3; i++) await hit(a, 2);
    expect((await hit(b, 2)).allowed).toBe(true);
  });
  it("a key's new window deletes its older windows; the sweep deletes other expired rows", async () => {
    const [key, stale] = [mk("old"), mk("stale")];
    runSql(`insert into public.rate_limits (key, window_start, count, expires_at) values ` +
      `('${key}', now() - interval '2 hours', 5, now() - interval '1 hour'), ` +
      `('${stale}', now() - interval '2 hours', 5, now() - interval '1 hour')`);
    await hit(key, 5); expect(runSql(`select ${cnt("public.rate_limits", `key = '${key}'`)}`)).toBe("1");
    const { data, error } = await adminClient().rpc("rate_limits_sweep", { p_max: 5000 });
    expect([error, Number(data) >= 1, runSql(`select ${cnt("public.rate_limits", `key = '${stale}'`)}`)]).toEqual([null, true, "0"]);
  });
  it("refuses bad arguments", async () => {
    for (const args of [{ p_key: "", p_limit: 1, p_window_seconds: 60 }, { p_key: "k", p_limit: 0, p_window_seconds: 60 },
      { p_key: "k", p_limit: 1, p_window_seconds: 0 }]) expect((await adminClient().rpc("rate_limit_hit", args)).error?.code).toBe("22023");
  });
  it("no client role can call it or read the table", async () => {
    expect((await anonClient().rpc("rate_limit_hit", { p_key: "x", p_limit: 1, p_window_seconds: 60 })).error).not.toBeNull();
    for (const r of ["anon", "authenticated"]) expect(runSql(`select ${fnExec(r, "public.rate_limit_hit(text,integer,integer)")} ` +
      `or ${fnExec(r, "public.rate_limits_sweep(integer)")} or ${tblPriv(r, "public.rate_limits", "select")}`)).toBe("f");
  });
  it("the down file reverses it and the up file re-applies (inside a rolled-back transaction)", () => {
    const out = tx(DOWN, "select to_regclass('public.rate_limits') is null;", UP, "select to_regclass('public.rate_limits') is not null;");
    expect(out.split("\n").filter((l) => l === "t" || l === "f")).toEqual(["t", "t"]);
  });
});
