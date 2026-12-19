/** `perform_coach_undo` (20261210090300 + receipt steps) on a throwaway Postgres. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { composedButtons } from "@/lib/coach/composed-buttons";
import { hasPg, PG_BIN, startTempPg, type TempPg } from "./_pg-harness";
import { COACH_UNDO_MIGRATIONS, coachUndoPrelude } from "./coach-undo-prelude";

const [A, B] = ["aaaaaaaa-0000-4000-8000-00000000000a", "bbbbbbbb-0000-4000-8000-00000000000b"];
const [ENTRY, OTHER, RECIPE, THREAD, EGG] = ["e1", "e2", "c1", "01", "f1"]
  .map((s) => `3f1b1a2c-0000-4000-8000-0000000000${s}`);
const DATE = "2026-10-05";
const MEAL_BIND = { date: DATE, slot: "snack", items: [[EGG, 100]] };
const MEAL = { kind: "log_meal", date: DATE, entryId: ENTRY, baseRev: 3 };
const WATER = { kind: "log_water", date: DATE, cups: 2, after: 6, afterRev: 2 };
const msgId = (n: number) => `3f1b1a2c-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const slotId = (s: string) => `3f1b1a2c-0000-4000-8000-0000000000${s}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!hasPg(PG_BIN))("perform_coach_undo on Postgres", () => {
  let pg: TempPg;
  const must = (text: string, user?: string) => pg.must(text, user);
  const eq = (q: string, val: string, user?: string) => expect(must(q, user)).toBe(val);
  const eqs = (qs: string[], vals: string[]) => expect(qs.map((q) => must(q))).toEqual(vals);
  const undo = (id: string, user = A, local = false): { status?: string; error?: string } => {
    const r = pg.sql(`select perform_coach_undo('${id}', ${local})->>'status';`, user);
    return r.ok ? { status: r.out.split("\n").pop() } : { error: r.err };
  };
  const fails = (id: string, err: string) => expect(undo(id).error).toContain(err);
  const ok = (id: string, user = A, local = false) => expect(undo(id, user, local)).toEqual({ status: "undone" });
  const sqlErr = (q: string, pat: string | RegExp, user?: string) => expect(pg.sql(q, user).err).toMatch(pat);
  const recAs = (kind: string, inv: object, rev: number | null = null, user = A, bind: object = MEAL_BIND) =>
    must(`insert into coach_action_undos (user_id, action_id, kind, inverse, expected_rev, bind) values` +
      ` ('${user}', '${crypto.randomUUID()}', '${kind}', '${JSON.stringify(inv)}'::jsonb, ${rev ?? "null"},` +
      ` '${JSON.stringify(bind)}'::jsonb) returning id;`).split("\n").pop()!;
  const recVia = (aid: string, kind: string, user = A, undone = false,
    extra: { inverse?: object; source?: [string, number] } = {}) => {
    const inv = JSON.stringify(extra.inverse ?? (extra.source && kind === "log_meal"
      ? { kind, date: DATE, eatenAt: new Date().toISOString() } : { kind }));
    const src = extra.source ? `'${extra.source[0]}', ${extra.source[1]}` : "null, null";
    return must(`select r->>'status', coalesce((r->'row'->>'undone_at') is not null, false)
      from record_coach_undo('${aid}', '${kind}', '${inv}'::jsonb, null, null, ${undone}, ${src}) r;`, user)
      .split("\n").pop()!;
  };
  const seedMsg = (n: number, toolCalls: object) => must(`insert into coach_messages values` +
    ` ('${msgId(n)}', '${THREAD}', '${A}', '${JSON.stringify(toolCalls)}') on conflict do nothing`);
  const seedPlan = (itemOverrides: object, slotNotes?: object) => must(`insert into plan_days` +
    ` (user_id, local_date${slotNotes ? ", slot_notes" : ""}, item_overrides) values ('${A}', '${DATE}'` +
    `${slotNotes ? `, '${JSON.stringify(slotNotes)}'` : ""}, '${JSON.stringify(itemOverrides)}')`);

  beforeAll(() => {
    pg = startTempPg("coach-undo-pg-", { prelude: coachUndoPrelude(A, B), files: COACH_UNDO_MIGRATIONS });
  }, 60_000);
  afterAll(() => pg?.stop());
  beforeEach(() => must(`truncate coach_action_undos, log_entries, recipes, water_log, plan_days,
    food_membership_revisions, seen_ops, coach_messages, coach_threads, log_items;
    insert into log_entries values ('${ENTRY}', '${A}', 3, null, '${DATE}', 'snack', now());
    insert into log_items (entry_id, food_ref_id, grams) values ('${ENTRY}', '${EGG}', 100.0);
    insert into recipes values ('${RECIPE}', '${A}', 1, null, 'Egg wrap');
    insert into coach_threads values ('${THREAD}', '${A}'); insert into water_log values ('${A}', '${DATE}', 6, 2);`));

  it("meal/water: rev CAS, wrong/unbound/missing fields, forged arg, offline rev 1", () => {
    const id = recAs("log_meal", MEAL, 3); ok(id);
    eqs(["select rev, deleted_at is not null from log_entries",
      `select undone_at is not null from coach_action_undos where id = '${id}'`], ["4|t", "t"]);
    expect(undo(id)).toEqual({ status: "already_undone" });
    must("update log_entries set deleted_at = null, rev = 4");
    const stale = recAs("log_meal", { kind: "log_meal", entryId: ENTRY, baseRev: 3 }, 3);
    fails(stale, "undo_conflict");
    eqs(["select deleted_at is null from log_entries",
      `select undone_at is null from coach_action_undos where id = '${stale}'`], ["t", "t"]);
    must(`update log_entries set rev = 3;
      insert into log_entries values ('${OTHER}', '${A}', 3, null, '${DATE}', 'snack', now());
      insert into log_items (entry_id, food_ref_id, grams) values ('${OTHER}', '${EGG}', 250)`);
    fails(recAs("log_meal", { ...MEAL, entryId: OTHER }, 3), "undo_local_only");
    eq("select count(*) from log_entries where deleted_at is null", "2");
    for (const [k, inv, rev, bind] of [
      ["log_meal", { kind: "log_meal", entryId: ENTRY, baseRev: 3 }, 3, { date: DATE, slot: "meal-2" }],
      ["log_meal", { kind: "log_meal", entryId: ENTRY, baseRev: 3 }, 3, {}],
      ["save_recipe", { kind: "save_recipe", recipeId: RECIPE, rev: 1 }, 1, { name: "Soup" }],
      ["save_recipe", { kind: "save_recipe", recipeId: RECIPE, rev: 1 }, 1, { name: "Egg wrap" }],
    ] as const) fails(recAs(k, inv, rev, A, bind), "undo_local_only");
    eq("select deleted_at is null from recipes", "t");
    ok(recAs("log_meal", MEAL, 3));
    eq("select id from log_entries where deleted_at is not null", ENTRY);
    must(`update log_entries set deleted_at = null, rev = 1 where id = '${ENTRY}'`);
    ok(recAs("log_meal", { ...MEAL, baseRev: null }, 1));
    eq(`select deleted_at is not null from log_entries where id = '${ENTRY}'`, "t");
    const forged = pg.sql(`select perform_coach_undo('${crypto.randomUUID()}', '{"entity":"water_log"}'::jsonb);`, A);
    expect(forged.ok).toBe(false);
    expect(forged.err).toMatch(/does not exist|cannot be cast|invalid input/);
    fails(recAs("log_water", { kind: "log_water", date: DATE, cups: 2 }), "undo_local_only");
    fails(recAs("log_water", { kind: "log_water", date: DATE, cups: 2, after: 6 }), "undo_local_only");
    ok(recAs("log_water", WATER, 2));
    eq("select cups from water_log", "4");
    const again = recAs("log_water", WATER, 2);
    fails(again, "undo_conflict");
    must("update water_log set cups = 7");
    fails(again, "undo_conflict");
    eq("select cups from water_log", "7");
    must("update water_log set cups = 6, rev = 5");
    fails(recAs("log_water", { ...WATER, afterRev: 3 }, 3), "undo_conflict");
    eq("select cups from water_log", "6");
    fails(recAs("log_water", { ...WATER, afterRev: 9 }, 9), "undo_not_synced");
    ok(recAs("log_water", { ...WATER, afterRev: 5 }, 5));
    eq("select cups from water_log", "4");
  });

  it("serializes racing Undos on the record lock and never loses a racing undone mark", async () => {
    const id = recAs("log_water", WATER, 2);
    const slow = pg.spawnPsql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${A}';
      select perform_coach_undo('${id}', false)->>'status'; select pg_sleep(1.5); commit;`);
    let slowOut = "";
    slow.stdout.on("data", (c) => { slowOut += String(c); });
    const done = new Promise((r) => slow.on("close", r));
    await sleep(400);
    const started = Date.now();
    const second = undo(id);
    await done;
    expect(Date.now() - started).toBeGreaterThan(500);
    expect(slowOut).toContain("undone");
    expect(second).toEqual({ status: "already_undone" });
    eq("select cups from water_log", "4");
    seedMsg(15, { actions: [{ actionId: "race", kind: "save_recipe" }] });
    const race = pg.spawnPsql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${A}';
      select record_coach_undo('race', 'save_recipe', '{"kind":"save_recipe"}', null, null, false);
      select pg_sleep(1.2); commit;`);
    const raceDone = new Promise((r) => race.on("close", r));
    await sleep(400);
    expect(recVia("race", "save_recipe", A, true)).toBe("ok|t");
    await raceDone;
    eq("select count(*), bool_and(undone_at is not null) from coach_action_undos where action_id = 'race'", "1|t");
  }, 30_000);

  it("skip/restore & list mark: checks exact overrides, mutationId, and revision CAS", () => {
    const shell = (id: string, cleared = false) => ({ baseMealId: "m1", components: [], mutationId: id,
      ...(cleared ? { cleared: true } : { followPlan: true }) });
    const planned = { baseMealId: "m1", components: [], followPlan: true };
    seedPlan({ "meal-1": shell(slotId("aa"), true) }, { "meal-2": "keep" });
    const inv = { kind: "skip_slot", date: DATE, slot: "meal-1", previous: planned, applied: shell(slotId("aa"), true) };
    ok(recAs("skip_slot", inv));
    eq("select item_overrides->'meal-1'->>'followPlan', slot_notes->>'meal-2' from plan_days", "true|keep");
    const again = recAs("skip_slot", inv);
    fails(again, "undo_not_synced");
    must(`update plan_days set item_overrides = '{"meal-1":{"cleared":true,"components":[],"baseMealId":"m1",
      "title":"Later"}}'`);
    fails(again, "undo_conflict");
    must("truncate plan_days");
    seedPlan({ "meal-1": shell(slotId("a3"), true) });
    fails(recAs("skip_slot", { ...inv, applied: shell(slotId("a1"), true) }), "undo_conflict");
    eq("select item_overrides->'meal-1'->>'mutationId' from plan_days", slotId("a3"));
    must("truncate plan_days");
    seedPlan({ "meal-1": shell(slotId("b2")) });
    fails(recAs("restore_slot", { kind: "restore_slot", date: DATE, slot: "meal-1",
      previous: shell(slotId("a1"), true), applied: shell(slotId("b1")) }), "undo_conflict");
    eq("select item_overrides->'meal-1'->>'mutationId' from plan_days", slotId("b2"));
    const markRev = Date.now() + 3_600_000;
    must(`insert into food_membership_revisions values ('${A}', 'watermelon', 'avoid', null, ${markRev})`);
    ok(recAs("add_to_avoid", { kind: "add_to_avoid", name: "Watermelon, raw", nameNorm: "watermelon",
      previous: { status: "eats", note: "ok" } }, markRev));
    eq(`select status, note, rev = ${markRev + 1} from food_membership_revisions`, "eats|ok|t");
    must(`truncate food_membership_revisions;
      insert into food_membership_revisions values ('${A}', 'kale', 'avoid', null, 300)`);
    const kale = { kind: "add_to_avoid", nameNorm: "kale", previous: { status: "eats", note: null } };
    const stale = recAs("add_to_avoid", kale, 100);
    fails(stale, "undo_conflict");
    expect([must("select status, rev from food_membership_revisions"),
      must(`select undone_at is null from coach_action_undos where id = '${stale}'`)]).toEqual(["avoid|300", "t"]);
    must("update food_membership_revisions set status = 'eats', rev = 50 where name_norm = 'kale'");
    fails(recAs("add_to_avoid", kale, 100), "undo_not_synced");
    fails(recAs("add_to_avoid", { ...kale, previous: null }), "undo_local_only");
  });

  it("record_coach_undo validates ownership, kind, targets, meal items, water ml, and composed cards", () => {
    const items = [{ foodRefId: EGG, grams: 100 }];
    seedMsg(11, { actions: [{ actionId: "act-1", kind: "save_recipe" }] });
    seedMsg(12, { actions: [{ actionId: "act-w", kind: "log_water", date: DATE, ml: 480 }],
      composed: [{ wish: "eggs", items: [{ foodRefId: "x", grams: 1 }] }] });
    seedMsg(13, { actions: [{ actionId: "skip", kind: "skip_slot", date: DATE, slot: "meal-1" },
      { actionId: "avoid", kind: "add_to_avoid", name: "Kale" }, { actionId: "meal", kind: "log_meal", date: DATE,
        slot: "snack" }, { actionId: "recipe", kind: "save_recipe", name: "Egg wrap" }] });
    seedMsg(16, { actions: [{ actionId: "eggs", kind: "log_meal", date: DATE, slot: "snack", items }],
      composed: [{ wish: "eggs", items }, { wish: "none", items: [] }] });
    seedMsg(17, { actions: [{ actionId: "w1", kind: "log_water", ml: 240 },
      { actionId: "w2", kind: "log_water", ml: 480 }, { actionId: "w3", kind: "log_water" }] });
    const w = (d: string) => ({ inverse: { kind: "log_water", date: d, cups: 2, after: 6 } });
    const src = (n: number, i: number) => ({ source: [msgId(n), i] as [string, number] });
    const inv = (o: object) => ({ inverse: o });
    const rc = (aid: string, k: string, exp: string, ex: { inverse?: object; source?: [string, number] } = {},
      u = A, un = false) => expect(recVia(aid, k, u, un, ex), aid).toBe(exp);
    rc("invented", "save_recipe", "unknown_action|f"); rc("act-1", "log_meal", "kind_mismatch|f");
    rc("act-1", "save_recipe", "unknown_action|f", {}, B); rc("act-1", "save_recipe", "ok|f");
    rc("act-1", "save_recipe", "ok|t", {}, A, true); rc("act-w", "log_water", "target_mismatch|f", w("2026-10-01"));
    rc("act-w", "log_water", "ok|f", w(DATE)); rc("tap-1", "log_meal", "ok|f", src(12, 0));
    rc("tap-2", "log_meal", "unknown_action|f", src(12, 1)); rc("tap-3", "log_water", "kind_mismatch|f", src(12, 0));
    rc("tap-4", "log_meal", "unknown_action|f", src(12, 0), B); rc("tap", "log_meal", "ok|f", src(16, 0));
    rc("skip", "skip_slot", "target_mismatch|f", inv({ kind: "skip_slot", slot: "meal-1" }));
    rc("avoid", "add_to_avoid", "target_mismatch|f", inv({ kind: "add_to_avoid" }));
    rc("meal", "log_meal", "target_mismatch|f", inv({ kind: "log_meal", entryId: ENTRY }));
    rc("recipe", "save_recipe", "ok|f", inv({ kind: "save_recipe", recipeId: RECIPE, rev: 1 }));
    rc("eggs", "log_meal", "ok|f", inv({ kind: "log_meal", date: DATE, entryId: ENTRY }));
    rc("tap-empty", "log_meal", "kind_mismatch|f", src(16, 1));
    rc("w1", "log_water", "target_mismatch|f", inv({ kind: "log_water", cups: 6, after: 6 }));
    rc("w2", "log_water", "ok|f", inv({ kind: "log_water", cups: 2, after: 6 }));
    rc("w3", "log_water", "target_mismatch|f", inv({ kind: "log_water", cups: 1, after: 6 }));
    sqlErr(`insert into coach_action_undos (user_id, action_id, kind, inverse) values ('${A}', 'forged', 'log_water',` +
      ` '{"cups":2,"after":6}')`, /permission denied/, A);
    eq("select bind::text from coach_action_undos where action_id = 'recipe'", '{"name": "Egg wrap"}');
    eq("select bind::text from coach_action_undos where action_id = 'eggs'",
      `{"date": "${DATE}", "slot": "snack", "items": [["${EGG}", 100]]}`);
    eq(`select bind->'items' = '[["${EGG}", 100]]' from coach_action_undos where action_id = 'tap'`, "t");
  });

  it("composed cards, scrub, tombstone, expiry, server lifetime, and owner-only ACLs", () => {
    const tap = new Date(Date.now() - 10 * 60_000).toISOString();
    const late = new Date(Date.now() - 90 * 60_000).toISOString();
    const items = [{ foodRefId: EGG, grams: 100 }];
    seedMsg(18, { composed: [{ wish: "eggs", items }] });
    must(`update log_entries set eaten_at = '${tap}' where id = '${ENTRY}';
      insert into log_entries values ('${OTHER}', '${A}', 3, null, '2026-10-04', 'snack', '${late}');
      insert into log_items (entry_id, food_ref_id, grams) values ('${OTHER}', '${EGG}', 100)`);
    const rec = (aid: string, entryId: string, date: string, eatenAt?: string) => {
      const inv = JSON.stringify({ kind: "log_meal", date, entryId, baseRev: 3, ...(eatenAt ? { eatenAt } : {}) });
      return must(`select coalesce(r->'row'->>'id', r->>'status') from record_coach_undo('${aid}',` +
        ` 'log_meal', '${inv}', 3, null, false, '${msgId(18)}', 0) r;`, A).split("\n").pop()!;
    };
    fails(rec("a", OTHER, DATE, late), "undo_local_only");
    fails(rec("b", OTHER, "2026-10-04", tap), "undo_local_only");
    expect([rec("c", ENTRY, DATE), rec("d", ENTRY, DATE, new Date(Date.now() + 3_600_000).toISOString()),
      rec("e", ENTRY, DATE, new Date(Date.now() - 8 * 86_400_000).toISOString())])
      .toEqual(["target_mismatch", "target_mismatch", "target_mismatch"]);
    ok(rec("f", ENTRY, DATE, tap));
    eq("select id from log_entries where deleted_at is not null", ENTRY);
    seedMsg(19, { composed: [{ wish: "eggs", items }] });
    expect(recVia("six", "log_meal", A, false, { source: [msgId(19), 0], inverse: { kind: "log_meal",
      date: "2026-09-29", entryId: ENTRY, baseRev: 3, eatenAt: new Date(Date.now() - 6 * 86_400_000).toISOString() } }))
      .toBe("ok|f");
    const cards = [{ wish: "eggs", items, slot: null }, { wish: "eggs", items, slot: "meal-3" },
      { wish: "eggs", items, slot: null, pendingSlots: [{ slot: "meal-2", label: "x" }] },
      { wish: "eggs", items, slot: null, pendingSlots: [{ slot: "meal-2", label: "x" }, { slot: "meal-4", label: "y" }] },
      { wish: "eggs", items: [], slot: "meal-3" }];
    seedMsg(14, { composed: cards });
    cards.forEach((card, i) => {
      const offers = composedButtons(card as never);
      for (const slot of ["meal-1", "meal-2", "meal-3", "meal-4"]) {
        const exp = !offers.kinds.includes("set_slot_meal") ? "kind_mismatch|f"
          : offers.slots.includes(slot) ? "ok|f" : "target_mismatch|f";
        expect(recVia(`slot-${i}-${slot}`, "set_slot_meal", A, false,
          { inverse: { kind: "set_slot_meal", date: DATE, slot }, source: [msgId(14), i] }), `card ${i} ${slot}`)
          .toBe(exp);
      }
      expect(recVia(`log-${i}`, "log_meal", A, false, { source: [msgId(14), i] }))
        .toBe(offers.kinds.includes("log_meal") ? "ok|f" : "kind_mismatch|f");
    });
    eq("select bind->>'slot' from coach_action_undos where action_id = 'log-0'", "snack");
    must(`truncate coach_action_undos; delete from log_entries where id = '${OTHER}';` +
      ` update log_entries set deleted_at = null where id = '${ENTRY}'`);
    const meal = recAs("log_meal", MEAL, 3), water = recAs("log_water", WATER, 2);
    must("update coach_action_undos set created_at = now() - interval '9 days', expires_at = now() - interval '2 days'");
    eqs(["select scrub_coach_action_undos(now() - interval '1 day')",
      `select inverse::text, expected_rev is null from coach_action_undos where id = '${meal}'`,
      `select inverse::text from coach_action_undos where id = '${water}'`,
      "select scrub_coach_action_undos(now() - interval '1 day')"],
    ["2", `{"date": "${DATE}", "entryId": "${ENTRY}"}|t`, "{}", "0"]);
    sqlErr("select scrub_coach_action_undos(now())", /permission denied/, A);
    const tomb = recAs("log_water", WATER, 2); ok(tomb);
    must(`update coach_action_undos set inverse = '{}', expected_rev = null where id = '${tomb}'`);
    eq(`select undone_at is not null, inverse = '{}' from coach_action_undos where id = '${tomb}'`, "t|t", A);
    must("update water_log set cups = 6, rev = 2");
    const exp = recAs("log_water", WATER, 2);
    must(`alter table coach_action_undos disable trigger coach_action_undos_stamp;
      update coach_action_undos set created_at = now() - interval '8 days',
        expires_at = now() - interval '1 day' where id = '${exp}';
      alter table coach_action_undos enable trigger coach_action_undos_stamp;`);
    expect(undo(exp)).toEqual({ status: "expired" });
    ok(exp, A, true);
    expect(undo(exp)).toEqual({ status: "already_undone" });
    eq("select cups from water_log", "6");
    must(`insert into coach_action_undos (user_id, action_id, kind, inverse, created_at, expires_at)
      values ('${A}', 'x', 'log_water', '{}', now() + interval '1 year', now() + interval '2 years')`);
    eq("select expires_at - created_at = interval '7 days', created_at <= now() from coach_action_undos" +
      " where action_id = 'x'", "t|t");
    const owned = recAs("log_meal", { kind: "log_meal", entryId: ENTRY, baseRev: 3 }, 3);
    eq("select count(*) from coach_action_undos", "0", B);
    expect(undo(owned, B)).toEqual({ status: "not_found" });
    sqlErr(`insert into coach_action_undos (user_id, action_id, kind, inverse) values ('${A}', 'y', 'log_meal', '{}')`,
      /permission denied/, B);
    sqlErr(`update coach_action_undos set undone_at = now() where id = '${owned}'`, /permission denied/, A);
    sqlErr(`delete from coach_action_undos where id = '${owned}'`, /permission denied/, A);
    eq("select deleted_at is null from log_entries", "t");
  });
});
