/** Phase 18 W6: 20261219090000 `food_signal_events` (W070: service-role writer; local-only). */
import "../tenancy/local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, runSql, userClient, type TestUser } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";
import { expectRoundTrip, expectTimeouts, hasAll } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20261219090000_food_signal_events.sql");
const T = "food_signal_events";
const evt = (over: Record<string, unknown> = {}) => ({
  client_event_id: crypto.randomUUID(), slate_id: crypto.randomUUID(), at: new Date().toISOString(),
  local_date: new Date().toISOString().slice(0, 10), surface: "swap_sheet", kind: "picked", occasion: "dinner",
  chosen_key: "food:salmon", offered_keys: ["food:salmon", "catalog:1234", "food:tofu"], ranking_version: "o2.1", ...over });
describe("20261219090000 food_signal_events (text)", () => {
  it("is live-safe, reversible, owner-only, and separates Not-this from taste dislikes", () => {
    expectTimeouts([UP, DOWN]); const c = sqlCode(UP);
    expect(sqlCode(DOWN)).toContain(`drop table if exists public.${T};`);
    hasAll(c, ["constraint food_signal_events_offered check (chosen_key = any (offered_keys))",
      "kind in ('picked', 'swapped_away', 'not_this', 'added')",
      "revoke all on function public.food_signal_events_purge(integer) from public, anon, authenticated;",
      `grant select on table public.${T} to authenticated, service_role;`]);
    expect(c).toMatch(/cardinality\(p_keys\) between 1 and 8/);
    expect(c).toMatch(/record_food_signals\(p_events jsonb\)[\s\S]*?security invoker/);
    expect(c).not.toMatch(/dislike|user_settings|diet_prefs/i);
    expect(c).not.toMatch(/grant [^;]*(update|delete)[^;]* to authenticated/);
    const g = /grant insert \(([^)]*)\)/.exec(c)?.[1] ?? "";
    expect([g.includes("offered_keys"), g.includes("created_at")]).toEqual([true, false]);
  });
});
describe.skipIf(!HAS_DB || !HAS_BRANCH)("20261219090000 food_signal_events (database)", () => {
  let [[a, b], [asA, asB]] = [[], []] as [TestUser[], SupabaseClient[]];
  const rowsOf = async (u: string) => {
    const { data, error } = await adminClient().from(T).select("*").eq("user_id", u);
    if (error) throw new Error(error.message); return data ?? [];
  };
  const clear = () => runSql(`delete from public.${T} where user_id in ('${a.id}','${b.id}')`);
  const rec = (p_events: unknown[], u: TestUser = a) => adminClient().rpc("record_food_signals_for", { p_user_id: u.id, p_events });
  const tryIns = async (over: Record<string, unknown> = {}, c: SupabaseClient = adminClient(), extra: Record<string, unknown> = {}) =>
    (await c.from(T).insert({ ...evt(over), user_id: a.id, ...extra })).error?.code;
  const ok1 = (rejected = 0) => [{ inserted: 1, duplicates: 0, rejected }];
  beforeAll(async () => {
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    [asA, asB] = await Promise.all([userClient(a), userClient(b)]); clear();
  });
  afterAll(clear);
  it("stores offered events, rejects unoffered/bad slates, enforces RLS, isolates Not-this, purges & round-trips", async () => {
    const sent = evt({ kind: "swapped_away", chosen_key: "food:tofu" }); expect((await rec([sent])).data).toEqual(ok1());
    expect((await rowsOf(a.id)).find((r) => r.client_event_id === sent.client_event_id)).toMatchObject({ user_id: a.id,
      kind: "swapped_away", chosen_key: "food:tofu", offered_keys: sent.offered_keys, slate_id: sent.slate_id, occasion: "dinner" });
    expect((await rec([sent, sent])).data).toEqual([{ inserted: 0, duplicates: 2, rejected: 0 }]);
    expect((await rowsOf(a.id)).filter((r) => r.client_event_id === sent.client_event_id)).toHaveLength(1);
    expect((await rec([evt({ kind: "not_this", chosen_key: "food:liver" }), evt()])).data).toEqual(ok1(1));
    expect([await tryIns({ chosen_key: "food:liver" }), (await rowsOf(a.id)).filter((r) => r.chosen_key === "food:liver")])
      .toEqual(["23514", []]);
    const nine = Array.from({ length: 9 }, (_, i) => `catalog:${i + 1}`);
    for (const offered_keys of [nine, ["food:salmon", "food:salmon"], ["food:salmon", "Salmon fillet"]]) {
      expect(await tryIns({ offered_keys })).toBe("23514");
    }
    expect([(await asB.from(T).select("id").eq("client_event_id", sent.client_event_id)).data, await tryIns({}, asB)])
      .toEqual([[], "42501"]);
    const before = await rowsOf(a.id);
    expect((await asB.rpc("record_food_signals", { p_events: [{ ...evt(), user_id: a.id }] })).error?.code).toBe("42501");
    expect((await asB.rpc("record_food_signals_for", { p_user_id: a.id, p_events: [evt()] })).error?.code).toBe("42501");
    await rec([{ ...evt(), user_id: a.id }], b); expect(await rowsOf(a.id)).toEqual(before);
    expect((await asA.from(T).update({ kind: "picked" }).eq("client_event_id", sent.client_event_id).select("id")).data ?? [])
      .toEqual([]);
    runSql(`insert into public.user_settings (user_id,first_opened_at,diet_prefs) values ` +
      `('${a.id}',now(),'{"taste":{"dislikes":["f:okra"]}}') on conflict (user_id) do update set diet_prefs=excluded.diet_prefs`);
    const prefs = () => runSql(`select coalesce(diet_prefs::text,'null') from public.user_settings where user_id='${a.id}'`);
    const p0 = prefs(); expect((await rec([evt({ kind: "not_this", surface: "plan_sheet" })])).data).toEqual(ok1());
    expect([prefs(), p0.includes('"dislikes": ["f:okra"]'), await tryIns({ kind: "dislike" })]).toEqual([p0, true, "23514"]);
    const bad = [{ kind: "dislike" }, { surface: "coach" }, { occasion: "brunch" },
      { offered_keys: ["food:salmon", "food:salmon"] }, { chosen_key: "catalog:0", offered_keys: ["catalog:0"] },
      { ranking_version: "Bad Version" }, { offered_keys: null }, { slate_id: null }].map((o) => evt(o));
    expect((await rec([...bad, evt()])).data).toEqual(ok1(bad.length));
    const fut = new Date(Date.now() + 3 * 365 * 24 * 60 * 60 * 1000).toISOString();
    const row = { at: fut, local_date: fut.slice(0, 10) };
    for (const c of [asA, adminClient()]) expect(await tryIns(row, c, { created_at: fut })).toBe("42501");
    expect(await tryIns(row)).toBe("23514");
    for (const batch of [[], Array.from({ length: 21 }, () => evt())]) expect((await rec(batch)).error?.code).toBe("22023");
    const [old, young] = [crypto.randomUUID(), crypto.randomUUID()];
    for (const [id, d] of [[old, 181], [young, 179]] as const) {
      runSql(`insert into public.${T} (user_id,client_event_id,slate_id,at,local_date,surface,kind,occasion,chosen_key,offered_keys,` +
        `ranking_version,created_at) values ('${b.id}','${id}',gen_random_uuid(),now()-interval '${d} days',` +
        `(now()-interval '${d} days')::date,'swap_sheet','picked','lunch','food:rice','{food:rice}','o2.1',now()-interval '${d} days')`);
    }
    expect((await asA.rpc("food_signal_events_purge", { p_max: 100 })).error).not.toBeNull();
    const { data, error } = await adminClient().rpc("food_signal_events_purge", { p_max: 5000 });
    const left = (await rowsOf(b.id)).map((r) => r.client_event_id);
    expect([error, Number(data) >= 1, left.includes(young), left.includes(old)]).toEqual([null, true, true, false]);
    expectRoundTrip(DOWN, UP, `to_regclass('public.${T}')`);
  });
});
