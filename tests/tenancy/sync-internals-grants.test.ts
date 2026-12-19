// Refuses any non-local database before anything else runs (PR #247 review r9).
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, runSql, userClient, type TestUser } from "../helpers/supabase";
import {
  SYNC_FILTER, SYNC_SIGS, claimsSql, expectRevoked, plRefused, plRefusedRecord, randDay,
  readDown, readRow, readUp, sqlOnly, syncCreate, } from "./_grant-helpers";

const MIGRATION = "20261103090000_sync_internals_revoke_authenticated";
const [UP_RAW, DOWN_RAW] = [readUp(MIGRATION), readDown(MIGRATION)];

describe(`${MIGRATION} (static)`, () => {
  const [UP, DOWN] = [sqlOnly(UP_RAW), sqlOnly(DOWN_RAW)];
  it("revokes authenticated, keeps service_role, guards idempotently, down stays closed", () => {
    expectRevoked(UP, SYNC_SIGS);
    expect(UP).toContain("perform _sync_assert_caller(p_user_id);");
    expect(UP).toContain("p9_sync_caller_guard");
    expect(UP).toMatch(/position\('p9_sync_caller_guard' in definition\) > 0/);
    expect(DOWN).toContain("p9_sync_caller_guard");
    expect(DOWN).not.toMatch(/grant execute[^;]*authenticated/);
  });
});
describe.skipIf(!HAS_DB)("sync internals privileges (spec 3.3)", () => {
  it("authenticated may not execute any _sync_ internal that takes a user id", () => {
    const out = runSql(`select p.oid::regprocedure || '=' || has_function_privilege('authenticated', p.oid, 'execute') `
      + `${SYNC_FILTER} order by 1;`);
    expect(out.split("\n")).toEqual(["_sync_current(uuid,text,text)=false",
      "_sync_tombstone(uuid,text,text,text,integer)=false", "_sync_upsert(uuid,text,text,jsonb,integer)=false"]);
  });
  it("the in-function guard refuses another user's id even without the grant layer", () => {
    const [a, b] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000b2"];
    const calls = [`_sync_current('${b}', 'water_log', '2041-01-01')`,
      `_sync_upsert('${b}', 'water_log', '2041-01-01', '{"cups":1}'::jsonb, 1)`,
      `_sync_tombstone('${b}', 'user_foods', '${b}', 'delete', 2)`];
    const out = runSql(["begin;", claimsSql(a), "create temp table guard_result (fn text, ok boolean) on commit drop;",
      ...calls.map((c, i) => plRefusedRecord("guard_result", String(i), c)),
      "select string_agg(fn || ':' || ok, ',' order by fn) from guard_result; rollback;"].join("\n"));
    expect(out.split("\n")).toContain("0:true,1:true,2:true");
  });
});
describe.skipIf(!(HAS_DB && HAS_BRANCH))(`${MIGRATION} applied again (idempotency)`, () => {
  const guardSql = (t: string) => `select '${t}:' || string_agg(p.proname || '=' || (select count(*) from `
    + `regexp_matches(p.prosrc, 'p9_sync_caller_guard', 'g')), ',' order by p.proname) ${SYNC_FILTER};`;
  const authSql = (t: string) =>
    `select '${t}:' || bool_or(has_function_privilege('authenticated', p.oid, 'execute')) ${SYNC_FILTER};`;
  it("a second forward run (and down + up + up) keeps one guard per function and the revoke", async () => {
    const [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    const date = randDay(2043);
    const opSql = (tag: string, kind: string, baseRev: string, cups: number) =>
      `select '${tag}:' || (apply_sync_op('${a.id}', jsonb_build_object('op_id', gen_random_uuid(), 'entity', 'water_log', `
      + `'entity_id', '${date}', 'kind', '${kind}', 'base_rev', ${baseRev}, 'payload', jsonb_build_object('cups', ${cups}), `
      + "'client_ts', now()))->>'status');";
    const out = runSql(["begin;", UP_RAW, guardSql("rerun_guard"), authSql("rerun_auth_exec"),
      DOWN_RAW, guardSql("down_guard"), authSql("down_auth_exec"), UP_RAW, UP_RAW, guardSql("upup_guard"), authSql("upup_auth_exec"),
      opSql("service_sync", "create", "null", 2), "set local role authenticated;", claimsSql(a.id),
      opSql("auth_sync", "update", "1", 4),
      plRefused(`perform _sync_current('${a.id}', 'water_log', '${date}')`, "internal_reachable"), "reset role;", claimsSql(a.id),
      plRefused(`perform _sync_upsert('${b.id}', 'water_log', '${date}', '{"cups":9}'::jsonb, 1)`, "guard_missing"),
      "select 'scenario_done:true'; rollback;", ].join("\n"));
    const ONE = "_sync_current=1,_sync_tombstone=1,_sync_upsert=1";
    expect(out.split("\n")).toEqual(expect.arrayContaining([
      `rerun_guard:${ONE}`, "rerun_auth_exec:false", "down_guard:_sync_current=0,_sync_tombstone=0,_sync_upsert=0",
      "down_auth_exec:false", `upup_guard:${ONE}`, "upup_auth_exec:false",
      "service_sync:applied", "auth_sync:applied", "scenario_done:true", ]));
  });
});
describe.skipIf(!HAS_BRANCH)("sync internals over PostgREST, A with B's ids", () => {
  let [a, b, asA] = [{} as TestUser, {} as TestUser, {} as SupabaseClient];
  beforeAll(async () => { [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]); asA = await userClient(a); });
  const op = (entity: string, entity_id: string, kind: string, base_rev: number | null, payload: object) =>
    asA.rpc("apply_sync_op", { p_user_id: a.id, p_op: { op_id: crypto.randomUUID(), entity, entity_id, kind, base_rev,
      payload, client_ts: new Date().toISOString() } });
  it("refuses _sync_current (B and A), _sync_upsert (B), and _sync_tombstone (B)", async () => {
    const [date, foodId] = [randDay(2042), crypto.randomUUID()];
    await syncCreate(adminClient(), b.id, "water_log", date, { cups: 3 });
    await syncCreate(adminClient(), b.id, "user_foods", foodId, { name: "Tenancy probe", kind: "custom" });
    const curB = await asA.rpc("_sync_current", { p_user_id: b.id, p_entity: "water_log", p_key: date });
    expect([curB.error !== null, curB.data]).toEqual([true, null]);
    expect((await asA.rpc("_sync_current", { p_user_id: a.id, p_entity: "water_log", p_key: randDay(2042) })).error).not.toBeNull();
    expect((await asA.rpc("_sync_upsert", { p_user_id: b.id, p_entity: "water_log",
      p_key: date, p_payload: { cups: 77 }, p_rev: 2 })).error).not.toBeNull();
    expect((await readRow(adminClient(), "water_log", { user_id: b.id, local_date: date }))?.cups).toBe(3);
    expect((await asA.rpc("_sync_tombstone", { p_user_id: b.id, p_entity: "user_foods",
      p_key: foodId, p_kind: "delete", p_rev: 2 })).error).not.toBeNull();
    expect((await readRow(adminClient(), "user_foods", { id: foodId }))?.deleted_at).toBeNull();
  });
  it("normal sync still works for A: create, update, delete through apply_sync_op", async () => {
    const [date, foodId] = [randDay(2042), crypto.randomUUID()];
    for (const [kind, rev, cups] of [["create", null, 2], ["update", 1, 5]] as const) {
      const r = await op("water_log", date, kind, rev, { cups });
      expect([r.error, r.data]).toEqual([null, expect.objectContaining({ status: "applied", rev: cups === 2 ? 1 : 2 })]);
    }
    expect((await readRow(adminClient(), "water_log", { user_id: a.id, local_date: date }))?.cups).toBe(5);
    expect((await op("user_foods", foodId, "create", null, { name: "Mine", kind: "custom" })).data)
      .toMatchObject({ status: "applied" });
    const del = await op("user_foods", foodId, "delete", 1, {});
    expect([del.error, del.data]).toEqual([null, expect.objectContaining({ status: "applied" })]);
    expect((await readRow(adminClient(), "user_foods", { id: foodId }))?.deleted_at).not.toBeNull();
  });
});
