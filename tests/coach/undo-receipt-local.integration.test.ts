/**
 * Coach Undo receipts (coach-undo-receipt.md §4, §6, §8) on the local Supabase stack. Local-only.
 */
import "../tenancy/local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listUndos, LIST_LIMIT, performUndo, recordUndo } from "@/lib/server/coach-undo";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, resetUser, runSql, userClient, type TestUser } from "../helpers/supabase";
import { localTargets } from "../tenancy/target-guard";

const DATE = "2041-03-04";
const q = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const ret = (sql: string) => runSql(sql).split("\n")[0];
const comp = (name: string, qty: number) => ({ name, qty, unit: "g", role: "protein", macros: { protein: 20, carbs: 0, fat: 10 } });

function sync(u: string, ent: string, key: string, kind: string, rev: number | null, p: object, opId = crypto.randomUUID()) {
  const op = { op_id: opId, entity: ent, entity_id: key, kind, base_rev: rev, payload: p, client_ts: new Date().toISOString() };
  const out = JSON.parse(runSql(`select apply_sync_op('${u}', ${q(op)})::text`)) as Record<string, unknown>;
  if (out.status !== "applied") throw new Error(`${ent} ${kind}: ${JSON.stringify(out)}`);
  return out;
}
const insUndo = (u: string, act: string, kind: string, inv = "'{}'", mode = "receipt_v1", sc = "match") =>
  ret(`insert into coach_action_undos (user_id, action_id, kind, inverse, record_mode, source_check)
    values ('${u}', '${act}', '${kind}', ${inv}, '${mode}', '${sc}') returning id`);
const insRec = (u: string, act: string, kind: string, ent: string, eid: string, app: object, sc = "match", src?: object) =>
  runSql(`insert into coach_action_receipts (user_id, action_id, kind, op_id, entity, entity_id, source, source_check, applied)
    values ('${u}', '${act}', '${kind}', gen_random_uuid(), '${ent}', '${eid}', ${src ? q(src) : "null"}, '${sc}', ${q(app)})`);
const seedRec = (u: string, act: string, kind: string, ent: string, eid: string, app: object, sc = "match", src?: object) => {
  insRec(u, act, kind, ent, eid, app, sc, src);
  return insUndo(u, act, kind, "'{}'", "receipt_v1", sc);
};

