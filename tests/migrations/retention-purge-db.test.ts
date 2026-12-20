// W044 (20270105100000 indexes, 20270105100100 retention purges). Runs sequentially (--no-file-parallelism).
import "../tenancy/local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, runSql, userClient, type TestUser } from "../helpers/supabase";
import { cnt, expectLiveSafe, expectSvcOnly, firstRow, ins, migPair, sqlCode } from "./_mig-b-helpers";

const [IDX, IDX_DOWN] = migPair("20270105100000_scale4_indexes_concurrently.sql");
const [UP, DOWN] = migPair("20270105100100_scale4_retention_purge.sql");
const stmts = (s: string) => sqlCode(s).split(";").map((x) => x.trim()).filter(Boolean);
const PURGES = ["client_timings_purge", "ai_calls_purge", "job_runs_purge", "recipe_plan_previews_purge"];
const [CT, JR, RP] = ["public.client_timings", "public.job_runs", "public.recipe_plan_previews"];
describe("20270105100000 scale4 indexes (text)", () => {
  it("holds nothing but CREATE INDEX CONCURRENTLY IF NOT EXISTS, outside any transaction", () => {
    const up = stmts(IDX); expect(up).toHaveLength(4); for (const s of up) expect(s).toMatch(/^create index concurrently if not exists /);
    expect(sqlCode(IDX)).not.toMatch(/\b(begin|commit|set local)\b/i);
    for (const f of ["on public.ai_calls (provider, model_id, status, created_at)", "on public.log_items (food_ref_id)"])
      expect(sqlCode(IDX)).toContain(f);
  });
  it("the down file drops each one concurrently", () => {
    const down = stmts(IDX_DOWN); expect(down).toHaveLength(4);
    for (const s of down) expect(s).toMatch(/^drop index concurrently if exists public\./);
  });
});
describe("20270105100100 scale4 retention purge (text)", () => {
  it("is live-safe and reversible", () => {
    for (const f of [UP, DOWN]) expectLiveSafe(f);
    for (const fn of PURGES) { expect(sqlCode(DOWN)).toContain(`drop function if exists public.${fn}(integer);`);
      expectSvcOnly(sqlCode(UP), `public.${fn}(integer)`); }
    expect(sqlCode(UP)).not.toMatch(/grant execute [^;]* to (anon|authenticated)/);
  });
  it("every purge is bounded, oldest first and SKIP LOCKED", () => expect([
    sqlCode(UP).match(/limit greatest\(1, least\(coalesce\(p_max, 5000\), 20000\)\)/g)?.length,
    sqlCode(UP).match(/skip locked/g)?.length]).toEqual([4, 4]));
});
describe.skipIf(!HAS_DB || !HAS_BRANCH)("20270105100100 scale4 retention purge (database)", () => {
  let a: TestUser;
  const [TAG, holds]: [string, string[]] = [`w044-${crypto.randomUUID().slice(0, 8)}`, []];
  const purge = async (fn: string, max = 5000) => {
    const { data, error } = await adminClient().rpc(fn, { p_max: max }); if (error) throw new Error(error.message); return Number(data);
  };
  const ret = (t: string, c: string, v: string) => firstRow(ins(t, c, v).slice(0, -1) + " returning id");
  const call = (d: number, res: string | null = null) => ret("public.ai_calls",
    "user_id, purpose, provider, model_id, sdk_version, created_at, spend_reservation_id",
    `'${a.id}', '${TAG}', 'test', 'm', '1', now() - interval '${d} days', ${res ? `'${res}'` : "null"}`);
  const hold = (settled: boolean) => {
    const id = ret("public.ai_spend_reservations", "user_id, day, amount_usd, created_at, expires_at, " +
      "settled_at, actual_usd, settled_by", `'${a.id}', current_date, 0, now(), now() + interval '1 hour', ` +
      `${settled ? "now(), 0, 'client'" : "null, null, null"}`);
    holds.push(id); return id;
  };
  const exists = (t: string, w: string) => runSql(`select ${cnt(`public.${t}`, w)}`) === "1";
  const clear = () => runSql(`delete from public.coach_messages where user_id = '${a.id}' and content = '${TAG}'; ` +
    `delete from public.coach_threads where user_id = '${a.id}' and title = '${TAG}'; delete from public.ai_calls where ` +
    `purpose = '${TAG}'; delete from public.ai_spend_reservations where id in (${holds.map((h) => `'${h}'`).join(", ") || "null"}); ` +
    `delete from ${JR} where job = '${TAG}'; delete from ${CT} where device = '${TAG}'; ` +
    `delete from ${RP} where user_id = '${a.id}' and proof ->> 'tag' = '${TAG}';`);
  beforeAll(async () => { a = await ensureUser("a"); clear(); }); afterAll(() => clear());
  it.each([
    ["ai_calls: keeps a call an unsettled hold names, and lets it go once the hold settles", async () => {
      const open = hold(false); const ids = [call(100, open), call(100, hold(true)), call(100, crypto.randomUUID()), call(10)];
      await purge("ai_calls_purge"); expect(ids.map((id) => exists("ai_calls", `id = '${id}'`))).toEqual([true, false, false, true]);
      runSql(`update public.ai_spend_reservations set settled_at = now(), actual_usd = 0, settled_by = 'reconcile' where id = '${open}'`);
      await purge("ai_calls_purge"); expect(exists("ai_calls", `id = '${ids[0]}'`)).toBe(false);
    }],
    ["ai_calls: keeps a call a coach message cites (the reply's provenance)", async () => {
      const [cited, th] = [call(120), ret("public.coach_threads", "user_id, title", `'${a.id}', '${TAG}'`)];
      runSql(ins("public.coach_messages", "thread_id, user_id, role, seq, content, ai_call_id", `'${th}', '${a.id}', 'assistant', ` +
        `1, '${TAG}', '${cited}'`)); await purge("ai_calls_purge"); expect(exists("ai_calls", `id = '${cited}'`)).toBe(true);
    }],
    ["client_timings, job_runs and recipe_plan_previews go only past their windows, p_max at a time", async () => {
      runSql(`insert into ${CT} (user_id, run_id, path, step, ms, device, created_at) select '${a.id}', ` +
        `gen_random_uuid(), 'barcode', 'decode', 1, '${TAG}', now() - make_interval(days => d) from (values (91),(95),(100),(89)) v(d)`);
      expect(await purge("client_timings_purge", 2)).toBeGreaterThanOrEqual(2);
      await purge("client_timings_purge"); expect(runSql(`select ${cnt(CT, `device = '${TAG}'`)}`)).toBe("1");
      runSql(ins(JR, "job, run_key, user_id, started_at, status",
        `'${TAG}', 'old', '${a.id}', now() - interval '61 days', 'ok'), ('${TAG}', 'new', '${a.id}', now() - interval '59 days', 'ok'`));
      await purge("job_runs_purge"); expect(runSql(`select string_agg(run_key, ',') from ${JR} where job = '${TAG}'`)).toBe("new");
      runSql(ins(JR, "job, run_key, user_id, started_at, status",
        `'weekly-proposal', '${TAG}', '${a.id}', now() - interval '400 days', 'ok'`));
      await purge("job_runs_purge"); expect(runSql(`select ${cnt(JR, `job = 'weekly-proposal' and run_key = '${TAG}'`)}`)).toBe("1");
      runSql(`delete from ${JR} where job = 'weekly-proposal' and run_key = '${TAG}'`);
      runSql(ins(RP, "user_id, kind, proof, state_rev, created_at, expires_at",
        `'${a.id}', 'recipe', '{"tag": "${TAG}", "age": "old"}', 0, now() - interval '9 days', now() - interval '8 days'), ` +
        `('${a.id}', 'recipe', '{"tag": "${TAG}", "age": "new"}', 0, now() - interval '6 days', now() - interval '6 days'`));
      await purge("recipe_plan_previews_purge");
      expect(runSql(`select string_agg(proof ->> 'age', ',') from ${RP} where user_id = '${a.id}' and proof ->> 'tag' = '${TAG}'`))
        .toBe("new");
    }],
  ])("%s", (_n, fn) => fn());
  it("no API role can call a purge", async () => {
    const asA = await userClient(a);
    for (const fn of PURGES) expect({ fn, code: (await asA.rpc(fn, { p_max: 1 })).error?.code }).toEqual({ fn, code: "42501" });
  });
});
