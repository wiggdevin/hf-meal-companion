// write_target_revision_over_checked (ACC-15) against the real database.
import "../tenancy/local-only";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTestUsers, HAS_BRANCH, HAS_DB, resetUser, runSql } from "../helpers/supabase";
import { claimsSql, expectRevoked, plRefused, readDown, readUp, sqlOnly } from "../tenancy/_grant-helpers";
import { AT_MINIMUM, both, checkFloor, dbRow, dbRows, seedDbProfile } from "./_db-harness";

const MIGRATION = "20270203090100_target_write_over";
const SIG = "write_target_revision_over_checked(uuid, jsonb, uuid, jsonb)";
const [UP, DOWN] = [readUp(MIGRATION), readDown(MIGRATION)];
const uuid = () => crypto.randomUUID();

describe(`${MIGRATION} (static)`, () => {
  const [up, down] = [sqlOnly(UP).replace(/\s+/g, " "), sqlOnly(DOWN).replace(/\s+/g, " ")];
  it("adds one service-role function under the lock timeout, and the down file drops only it", () => {
    expect(up).toContain("set local lock_timeout = '3s';");
    expectRevoked(up, [SIG]);
    expect(up.match(/create or replace function/g)).toHaveLength(1);
    expect(up).not.toMatch(/drop |alter |grant [^;]*\bto\b[^;]*\b(authenticated|anon|public)\b/i);
    expect(down).toBe(`set local lock_timeout = '3s'; drop function if exists public.${SIG}; `);
  });
});

describe.skipIf(!HAS_DB)(`${MIGRATION} (database, rolled back)`, () => {
  it("applies, reverses and applies again; refuses the signed-in user; keeps the older writers", () => {
    const sub = "00000000-0000-4000-8000-0000000000a1";
    const state = (label: string) => `select '${label}:' || coalesce((select p.prosecdef || ',' || array_to_string(p.proconfig, ';') `
      + `|| ',' || has_function_privilege('service_role', p.oid, 'execute') || ',' `
      + `|| has_function_privilege('authenticated', p.oid, 'execute') || ',' || has_function_privilege('anon', p.oid, 'execute') `
      + `from pg_proc p where p.oid = to_regprocedure('public.${SIG}')), 'absent');`;
    const siblings = `select 'siblings:' || count(*) from pg_proc where proname in ('write_target_revision', `
      + `'write_target_revision_checked', 'write_target_revision_if_active_checked');`;
    const out = runSql(["begin;", UP, state("up"), DOWN, DOWN, state("down"), siblings, UP, UP, state("again"),
      "set local role authenticated;", claimsSql(sub),
      plRefused(`perform write_target_revision_over_checked('${sub}', '{}'::jsonb, null)`, "over"),
      "reset role; select 'scenario_done:true'; rollback;"].join("\n")).split("\n");
    const live = "true,search_path=public, pg_temp,true,false,false";
    expect(out).toEqual(expect.arrayContaining(
      [`up:${live}`, "down:absent", "siblings:3", `again:${live}`, "scenario_done:true"]));
  });
});