describe.skipIf(!HAS_BRANCH || !HAS_DB || !localTargets())("coach Undo receipts on the local stack", () => {
  let a: TestUser; let b: TestUser; let asA: SupabaseClient; let asB: SupabaseClient;
  const undo = async (id: string, opts: { local?: boolean } = {}) => {
    try { return (await performUndo(asA, a.id, id, opts)).undoneAt ? "undone" : { status: 0, code: "open" }; }
    catch (err) {
      const e = err as { status?: number; code?: string };
      return { status: e.status ?? 0, code: e.code ?? String(err) };
    }
  };
  const open = (id: string) => runSql(`select undone_at is null from coach_action_undos where id = '${id}'`);
  const food = (name: string) => {
    const id = crypto.randomUUID();
    sync(a.id, "user_foods", id, "create", null, { name, kind: "custom" });
    return runSql(`select get_or_create_food_ref('${a.id}', 'user', null, '${id}')`);
  };
  const logEggs = (grams = 100) => {
    const [egg, entryId, itemId, eatenAt] = [food("Eggs"), crypto.randomUUID(), crypto.randomUUID(), "2041-03-04T08:00:00.000Z"];
    sync(a.id, "log_entries", entryId, "create", null, { note: null, media_ref: null, eaten_at: eatenAt, tz: "UTC",
      local_date: DATE, slot: "snack", method: "search",
      items: [{ id: itemId, seq: 0, food_ref_id: egg, qty: grams, unit: "g", grams, snapshot: null }] });
    return { entryId, itemId, applied: { entryId, date: DATE, slot: "snack", eatenAt, rev: 1, title: null,
      items: [{ itemId, foodRefId: egg, name: "Eggs", grams }] } };
  };
  const saveRecipe = (name: string, grams: number) => {
    const [egg, recipeId] = [food(`Egg ${grams}`), crypto.randomUUID()];
    sync(a.id, "recipes", recipeId, "create", null, { name, servings: 1,
      items: [{ seq: 0, qty: grams, unit: "g", food_ref_id: egg, grams }] });
    const revisionId = runSql(`select id from recipe_revisions where recipe_id = '${recipeId}' and rev = 1`);
    return { recipeId, applied: { recipeId, rev: 1, name, revisionId, items: [{ seq: 0, foodRefId: egg, name: "Egg", grams }] } };
  };
  const meal2 = { baseMealId: null, components: [comp("tofu", 120)], mutationId: crypto.randomUUID() };
  const slotDay = (after: object) => {
    sync(a.id, "plan_days", DATE, "create", null, { local_date: DATE, item_overrides: { "meal-2": meal2, "meal-3": after } });
    return { date: DATE, slot: "meal-3", rev: 1, before: null, after };
  };
  const slots = () => JSON.parse(runSql(`select json_build_object('rev', rev, 'o', item_overrides)::text
    from plan_days where user_id = '${a.id}' and local_date = '${DATE}'`)) as
    { rev: number; o: Record<string, { components: { name: string }[] }> };
  const preOp = (id: string) => sync(a.id, "water_log", DATE, "create", null,
    { local_date: DATE, cups: 1 }, runSql(`select md5('coach-undo:' || '${id}')::uuid`));
  const bothDel = (rid: string, isNull: boolean) => runSql(
    `select (select deleted_at is ${isNull ? "null" : "not null"} from recipes where id = '${rid}')
     and (select deleted_at is ${isNull ? "null" : "not null"} from user_foods where id = '${rid}')`);

  const legacyUndo = (act: string, kind: string, inv: object, extraCols = "", extraVals = "") =>
    ret(`insert into coach_action_undos (user_id, action_id, kind, inverse${extraCols})
      values ('${a.id}', '${act}', '${kind}', ${q(inv)}${extraVals}) returning id`);
  const slotCase = async (after: object, mutate: () => void, wantStatus: unknown, wantO: object) => {
    await resetUser(a.id); const id = seedRec(a.id, "act-slot", "set_slot_meal", "plan_days", DATE, slotDay(after));
    mutate(); expect([await undo(id), slots().o]).toEqual([wantStatus, wantO]);
  };
  beforeAll(async () => {
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    [asA, asB] = await Promise.all([userClient(a), userClient(b)]);
  });
  beforeEach(async () => { await resetUser(a.id); await resetUser(b.id); });
  afterAll(async () => { if (a) await resetUser(a.id); if (b) await resetUser(b.id); });
  it("undoes matched meal once, resists predictable op id (r1 BLOCK 1), refuses same-rev edit", async () => {
    const m = logEggs(); const id = seedRec(a.id, "act-log", "log_meal", "log_entries", m.entryId, m.applied);
    preOp(id); expect(await undo(id)).toBe("undone");
    expect(runSql(`select rev || '|' || (deleted_at is not null) from log_entries where id = '${m.entryId}'`)).toBe("2|true");
    expect(await undo(id)).toEqual({ status: 409, code: "undo_already_undone" });
    await resetUser(a.id); const m2 = logEggs(); const id2 = seedRec(a.id, "act-log", "log_meal", "log_entries", m2.entryId, m2.applied);
    runSql(`update log_items set grams = 250 where id = '${m2.itemId}'`);
    expect([await undo(id2), runSql(`select deleted_at is null from log_entries where id = '${m2.entryId}'`), open(id2)])
      .toEqual([{ status: 409, code: "undo_receipt_mismatch" }, "t", "t"]);
  });
  it("legacy path: resists predictable op id on meal undo and restores water cups", async () => {
    const m = logEggs();
    const bind = q({ date: DATE, slot: "snack", items: [[m.applied.items[0].foodRefId, 100]], eatenAt: m.applied.eatenAt });
    const mealUndo = legacyUndo("act-legacy-meal", "log_meal",
      { kind: "log_meal", date: DATE, entryId: m.entryId, baseRev: 1 }, ", expected_rev, bind", `, 1, ${bind}`);
    preOp(mealUndo); expect(await undo(mealUndo)).toBe("undone");
    expect(runSql(`select rev || '|' || (deleted_at is not null) from log_entries where id = '${m.entryId}'`)).toBe("2|true");
    await resetUser(a.id);
    sync(a.id, "water_log", DATE, "create", null, { local_date: DATE, cups: 4 });
    sync(a.id, "water_log", DATE, "update", 1, { local_date: DATE, cups: 6 });
    const waterUndo = legacyUndo("act-water", "log_water",
      { kind: "log_water", date: DATE, cups: 2, after: 6, afterRev: 2 }, ", expected_rev", ", 2");
    runSql(`insert into change_log (user_id, seq, entity, entity_key, rev, op, op_id) values ('${a.id}',
      next_change_seq('${a.id}'), 'water_log', '${DATE}', 0, 'update', md5('coach-undo:' || '${waterUndo}')::uuid)`);
    expect([await undo(waterUndo),
      runSql(`select cups || '|' || rev from water_log where user_id = '${a.id}' and local_date = '${DATE}'`)]).toEqual(["undone", "4|3"]);
  });
  it("slots (E1/R3-2/E4): mismatch shows beef, restores cleanly, refuses other-slot or mutationId edits", async () => {
    const beef = { baseMealId: null, title: "Beef", components: [comp("beef mince", 150)], mutationId: crypto.randomUUID() };
    const bad = seedRec(a.id, "act-idea", "set_slot_meal", "plan_days", DATE, slotDay(beef), "mismatch",
      { messageId: crypto.randomUUID(), blockId: "ideas-1", ideaIndex: 0 });
    const [view] = (await listUndos(asA, a.id, {})).undos;
    expect(view.card).toMatchObject({ type: "receipt", sourceCheck: "mismatch", messageId: null,
      lines: [{ name: "beef mince", grams: 150 }], complete: true });
    expect([view.serverUndoable, await undo(bad), slots().o["meal-3"].components[0].name])
      .toEqual([false, { status: 422, code: "undo_source_mismatch" }, "beef mince"]);
    const after = { baseMealId: null, components: [comp("eggs", 100)], mutationId: crypto.randomUUID() };
    await slotCase(after, () => {}, "undone", { "meal-2": meal2 });
    expect(slots().rev).toBe(2);
    const later = { ...after, mutationId: crypto.randomUUID() };
    await slotCase(after, () => runSql(`update plan_days set item_overrides = jsonb_set(item_overrides, '{meal-3}', ${q(later)})
      where user_id = '${a.id}' and local_date = '${DATE}'`), { status: 409, code: "undo_receipt_mismatch" },
    { "meal-2": meal2, "meal-3": later });
    const edited = { ...meal2, components: [comp("tofu", 200)], mutationId: crypto.randomUUID() };
    await slotCase(after, () => sync(a.id, "plan_days", DATE, "update", 1,
      { local_date: DATE, item_overrides: { "meal-2": edited, "meal-3": after } }),
    { status: 409, code: "undo_conflict" }, { "meal-2": edited, "meal-3": after });
  });
  it("recipes (E2/E3/E5): mismatch, legacy refusal, same-rev edit refusal, and twin tombstone", async () => {
    const [rA, rB] = [saveRecipe("Eggs", 100), saveRecipe("Eggs", 200)];
    const bad = seedRec(a.id, "act-b", "save_recipe", "recipes", rB.recipeId, rB.applied, "mismatch",
      { messageId: crypto.randomUUID(), cardIndex: 0 });
    expect(await undo(bad)).toEqual({ status: 422, code: "undo_source_mismatch" });
    const leg = legacyUndo("act-legacy", "save_recipe", { kind: "save_recipe", recipeId: rA.recipeId, rev: 1 },
      ", expected_rev, bind", `, 1, '{"name":"Eggs"}'`);
    expect([await undo(leg), runSql(`select count(*) from recipes where user_id = '${a.id}' and deleted_at is null`)])
      .toEqual([{ status: 422, code: "undo_local_only" }, "2"]);
    const id = seedRec(a.id, "act-r", "save_recipe", "recipes", rA.recipeId, rA.applied);
    runSql(`update recipe_items set grams = 150 where recipe_revision_id = '${rA.applied.revisionId}'`);
    expect([await undo(id), bothDel(rA.recipeId, true)]).toEqual([{ status: 409, code: "undo_receipt_mismatch" }, "t"]);
    const ok = saveRecipe("Matched", 100);
    expect([await undo(seedRec(a.id, "act-ok", "save_recipe", "recipes", ok.recipeId, ok.applied)), bothDel(ok.recipeId, false)])
      .toEqual(["undone", "t"]);
    expect(runSql(`select string_agg(entity, ',' order by entity) from change_log
      where user_id = '${a.id}' and entity_key = '${ok.recipeId}' and op = 'delete'`)).toBe("recipes,user_foods");
  });
  it("enforces uniqueness, immutability, RLS (T1), and blocks legacy close paths (R2-1)", async () => {
    const m = logEggs(); insRec(a.id, "act-log", "log_meal", "log_entries", m.entryId, m.applied);
    const admin = adminClient(); const where = { user_id: a.id, action_id: "act-log" };
    expect((await admin.from("coach_action_receipts").insert({ user_id: a.id, action_id: "act-log", kind: "log_meal",
      op_id: crypto.randomUUID(), entity: "log_entries", entity_id: m.entryId, source_check: "match", applied: m.applied }))
      .error?.code).toBe("23505");
    for (const c of [admin, asA]) {
      expect((await c.from("coach_action_receipts").update({ source_check: "none" }).match(where)).error?.message)
        .toMatch(/permission denied/);
      expect((await c.from("coach_action_receipts").delete().match(where)).error?.message).toMatch(/permission denied/);
    }
    expect(() => runSql("update coach_action_receipts set source_check = 'none' where action_id = 'act-log'"))
      .toThrow(/receipt_immutable/);
    const wrong = insUndo(a.id, "act-log", "save_recipe");
    expect(await undo(wrong)).toEqual({ status: 422, code: "undo_receipt_inconsistent" });
    expect((await admin.from("coach_action_undos").update({ record_mode: "legacy" }).eq("id", wrong))
      .error?.message).toMatch(/record_mode_immutable/);
    expect(runSql(`select deleted_at is null from log_entries where id = '${m.entryId}'`)).toBe("t");
    await resetUser(a.id);
    const m2 = logEggs(); const id = seedRec(a.id, "act-log", "log_meal", "log_entries", m2.entryId, m2.applied);
    expect([(await asA.from("coach_action_receipts").select("action_id")).data,
      (await asB.from("coach_action_receipts").select("action_id")).data]).toEqual([[{ action_id: "act-log" }], []]);
    await expect(performUndo(asB, b.id, id)).rejects.toMatchObject({ status: 404 });
    expect((await asB.rpc("perform_coach_undo", { p_undo_id: id, p_local: false })).data).toMatchObject({ status: "not_found" });
    expect(await undo(id, { local: true })).toEqual({ status: 409, code: "undo_receipt_record" });
    expect((await asA.rpc("perform_coach_undo", { p_undo_id: id, p_local: true })).error?.message).toContain("undo_receipt_record");
    await expect(recordUndo(asA, a.id, { actionId: "act-log", kind: "log_meal", token: { kind: "log_meal" }, undone: true }))
      .rejects.toMatchObject({ status: 409, code: "undo_receipt_record" });
    expect([open(id), runSql(`select deleted_at is null from log_entries where id = '${m2.entryId}'`)]).toEqual(["t", "t"]);
  });
  it("R1-5/U1: lists 500 complete cards and lists legacy set_slot_meal bound to meal-3 once", async () => {
    const body = `jsonb_build_object('entryId', gen_random_uuid(), 'date', '${DATE}', 'slot', 'snack',
      'eatenAt', '2041-03-04T08:00:00Z', 'rev', 1, 'title', null, 'items', '[]'::jsonb)`;
    runSql(`insert into coach_action_receipts (user_id, action_id, kind, op_id, entity, entity_id, source_check, applied)
      select '${a.id}', 'bulk-' || n, 'log_meal', gen_random_uuid(), 'log_entries', gen_random_uuid()::text, 'match', ${body}
      from generate_series(1, ${LIST_LIMIT}) n;
      insert into coach_action_undos (user_id, action_id, kind, inverse, record_mode, source_check)
      select '${a.id}', 'bulk-' || n, 'log_meal', '{}', 'receipt_v1', 'match' from generate_series(1, ${LIST_LIMIT}) n`);
    const page = await listUndos(asA, a.id, {});
    expect([page.undos.length, page.next, page.undos.filter((u) => u.card.type === "receipt" && u.card.complete).length])
      .toEqual([LIST_LIMIT, null, LIST_LIMIT]);
    expect(page.undos.every((u) => u.serverUndoable && u.target?.date === DATE)).toBe(true);
    const thread = ret(`insert into coach_threads (user_id, kind) values ('${a.id}', 'plan') returning id`);
    const items = [{ foodRefId: crypto.randomUUID(), grams: 100 }];
    const msg = ret(`insert into coach_messages (user_id, thread_id, role, seq, content, tool_calls) values ('${a.id}', '${thread}',
      'assistant', 1, 'two cards', ${q({ composed: [{ wish: "eggs", slot: "meal-3", items },
        { wish: "eggs", slot: "meal-2", pendingSlots: [{ slot: "meal-3", label: "Meal 3" }], items }] })}) returning id`);
    legacyUndo("tap-1", "set_slot_meal", { kind: "set_slot_meal", date: DATE, slot: "meal-3" },
      ", thread_id, message_id, bind", `, '${thread}', '${msg}', '{"slot":"meal-3"}'`);
    const { undos } = await listUndos(asA, a.id, { threadId: thread });
    expect([undos.length, undos[0]]).toEqual([1, expect.objectContaining({ actionId: "tap-1", messageId: msg, serverUndoable: false,
      card: { type: "generic", kind: "set_slot_meal", title: "Coach change" } })]);
  }, 30_000);
});
