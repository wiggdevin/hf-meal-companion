// write_target_revision_over_checked (ACC-15) against the real database.
import "../tenancy/local-only";
import { spawn } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTestUsers, HAS_BRANCH, HAS_DB, pgEnvFromUrl, resetUser, runSql } from "../helpers/supabase";
import { claimsSql, expectRevoked, plRefused, readDown, readUp, sqlOnly } from "../tenancy/_grant-helpers";
import { AT_MINIMUM, both, checkFloor, dbRow, dbRows, seedDbProfile } from "./_db-harness";

const MIGRATION = "20270203090100_target_write_over";
const SIG = "write_target_revision_over_checked(uuid, jsonb, uuid, jsonb)";
const [UP, DOWN] = [readUp(MIGRATION), readDown(MIGRATION)];
const uuid = () => crypto.randomUUID();
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Runs `call` in an open transaction, so its locks stay held until `commit()`. */
async function holdOpen(call: string) {
  const psql = spawn("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"],
    { env: { ...process.env, ...pgEnvFromUrl(process.env.SUPABASE_TEST_DB_URL ?? "") } });
  let [out, err] = ["", ""];
  psql.stderr.on("data", (chunk) => { err += String(chunk); });
  const closed = new Promise<number | null>((done) => psql.on("close", done));
  const answered = new Promise<void>((done) => psql.stdout.on("data", (chunk) => { out += String(chunk); if (out.includes("\n")) done(); }));
  psql.stdin.write(`begin; select ${call};\n`);
  await Promise.race([answered, closed]);
  if (!out) throw new Error(`held session failed: ${err}`);
  return {
    answer: JSON.parse(out) as { id?: string; revision?: { id: string } },
    commit: async () => { if (psql.stdin.writable) psql.stdin.end("commit;\n"); expect([await closed, err]).toEqual([0, ""]); },
  };
}
const lockWaiters = () => Number(runSql("select count(*) from pg_stat_activity where wait_event = 'advisory' "
  + "and pid <> pg_backend_pid() and query like '%write_target_revision_over_checked%';"));

describe(`${MIGRATION} (static)`, () => {
  const [up, down] = [sqlOnly(UP).replace(/\s+/g, " "), sqlOnly(DOWN).replace(/\s+/g, " ")];
  it("adds one service-role function under the lock timeout, and the down file drops only it", () => {
    expect(up).toContain("set local lock_timeout = '3s';");
    expectRevoked(up, [SIG]);
    expect(up.match(/create or replace function/g)).toHaveLength(1);
    // Settings lock, then target lock: the other order could deadlock with the checked writer.
    expect(up.match(/pg_advisory_xact_lock\(hashtextextended\([^,]*, 0\)\)/g)).toEqual([
      "pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':user_settings:settings', 0))",
      "pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0))"]);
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
    // Two revisions on one day: the later one is in force.
    const next = ((await over(dbRow({ request_id: uuid() }), id)).data as { id: string }).id;
    expect((await over(dbRow({ request_id: uuid() }), id)).data).toEqual({ conflict: true, active_id: next });
  });
  it("writes a pair together, and nothing over another target", async () => {
    const pred = () => dbRow({ request_id: uuid(), effective_from: "2026-09-30" });
    const out = await over(dbRow({ request_id: uuid() }), null, pred());
    expect(out.error).toBeNull();
    const { predecessor, revision } = out.data as { predecessor: { id: string }; revision: { id: string } };
    expect([predecessor.id, revision.id]).toEqual((await rows()).map((r) => (r as unknown as { id: string }).id));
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
  it.skipIf(!HAS_DB)("never writes over a target approved before rows carried a source", async () => {
    const id = await first();
    runSql(`update target_profiles set authored_by = 'engine_proposal', target_source = null where id = '${id}';`);
    expect((await over(dbRow(), id)).data).toEqual({ conflict: true, active_id: id });
    expect(await rows()).toHaveLength(1);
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
  // The overlap is forced: the first write is still uncommitted when the second one starts.
  it.skipIf(!HAS_DB).each([["singles", null], ["pairs", { effective_from: "2026-09-30" }]])(
    "makes the second of two overlapping %s wait, then refuses it", async (_name, pred) => {
      const half = () => (pred ? dbRow({ ...pred, request_id: uuid() }) : null);
      const json = (row: object | null) => (row ? `'${JSON.stringify(row)}'::jsonb` : "null");
      const held = await holdOpen(`write_target_revision_over_checked('${userId}', `
        + `${json(dbRow({ request_id: uuid() }))}, null, ${json(half())})`);
      let settled = false;
      const second = over(dbRow({ request_id: uuid() }), null, half()).then((out) => { settled = true; return out; });
      try {
        for (let poll = 0; poll < 100 && !settled && lockWaiters() === 0; poll += 1) await sleep(50);
        expect([lockWaiters(), settled]).toEqual([1, false]);
      } finally { await held.commit(); }
      const out = await second;
      expect(out.error).toBeNull();
      expect(out.data).toEqual({ conflict: true, active_id: held.answer.revision?.id ?? held.answer.id });
      expect(await rows()).toHaveLength(pred ? 2 : 1);
    });
  // write_target_revision takes the target lock only, so this holds the wrapper to taking it before it reads.
  it.skipIf(!HAS_DB)("waits for a writer that holds only the target lock, then refuses", async () => {
    const held = await holdOpen(`write_target_revision('${userId}', '${JSON.stringify(dbRow({ request_id: uuid() }))}'::jsonb)`);
    let settled = false;
    const second = over(dbRow({ request_id: uuid() }), null).then((out) => { settled = true; return out; });
    try {
      for (let poll = 0; poll < 100 && !settled && lockWaiters() === 0; poll += 1) await sleep(50);
      expect([lockWaiters(), settled]).toEqual([1, false]);
    } finally { await held.commit(); }
    expect((await second).data).toEqual({ conflict: true, active_id: held.answer.id });
    expect(await rows()).toHaveLength(1);
  });
  it("leaves the older phone's writers working", async () => {
    const id = await first();
    const pair = await admin.rpc("write_target_revision_checked", { p_user_id: userId, p_row: dbRow(), p_predecessor: dbRow() });
    expect(pair.error).toBeNull();
    const active = (pair.data as { revision: { id: string } }).revision.id;
    expect([active === id, (await rows()).length]).toEqual([false, 3]);
    const cas = await admin.rpc("write_target_revision_if_active_checked", { p_user_id: userId, p_row: dbRow(), p_expected_id: active });
    expect(cas.error).toBeNull();
    // A refusal is data, not an error.
    expect(cas.data).not.toHaveProperty("conflict");
    expect(await rows()).toHaveLength(4);
  });
});