const run = HAS_BRANCH ? describe : describe.skip;
run("write_target_revision_over_checked", () => {
  let [client, clientB, admin]: SupabaseClient[] = [];
  let [userId, otherId] = ["", ""];
  const over = (p_row: Record<string, unknown>, p_expected_id: string | null,
    p_predecessor: Record<string, unknown> | null = null, p_user_id = userId) => admin.rpc("write_target_revision_over_checked",
    { p_user_id, p_row, p_expected_id, ...(p_predecessor ? { p_predecessor } : {}) });
  const rows = () => dbRows(client, userId);
  const first = async (over_: Record<string, unknown> = {}) => {
    const out = await over(dbRow({ request_id: uuid(), ...over_ }), null);
    expect(out.error).toBeNull();
    return (out.data as { id: string }).id;
  };
  const wipe = async () => { for (const id of [userId, otherId]) { await resetUser(id); await seedDbProfile(admin, id); } };
  beforeAll(async () => { const u = await createTestUsers();
    [client, clientB, admin, userId, otherId] = [u.a.client, u.b.client, u.admin, u.a.userId, u.b.userId]; });
  beforeEach(wipe);
  afterAll(async () => { for (const id of [userId, otherId]) if (id) await resetUser(id); });

  it("writes a first target once; a replay of the same op adds nothing", async () => {
    const row = dbRow({ request_id: uuid() });
    const id = ((await over(row, null)).data as { id: string }).id;
    expect(id).toBeTruthy();
    expect((await over(row, null)).data).toEqual({ conflict: true, active_id: id });
    expect((await over(row, id)).data).toMatchObject({ id });
    expect(await rows()).toHaveLength(1);
  });
  it("writes a pair together, and nothing over another target", async () => {
    const pred = () => dbRow({ request_id: uuid(), effective_from: "2026-09-30" });
    const out = await over(dbRow({ request_id: uuid() }), null, pred());
    expect(out.error).toBeNull();
    const { revision } = out.data as { predecessor: { id: string }; revision: { id: string } };
    expect((await rows()).map((r) => r.effective_from)).toEqual(["2026-09-30", "2026-10-03"]);
    for (const expected of [null, uuid()]) {
      expect((await over(dbRow({ request_id: uuid() }), expected, pred())).data).toEqual({ conflict: true, active_id: revision.id });
    }
    expect(await rows()).toHaveLength(2);
  });
  it("keeps the checked writer's floor check, writing neither half", async () => {
    checkFloor(await over(dbRow({}, both(145, 90, 50)), null, dbRow({ effective_from: "2026-09-30" })),
      { floor: "kcal", dayType: "training", minimum: 1430 });
    expect(await rows()).toHaveLength(0);
  });
  it("never writes over a manual or approved target, even when expected", async () => {
    for (const target_source of ["manual", "proposal"]) {
      await wipe();
      const own = await admin.rpc("write_target_revision_checked", { p_user_id: userId, p_row: dbRow({ target_source }) });
      expect(own.error).toBeNull();
      const id = (own.data as { id: string }).id;
      expect((await over(dbRow(), id)).data).toEqual({ conflict: true, active_id: id });
      expect(await rows()).toHaveLength(1);
    }
  });
  it("is not held back by a later-dated target", async () => {
    const later = await first({ effective_from: "2026-10-10" });
    const out = await over(dbRow({}, AT_MINIMUM), null);
    expect([out.error, (out.data as { id: string }).id === later]).toEqual([null, false]);
    expect(await rows()).toHaveLength(2);
  });
  it("reads only the named account: another account's id is a conflict", async () => {
    const theirs = ((await over(dbRow(), null, null, otherId)).data as { id: string }).id;
    const mine = await first();
    expect((await over(dbRow(), theirs)).data).toEqual({ conflict: true, active_id: mine });
    expect([(await rows()).length, (await dbRows(clientB, otherId)).length]).toEqual([1, 1]);
    expect((await client.rpc("write_target_revision_over_checked",
      { p_user_id: userId, p_row: dbRow(), p_expected_id: mine })).error?.code).toBe("42501");
  });
  it.each([["singles", null], ["pairs", { effective_from: "2026-09-30" }]])(
    "lets only one of two concurrent %s write", async (_name, pred) => {
      for (let round = 0; round < 5; round += 1) {
        await wipe();
        const send = () => over(dbRow({ request_id: uuid() }), null, pred && dbRow({ ...pred, request_id: uuid() }));
        const answers = await Promise.all([send(), send()]);
        expect(answers.map((a) => a.error)).toEqual([null, null]);
        expect(answers.filter((a) => (a.data as { conflict?: boolean }).conflict)).toHaveLength(1);
        expect(await rows()).toHaveLength(pred ? 2 : 1);
      }
    });
  it("leaves the older phone's writers working", async () => {
    const id = await first();
    expect((await admin.rpc("write_target_revision_checked",
      { p_user_id: userId, p_row: dbRow(), p_predecessor: dbRow() })).error).toBeNull();
    const active = (await rows()).at(-1) as unknown as { id: string };
    expect(active.id).not.toBe(id);
    expect((await admin.rpc("write_target_revision_if_active_checked",
      { p_user_id: userId, p_row: dbRow(), p_expected_id: active.id })).error).toBeNull();
  });
});
