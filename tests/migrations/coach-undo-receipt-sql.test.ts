/** Coach Undo receipts PR A (docs/specs/coach-undo-receipt.md §7 steps 1–4) on throwaway Postgres. */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasPg, migPath, PG_BIN, startTempPg, type TempPg } from "./_pg-harness";
import { COACH_UNDO_MIGRATIONS, coachUndoPrelude } from "./coach-undo-prelude";

const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
const [ENTRY, ITEM, RECIPE, EGG] = ["e1", "d1", "c1", "f1"].map((s) => `3f1b1a2c-0000-4000-8000-0000000000${s}`);
const DATE = "2026-10-05";
const MEAL_BIND = { date: DATE, slot: "snack", items: [[EGG, 100]] };
const MEAL = { kind: "log_meal", date: DATE, entryId: ENTRY, baseRev: 3 };
const WATER = { kind: "log_water", date: DATE, cups: 2, after: 6, afterRev: 2 };
const REC = { kind: "save_recipe", recipeId: RECIPE, rev: 1 };
const downFile = (name: string) => migPath(`supabase/migrations/down/${name.replace(/\.sql$/, ".down.sql")}`);

describe.skipIf(!hasPg(PG_BIN))("coach Undo receipt steps 1–4 on Postgres", () => {
  let pg: TempPg;
  const must = (db: string, t: string, opts: { user?: string; role?: string } = {}) =>
    pg.must(t, { db, ...opts }).split("\n").pop() ?? "";
  const sql = (db: string, t: string, opts: { user?: string; role?: string } = {}) => pg.sql(t, { db, ...opts });
  const down = (db: string, name: string) => pg.applyFile(downFile(name), db);
  const freshDb = (name: string, steps: number) => {
    pg.must(`drop database if exists ${name}`);
    pg.createDb(name);
    const pf = path.join(pg.dir, `${name}-prelude.sql`);
    writeFileSync(pf, coachUndoPrelude(A, B));
    pg.mustApply(pf, name);
    for (const file of COACH_UNDO_MIGRATIONS.slice(0, steps)) pg.mustApply(file, name);
  };
  const reset = (db: string) => must(db, `truncate log_entries, log_items, recipes, water_log, seen_ops;
    insert into log_entries values ('${ENTRY}', '${A}', 3, null, '${DATE}', 'snack', '2026-10-05T08:00:00Z');
    insert into log_items (id, entry_id, food_ref_id, grams) values ('${ITEM}', '${ENTRY}', '${EGG}', 100);
    insert into recipes values ('${RECIPE}', '${A}', 1, null, 'Eggs');
    insert into water_log values ('${A}', '${DATE}', 6, 2)`);
  const legacy = (db: string, kind: string, inv: object, rev: number | null, bind: object = MEAL_BIND) =>
    must(db, `insert into coach_action_undos (user_id, action_id, kind, inverse, expected_rev, bind) values` +
      ` ('${A}', '${crypto.randomUUID()}', '${kind}', '${JSON.stringify(inv)}'::jsonb, ${rev ?? "null"},` +
      ` '${JSON.stringify(bind)}'::jsonb) returning id`);
  const addRec = (db: string, user: string, aid: string, kind: string, entity: string, eid: string, src: string,
    applied: object, opts: { user?: string; role?: string } = {}) =>
    sql(db, `insert into coach_action_receipts (user_id, action_id, kind, op_id, entity, entity_id, source_check,` +
      ` applied) values ('${user}', '${aid}', '${kind}', gen_random_uuid(), '${entity}', '${eid}',` +
      ` '${src}', '${JSON.stringify(applied)}'::jsonb)`, opts);
  const receiptRec = (db: string, opts: { receipt?: boolean; actionId?: string } = {}) => {
    const aid = opts.actionId ?? crypto.randomUUID();
    if (opts.receipt !== false) {
      const r = addRec(db, A, aid, "log_meal", "log_entries", ENTRY, "match", { entryId: ENTRY, date: DATE,
        slot: "snack", eatenAt: "2026-10-05T08:00:00Z", rev: 3, title: null,
        items: [{ itemId: ITEM, foodRefId: EGG, name: "Eggs", grams: 100 }] });
      if (!r.ok) throw new Error(r.err);
    }
    return must(db, `insert into coach_action_undos (user_id, action_id, kind, inverse, record_mode, source_check)` +
      ` values ('${A}', '${aid}', 'log_meal', '{}', 'receipt_v1', 'match') returning id`);
  };
  const perform = (db: string, id: string, local = false, user = A) => {
    const r = sql(db, `select perform_coach_undo('${id}', ${local})->>'status'`, { user });
    return r.ok ? { status: r.out.split("\n").pop() } : { error: r.err };
  };
  const recUndone = (db: string, aid: string, kind = "log_meal") =>
    sql(db, `select record_coach_undo('${aid}', '${kind}', '{"kind":"${kind}"}'::jsonb, null, null, true)->>'status'`,
      { user: A });
  const eq = (db: string, q: string, expected: string, label?: string) => expect(must(db, q), label).toBe(expected);
  const eqCounts = (db: string, tbls: string[], expected: string[]) =>
    expect(tbls.map((t) => must(db, `select count(*) from ${t}`))).toEqual(expected);
  const undone = (db: string, id: string, local = false, label?: string) =>
    expect(perform(db, id, local), label).toEqual({ status: "undone" });
  const fails = (db: string, id: string, err: string, local = false, label?: string) =>
    expect(perform(db, id, local).error, label).toContain(err);
  const sqlErr = (db: string, q: string, pat: string | RegExp, opts: { user?: string; role?: string } = {}, lbl?: string) =>
    expect(sql(db, q, opts).err, lbl).toMatch(pat);

  beforeAll(() => {
    pg = startTempPg("coach-receipt-pg-");
    freshDb("applied", COACH_UNDO_MIGRATIONS.length);
  }, 60_000);
  afterAll(() => pg?.stop());

  it("R1-4: after each step in order, today's records undo through the legacy path", () => {
    freshDb("staged", 1);
    reset("staged");
    const before = legacy("staged", "log_meal", MEAL, 3);
    for (let step = 1; step <= COACH_UNDO_MIGRATIONS.length; step += 1) {
      const name = COACH_UNDO_MIGRATIONS[step - 1];
      if (step > 1) pg.mustApply(name, "staged");
      if (step >= 3) eq("staged", `select record_mode from coach_action_undos where id = '${before}'`, "legacy");
      reset("staged");
      undone("staged", legacy("staged", "log_meal", MEAL, 3), false, name);
      undone("staged", legacy("staged", "log_water", WATER, 2, {}), false, name);
      eq("staged", "select cups from water_log", "4", name);
      const recipe = legacy("staged", "save_recipe", REC, 1, { name: "Eggs" });
      if (step >= 5) { fails("staged", recipe, "undo_local_only", false, name);
        eq("staged", "select deleted_at is null from recipes", "t", name);
      } else undone("staged", recipe, false, name);
      undone("staged", legacy("staged", "skip_slot", { kind: "skip_slot" }, null, {}), true, name);
    }
  }, 60_000);

  it("R2-1 & receipt-only undo: legacy endpoints refuse receipt records; bare/wrong-kind fail safely", () => {
    reset("applied");
    const aid = crypto.randomUUID();
    const id = receiptRec("applied", { actionId: aid });
    fails("applied", id, "undo_receipt_record", true);
    expect(recUndone("applied", aid).err).toContain("undo_receipt_record");
    eq("applied", `select undone_at is null from coach_action_undos where id = '${id}'`, "t");
    undone("applied", legacy("applied", "log_meal", { kind: "log_meal", date: DATE, entryId: ENTRY }, null), true);
    const other = must("applied", `insert into coach_action_undos (user_id, action_id, kind, inverse)` +
      ` values ('${A}', 'legacy-close', 'log_meal', '{}') returning action_id`);
    expect(recUndone("applied", other).out).toBe("ok");
    eq("applied", "select undone_at is not null from coach_action_undos where action_id = 'legacy-close'", "t");
    undone("applied", id);
    eq("applied", "select rev, deleted_at is not null from log_entries", "4|t");
    expect(perform("applied", id)).toEqual({ status: "already_undone" });
    reset("applied");
    const bare = receiptRec("applied", { receipt: false });
    fails("applied", bare, "undo_receipt_inconsistent");
    eq("applied", "select deleted_at is null from log_entries", "t");
    expect(perform("applied", bare, false, B)).toEqual({ status: "not_found" });
    const mismatch = crypto.randomUUID();
    addRec("applied", A, mismatch, "save_recipe", "recipes", RECIPE, "match",
      { recipeId: RECIPE, rev: 1, revisionId: "x", items: [] });
    const mId = must("applied", `insert into coach_action_undos (user_id, action_id, kind, inverse, record_mode,` +
      ` source_check) values ('${A}', '${mismatch}', 'log_meal', '{}', 'receipt_v1', 'match') returning id`);
    fails("applied", mId, "undo_receipt_inconsistent");
    eqCounts("applied", ["log_entries where deleted_at is null", "recipes where deleted_at is null"], ["1", "1"]);
  });

  it("r1 BLOCK 1: pre-submitted predictable op ids cannot close records; fake RPC answers stay open", () => {
    reset("applied");
    const rId = receiptRec("applied");
    for (const id of [rId, legacy("applied", "log_meal", MEAL, 3), legacy("applied", "log_water", WATER, 2, {})]) {
      must("applied", `insert into seen_ops values (md5('coach-undo:' || '${id}')::uuid)`);
    }
    undone("applied", rId);
    eq("applied", "select rev, deleted_at is not null from log_entries", "4|t");
    reset("applied");
    for (const id of [legacy("applied", "log_meal", MEAL, 3), legacy("applied", "log_water", WATER, 2, {})]) {
      must("applied", `insert into seen_ops values (md5('coach-undo:' || '${id}')::uuid)`);
      undone("applied", id);
    }
    eq("applied", "select rev, deleted_at is not null from log_entries", "4|t");
    eq("applied", "select cups, rev from water_log", "4|3");
    freshDb("faked", COACH_UNDO_MIGRATIONS.length);
    for (const ans of ["duplicate", "applied"]) {
      must("faked", `create or replace function apply_sync_op(p_user_id uuid, p_op jsonb) returns jsonb
        language sql as $$ select jsonb_build_object('status', '${ans}') $$`);
      reset("faked");
      const id = receiptRec("faked");
      fails("faked", id, "undo_conflict", false, ans);
      eq("faked", `select undone_at is null from coach_action_undos where id = '${id}'`, "t", ans);
      eq("faked", "select rev, deleted_at is null from log_entries", "3|t", ans);
      for (const leg of [legacy("faked", "log_meal", MEAL, 3), legacy("faked", "log_water", WATER, 2, {})]) {
        fails("faked", leg, "undo_conflict", false, `legacy ${ans}`);
        eq("faked", `select undone_at is null from coach_action_undos where id = '${leg}'`, "t");
      }
      eq("faked", "select cups, rev from water_log", "6|2", ans);
    }
  }, 30_000);

  it("P2: mode/source shape & immutability, receipt immutability, uniqueness, and cascade", () => {
    const u = (cols: string, vals: string) =>
      `insert into coach_action_undos (user_id, action_id, kind, inverse, ${cols}) values ('${A}', ${vals})`;
    sqlErr("applied", u("record_mode, source_check", "'shape', 'log_meal', '{\"entryId\":\"x\"}', 'receipt_v1', 'match'"),
      "coach_action_undos_mode_shape");
    sqlErr("applied", u("source_check", "'shape2', 'log_meal', '{}', 'match'"), "coach_action_undos_mode_shape");
    const id = receiptRec("applied");
    for (const set of ["record_mode = 'legacy'", "source_check = 'none'", `source = '{"x":1}'`]) {
      sqlErr("applied", `update coach_action_undos set ${set} where id = '${id}'`, "record_mode_immutable", {}, set);
    }
    const leg = legacy("applied", "log_water", { kind: "log_water" }, null, {});
    sqlErr("applied", `update coach_action_undos set record_mode = 'receipt_v1', inverse = '{}', bind = '{}',` +
      ` source_check = 'match' where id = '${leg}'`, "record_mode_immutable");
    must("applied", "delete from coach_action_receipts");
    const aid = crypto.randomUUID(), where = `where action_id = '${aid}'`;
    receiptRec("applied", { actionId: aid });
    sqlErr("applied", `update coach_action_receipts set source_check = 'none' ${where}`, "receipt_immutable");
    for (const opts of [{ role: "service_role" }, { user: A }]) {
      sqlErr("applied", `update coach_action_receipts set source_check = 'none' ${where}`, /permission denied/, opts);
      sqlErr("applied", `delete from coach_action_receipts ${where}`, /permission denied/, opts);
    }
    expect(addRec("applied", A, "own", "log_meal", "log_entries", ENTRY, "match", {}, { user: A }).err)
      .toMatch(/permission denied/);
    expect([A, B].map((user) => must("applied", `select count(*) from coach_action_receipts ${where}`, { user })))
      .toEqual(["1", "0"]);
    expect(addRec("applied", A, aid, "save_recipe", "recipes", RECIPE, "match", {}, { role: "service_role" }).err)
      .toContain("coach_action_receipts_action");
    expect(addRec("applied", A, "wrong", "log_meal", "recipes", RECIPE, "match", {}).err)
      .toContain("coach_action_receipts_entity");
    const c = "cccccccc-0000-4000-8000-00000000000c";
    must("applied", `insert into auth.users values ('${c}');
      insert into coach_action_receipts (user_id, action_id, kind, op_id, entity, entity_id, source_check, applied)
      values ('${c}', 'gone', 'log_meal', gen_random_uuid(), 'log_entries', '${ENTRY}', 'none', '{}');
      delete from auth.users where id = '${c}'`);
    eq("applied", "select count(*) from coach_action_receipts where action_id = 'gone'", "0");
  });
  it("rollback guards stay while receipt records exist, and downs run cleanly without receipts", () => {
    freshDb("rolledback", COACH_UNDO_MIGRATIONS.length);
    reset("rolledback");
    const id = receiptRec("rolledback"), [step3, step4] = [COACH_UNDO_MIGRATIONS[4], COACH_UNDO_MIGRATIONS[5]];
    expect([down("rolledback", step4).err, down("rolledback", step3).err].map(String))
      .toEqual([expect.stringContaining("unexpired receipt_v1 records exist"),
        expect.stringContaining("receipt_v1 records exist")]);
    undone("rolledback", id);
    must("rolledback", `alter table coach_action_undos disable trigger coach_action_undos_stamp;
      alter table coach_action_undos disable trigger coach_action_undos_mode_fixed;
      update coach_action_undos set created_at = now() - interval '9 days',
        expires_at = now() - interval '2 days' where id = '${id}';
      alter table coach_action_undos enable trigger coach_action_undos_stamp;
      alter table coach_action_undos enable trigger coach_action_undos_mode_fixed`);
    const r = down("rolledback", step4);
    expect(r.ok, r.err).toBe(true);
    reset("rolledback");
    const open = receiptRec("rolledback");
    fails("rolledback", open, "undo_receipt_inconsistent");
    fails("rolledback", open, "undo_receipt_record", true);
    expect(recUndone("rolledback", must("rolledback", `select action_id from coach_action_undos where id = '${open}'`))
      .err).toContain("undo_receipt_record");
    eq("rolledback", "select deleted_at is null from log_entries", "t");
    expect(down("rolledback", step3).err).toContain("receipt_v1 records exist");
    must("rolledback", "delete from coach_action_receipts");
    expect(pg.psql(["-c", "set app.allow_down_data_loss = 'on'", "-f", downFile(COACH_UNDO_MIGRATIONS[1])],
      "rolledback").err).toContain("receipt_v1 records exist");
    eq("rolledback", "select to_regclass('coach_action_receipts') is not null", "t");
    pg.mustApply(step4, "rolledback"); fails("rolledback", open, "undo_receipt_inconsistent");
    freshDb("downed", COACH_UNDO_MIGRATIONS.length);
    for (const n of [...COACH_UNDO_MIGRATIONS.slice(1)].reverse()) expect(down("downed", n).ok, n).toBe(true);
    eq("downed", "select to_regclass('coach_action_receipts') is null", "t"); reset("downed");
    undone("downed", legacy("downed", "save_recipe", REC, 1, { name: "Eggs" }));
    for (const n of COACH_UNDO_MIGRATIONS.slice(1)) pg.mustApply(n, "downed");
  }, 60_000);
});
