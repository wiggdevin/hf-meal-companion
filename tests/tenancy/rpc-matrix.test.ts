// Refuses any non-local database before anything else runs (review r8).
import "./local-only";
import { existsSync, readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, ensureUser, runSql, userClient, type TestUser } from "../helpers/supabase";
import { randDay, readRow, syncCreate } from "./_grant-helpers";
import { authenticatedFunctions, userTables } from "./catalog";
import { build, purge, seed } from "./seed";
import rpcs from "./rpc-ops.json";
import internalRpcs from "./rpc-internal.json";

type Declared = { class: "account" | "catalog" | "pure"; case?: string; externalTest?: string; reason?: string };
type Internal = { class: "private_trigger"; table: string; trigger: string; definer?: boolean; reason?: string };
const [declared, internal] = [rpcs as Record<string, Declared>, internalRpcs as Record<string, Internal>];
const byClass = (c: Declared["class"]) => Object.entries(declared).filter(([, v]) => v.class === c);
const CASE_NAMES = new Set(["assert_caller", "apply_sync_op", "contradictions", "food_ref", "weigh_in",
  "revoke_token", "food_membership", "food_membership_op", "food_note", "sync_changes", "compute_item_snapshot",
  "recipe_accept", "recipe_consumed", "recipe_undo", "shopping_window", "coach_undo_record", "coach_undo_perform",
  "taste_confirm", "taste_undo", "care_points_sync", "care_balance", "care_purchase", "care_equip",
  "care_accolades_sync", "care_accolades_seen", "care_message_mark", "care_log_grew", "taste_dislike_remove", "taste_dislike_undo"]);
const uid = () => crypto.randomUUID();
const rowsOf = async (table: string, owner: string) => {
  const { data, error } = await adminClient().from(table).select("*").eq("user_id", owner);
  if (error) throw new Error(`read ${table}: ${error.message}`);
  return (data ?? []).map((r) => JSON.stringify(r)).sort();
};
const consumedMark = (changedAt: string, title: string, epoch = uid()) => ({
  eaten_at: changedAt, changed_at: changedAt, history_epoch: epoch, consumed: { baseMealId: `recipe:${uid()}`,
    title, components: [{ name: title, qty: 1, unit: "whole", role: "free", macros: { kcal: 100, protein: 10, carbs: 10, fat: 2 } }] },
});
describe.skipIf(!HAS_DB)("RPC manifest (spec 3.3)", () => {
  it("every function authenticated may execute is declared; definers are account", () => {
    expect(authenticatedFunctions().map((f) => f.signature).sort()).toEqual(Object.keys(declared).sort());
    expect(authenticatedFunctions().filter((f) => f.securityDefiner && declared[f.signature]?.class !== "account")
      .map((f) => f.signature)).toEqual([]);
  });
  it("catalog and pure functions are invoker, name no account table, and state a reason", () => {
    const [owned, list] = [userTables(), [...byClass("catalog"), ...byClass("pure")]];
    expect(list.filter(([sig]) => {
      const src = runSql(`select prosecdef || '|' || prosrc from pg_proc where oid = '${sig}'::regprocedure`);
      const sep = src.indexOf("|");
      return src.slice(0, sep) === "true" || owned.some((t) =>
        new RegExp(`\\b(from|join|update|into)\\s+(public\\.)?${t}\\b`, "i").test(src.slice(sep + 1)));
    }).map(([sig]) => sig)).toEqual([]);
    expect(list.filter(([, v]) => (v.reason ?? "").length < 20).map(([k]) => k)).toEqual([]);
  });
  it("every account function names an executed case or an existing external test", () => {
    expect(byClass("account").filter(([, v]) => {
      if (v.case) return !CASE_NAMES.has(v.case);
      if (!v.externalTest) return true;
      const [file, name] = v.externalTest.split("::");
      return !existsSync(file) || !readFileSync(file, "utf8").includes(`it("${name}"`);
    }).map(([k]) => k)).toEqual([]);
  });
  it("private guard is a revoked trigger on the declared table (definer unless declared invoker)", () => {
    for (const [sig, e] of Object.entries(internal)) {
      expect([e.class, declared[sig]]).toEqual(["private_trigger", undefined]);
      const found = runSql(`select p.prosecdef || '|' || has_function_privilege('authenticated', p.oid, 'execute') || '|' || `
        + `coalesce(t.tgenabled::text, '') from pg_proc p join pg_namespace n on n.oid=p.pronamespace and n.nspname='public' `
        + `left join pg_trigger t on t.tgfoid=p.oid and t.tgname='${e.trigger}' and t.tgrelid='public.${e.table}'::regclass `
        + `where p.oid='public.${sig}'::regprocedure`);
      expect(found).toBe(`${e.definer ?? true}|false|O`);
    }
  });
});
describe.skipIf(!HAS_BRANCH)("account RPCs, called by A with B's ids (spec 3.3)", () => {
  let [a, b, asA, asB] = [{} as TestUser, {} as TestUser, {} as SupabaseClient, {} as SupabaseClient];
  const admin = () => adminClient();
  const snap = (tables: readonly string[], owner = b.id) => Promise.all(tables.map((t) => rowsOf(t, owner)));
  const dayUtc = () => ({ p_local_date: randDay(2041), p_zone: "UTC" });
  beforeAll(async () => {
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await purge([a.id, b.id]);
    [asA, asB] = await Promise.all([userClient(a), userClient(b)]);
  });
  afterAll(async () => { await purge([a.id, b.id]); });
  const ok = (r: { error: unknown }) => expect(r.error).toBeNull();
  const care = (fn: string, extra: Record<string, unknown>, tables: string[], own: { match?: object; eq?: unknown },
    ownExtra: Record<string, unknown> = extra) =>
    assertForb(fn, { p_user_id: b.id, ...extra }, tables, { args: { p_user_id: b.id, ...ownExtra }, ...own });
  const assertForb = async (fn: string, args: Record<string, unknown>, tables: readonly string[] = [],
    own?: { args: Record<string, unknown>; match?: object; eq?: unknown }) => {
    const before = await snap(tables);
    const { data, error } = await asA.rpc(fn, args);
    expect([error?.message?.includes("forbidden"), data]).toEqual([true, null]);
    expect(await snap(tables)).toEqual(before);
    if (!own) return;
    const c = await asB.rpc(fn, own.args);
    ok(c);
    if (own.match) expect(c.data).toMatchObject(own.match);
    if ("eq" in own) expect(c.data).toBe(own.eq);
  };
  const assert42501 = async (calls: readonly (readonly [string, Record<string, unknown>])[], watch: [string, string][] = []) => {
    const snapW = () => Promise.all(watch.map(([t, owner]) => rowsOf(t, owner)));
    const before = await snapW();
    for (const [fn, args] of calls) {
      const { data, error } = await asA.rpc(fn, args);
      expect({ fn, code: error?.code, data }).toEqual({ fn, code: "42501", data: null });
    }
    expect(await snapW()).toEqual(before);
  };
  const checkOwned = async (table: string, fn: string, makeArgs: (f: Awaited<ReturnType<typeof seed>>) => Record<string, unknown>,
    notFound: boolean, setup?: () => Promise<void>) => {
    const f = await seed(table, b.id);
    if (setup) await setup();
    const before = await rowsOf(table, b.id);
    expect((await asB.from(table).select("id").eq("id", f.match.id).single()).data?.id).toBe(f.match.id);
    const res = await asA.rpc(fn, makeArgs(f));
    if (notFound) expect([res.error, res.data]).toEqual([null, expect.objectContaining({ status: "not_found" })]);
    else expect(res.error).not.toBeNull();
    expect(await rowsOf(table, b.id)).toEqual(before);
  };
  const checkUndo = async (table: string, fn: string, tables: string[]) => {
    if (tables.includes("user_settings")) await seed("user_settings", b.id);
    const actionId = String(((await seed(table, b.id)).row as { action_id: string }).action_id);
    const before = await snap(tables);
    await assertForb(fn, { p_user_id: b.id, p_action_id: actionId }, tables);
    expect((await asA.rpc(fn, { p_user_id: a.id, p_action_id: actionId })).data).toMatchObject({ status: "not_found" });
    expect(await snap(tables)).toEqual(before);
  };
  const tasteSeedForb = async (fn: string, args: Record<string, unknown>, tables: string[]) => {
    await seed("user_settings", b.id);
    await assertForb(fn, { p_user_id: b.id, ...args }, tables);
  };
  const membership = (extra: Record<string, unknown> = {}) => assertForb("set_food_membership",
    { p_user: b.id, p_name_norm: `tenancy ${uid()}`, p_status: "eats", p_note: null, p_rev: 0, ...extra }, ["food_membership_revisions"]);
  const CASES: Record<string, () => Promise<void>> = {
    assert_caller: async () => {
      await assertForb("_sync_assert_caller", { p_user_id: b.id });
      ok(await asA.rpc("_sync_assert_caller", { p_user_id: a.id }));
    }, apply_sync_op: async () => {
      const date = randDay();
      await syncCreate(admin(), b.id, "water_log", date, { cups: 3 });
      await assertForb("apply_sync_op", { p_user_id: b.id, p_op: { op_id: uid(), entity: "water_log", entity_id: date,
        kind: "update", base_rev: 1, payload: { cups: 99 }, client_ts: new Date().toISOString() } }, ["water_log"]);
    }, contradictions: () => assertForb("food_membership_contradictions", { p_user: b.id }),
    food_ref: async () => {
      const food = await seed("user_foods", b.id);
      for (const p_user_id of [b.id, a.id])
        await assertForb("get_or_create_food_ref", { p_user_id, p_kind: "user", p_catalog_food_id: null, p_user_food_id: food.match.id });
      expect(await readRow(admin(), "food_refs", { user_food_id: food.match.id })).toBeNull();
    }, weigh_in: async () => {
      const before = await rowsOf("health_samples", b.id);
      const { data, error } = await asA.rpc("health_weigh_in", { p_local_date: randDay(2020), p_tz: "UTC", p_kg: 70 });
      expect(error?.message ?? null).toBeNull();
      expect((await readRow(admin(), "health_samples", { id: (data as { sample_id: string }[])[0].sample_id }))?.user_id).toBe(a.id);
      expect(await rowsOf("health_samples", b.id)).toEqual(before);
    }, revoke_token: async () => {
      const [token, before] = [await seed("api_tokens", b.id), await rowsOf("api_tokens", b.id)];
      await assertForb("revoke_api_token", { p_user_id: b.id, p_token_id: token.match.id });
      expect((await asA.rpc("revoke_api_token", { p_user_id: a.id, p_token_id: token.match.id })).data).toBe(false);
      expect(await rowsOf("api_tokens", b.id)).toEqual(before);
    }, food_membership: () => membership(), food_membership_op: () => membership({ p_op_id: uid() }),
    food_note: async () => {
      const food = await seed("user_foods", b.id);
      await assertForb("save_food_note", { p_user: b.id, p_food_id: food.match.id, p_food_ref_id: null,
        p_base_rev: food.row.rev ?? 1, p_expected_note: null, p_note: "cross-account note" }, ["user_foods", "food_note_authority"]);
    }, sync_changes: async () => {
      await syncCreate(admin(), b.id, "water_log", randDay(), { cups: 1 });
      await assertForb("sync_changes", { p_user_id: b.id, p_since: 0, p_limit: 10 });
    }, compute_item_snapshot: async () => {
      const [foodId, refId] = [uid(), uid()];
      ok(await admin().from("user_foods").insert(
        { id: foodId, user_id: b.id, kind: "custom", name: "canary food", per_100g: { protein: 42 } }));
      ok(await admin().from("food_refs").insert({ id: refId, kind: "user", user_food_id: foodId }));
      expect((await asB.rpc("compute_item_snapshot", { p_food_ref_id: refId, p_grams: 100 })).data)
        .toMatchObject({ protein: { amount: 42 } });
      const forA = await asA.rpc("compute_item_snapshot", { p_food_ref_id: refId, p_grams: 100 });
      expect([forA.error, forA.data]).toEqual([null, {}]);
    }, recipe_accept: () => checkOwned("recipe_plan_previews", "recipe_accept_preview",
      (p) => ({ p_preview_id: p.match.id, p_request_id: uid(), p_accept_approximate: false }), false),
    recipe_consumed: () => checkOwned("recipe_plan_selections", "recipe_log_consumed",
      (s) => ({ p_request_id: uid(), p_local_date: s.row.local_date, p_slot_id: "meal-1",
        p_selection_id: s.match.id, p_plan_revision: 1, p_actual_servings: 1 }),
      false, async () => { await seed("recipe_plan_state", a.id); }),
    recipe_undo: async () => {
      const [date, changedAt, epoch] = [String((await seed("plan_days", b.id)).row.local_date), "2041-01-01T12:00:00Z", uid()];
      const mark = consumedMark(changedAt, "B canary meal", epoch);
      ok(await asA.from("plan_days").insert({ user_id: a.id, local_date: date }));
      ok(await admin().from("recipe_consumed_slot_state").insert(
        { user_id: b.id, local_date: date, slot_id: "meal-1", mark, history_epoch: epoch }));
      ok(await admin().from("plan_days").update({ eaten_slots: { "meal-1": mark } }).eq("user_id", b.id).eq("local_date", date));
      ok(await asB.from("plan_days").update({ eaten_slots: {} }).eq("user_id", b.id).eq("local_date", date));
      expect((await readRow(admin(), "plan_days", { user_id: b.id, local_date: date }))?.eaten_slots).toEqual({ "meal-1": mark });
      const before = await snap(["plan_days", "recipe_consumed_slot_state"]);
      const args = { p_request_id: uid(), p_local_date: date, p_slot_id: "meal-1", p_expected_changed_at: changedAt };
      expect((await asA.rpc("recipe_undo_consumed", args)).error?.message).toContain("logged meal changed");
      expect(await snap(["plan_days", "recipe_consumed_slot_state"])).toEqual(before);
      const ctrl = await asB.rpc("recipe_undo_consumed", { ...args, p_request_id: uid() });
      expect([ctrl.error, ctrl.data]).toEqual([null, expect.objectContaining({ replayed: false })]);
      expect(await rowsOf("recipe_consumed_slot_state", b.id)).not.toEqual(before[1]);
    }, coach_undo_record: async () => {
      const [msg, actionId] = [await seed("coach_messages", b.id), uid()];
      ok(await admin().from("coach_messages").update({ role: "assistant", tool_calls: {
        actions: [{ actionId, kind: "save_recipe", name: "B canary" }],
        composed: [{ wish: "eggs", items: [{ foodRefId: uid(), grams: 100 }] }] } }).eq("id", msg.match.id));
      const before = await rowsOf("coach_action_undos", b.id);
      const call = (as: SupabaseClient, id: string, src: boolean) => as.rpc("record_coach_undo", {
        p_action_id: id, p_kind: "save_recipe", p_inverse: { kind: "save_recipe" }, p_expected_rev: 1,
        p_thread_id: null, p_undone: false, p_source_message: src ? msg.match.id : null, p_source_card: src ? 0 : null });
      expect((await call(asA, actionId, false)).data).toMatchObject({ status: "unknown_action" });
      expect((await call(asA, uid(), true)).data).toMatchObject({ status: "unknown_action" });
      expect(await rowsOf("coach_action_undos", b.id)).toEqual(before);
      expect((await call(asB, actionId, false)).data).toMatchObject({ status: "ok" });
      expect(await rowsOf("coach_action_undos", b.id)).not.toEqual(before);
    }, taste_confirm: () => tasteSeedForb("taste_chips_confirm", { p_action_id: "00000000-0000-4000-8000-0000000000f1",
      p_source: "settings", p_dislikes: ["t:bitter"], p_cuisines: [], p_coach: null }, ["user_settings", "taste_chip_receipts"]),
    taste_undo: () => checkUndo("taste_chip_receipts", "taste_chips_undo", ["user_settings", "taste_chip_receipts"]),
    taste_dislike_remove: () => tasteSeedForb("taste_dislike_remove",
      { p_action_id: "00000000-0000-4000-8000-0000000000f3", p_key: "t:bitter" }, ["taste_dislike_removals"]),
    taste_dislike_undo: () => checkUndo("taste_dislike_removals", "taste_dislike_remove_undo", ["taste_dislike_removals"]),
    coach_undo_perform: async () => {
      const [rec, before] = [await seed("coach_action_undos", b.id), await rowsOf("coach_action_undos", b.id)];
      for (const p_local of [false, true]) {
        const res = await asA.rpc("perform_coach_undo", { p_undo_id: rec.match.id, p_local });
        expect([res.error, res.data]).toEqual([null, expect.objectContaining({ status: "not_found" })]);
      }
      expect(await rowsOf("coach_action_undos", b.id)).toEqual(before);
      expect((await asB.rpc("perform_coach_undo", { p_undo_id: rec.match.id, p_local: true })).data).toMatchObject({ status: "undone" });
      expect((await readRow(admin(), "coach_action_undos", rec.match))?.undone_at).not.toBeNull();
    }, shopping_window: () => checkOwned("shopping_purchase_windows", "shopping_patch_purchase_window", (w) =>
      ({ p_period_id: w.row.period_id, p_window_id: w.match.id, p_expected_revision: 1, p_request_id: uid(), p_patch: { checked: true } }),
    true),
    // care_points_sync refuses future dates, so the control call uses today's real UTC date.
    care_points_sync: () => care("care_points_sync", dayUtc(), ["care_points_ledger"],
      { match: { balance: expect.any(Number) } }, { p_local_date: new Date().toISOString().slice(0, 10), p_zone: "UTC" }),
    care_balance: () => care("care_balance", {}, ["care_points_ledger"],
      { match: { balance: expect.any(Number), pending: expect.any(Number) } }),
    care_purchase: () => care("care_purchase", { p_item_id: "leaf-pin", p_action_id: uid(), ...dayUtc() },
      ["care_inventory", "care_purchase_receipts"], { match: { status: expect.any(String) } },
      { p_item_id: "leaf-pin", p_action_id: uid(), ...dayUtc() }),
    care_equip: () => care("care_equip", { p_slot: "pin", p_item_id: null, p_rev: null }, ["care_equipped"], { match: { status: "ok" } }),
    care_accolades_sync: () => care("care_accolades_sync", dayUtc(), ["care_accolades"], { match: { granted: expect.any(Array) } }),
    care_accolades_seen: async () => {
      const grant = await seed("care_accolades", b.id);
      await care("care_accolades_seen", { p_keys: ["first-meal"] }, ["care_accolades"], { eq: 1 });
      expect((await readRow(admin(), "care_accolades", grant.match))?.seen_at).not.toBeNull();
    }, care_message_mark: async () => {
      const msg = await seed("care_messages", b.id);
      await care("care_message_mark", { p_id: msg.match.id, p_action: "read" }, ["care_messages"], { eq: true });
    }, care_log_grew: () => care("care_log_grew", { p_op_id: uid(), p_zone: "UTC" }, [],
      { match: { grew: false } }, { p_op_id: uid(), p_zone: "UTC" }), };
  for (const [sig, v] of byClass("account")) if (v.case) it(`${sig}: ${v.case}`, () => CASES[v.case!]());
  it("the private plan-day guard rejects a forged consumed marker", async () => {
    const date = randDay(2060);
    const { error } = await asA.from("plan_days").insert({ user_id: a.id, local_date: date,
      eaten_slots: { "meal-1": consumedMark("2060-01-01T12:00:00Z", "Forged recipe") } });
    expect(error?.message).toContain("recipe history marker requires online logging");
    expect(await readRow(admin(), "plan_days", { user_id: a.id, local_date: date })).toBeNull();
  });
  it("sync internals (_sync_current, _sync_upsert, _sync_tombstone) are refused to A", async () => {
    const [date, food] = [randDay(), await seed("user_foods", b.id)];
    await syncCreate(admin(), b.id, "water_log", date, { cups: 3 });
    const before = await rowsOf("water_log", b.id);
    const cur = await asA.rpc("_sync_current", { p_user_id: b.id, p_entity: "water_log", p_key: date });
    expect([cur.error !== null, cur.data]).toEqual([true, null]);
    expect((await asA.rpc("_sync_upsert", { p_user_id: b.id, p_entity: "water_log", p_key: date,
      p_payload: { cups: 77 }, p_rev: 2 })).error).not.toBeNull();
    expect(await rowsOf("water_log", b.id)).toEqual(before);
    expect((await asA.rpc("_sync_tombstone", { p_user_id: b.id, p_entity: "user_foods", p_key: food.match.id,
      p_kind: "delete", p_rev: 2 })).error).not.toBeNull();
    expect((await readRow(admin(), "user_foods", food.match))?.deleted_at).toBeNull();
  });
  it.each(["A", "B"] as const)("target writers are refused to A for %s (service role only)", async (who) => {
    const owner = who === "A" ? a.id : b.id;
    const [profile, proposal] = [await seed("target_profiles", owner), await seed("target_proposals", owner)];
    expect(profile.match).toBeTruthy();
    const base = { p_user_id: owner, p_row: {} };
    const cas = { ...base, p_expected_id: null, p_expected_settings_rev: null };
    await assert42501([["write_target_revision", base], ["write_target_revision_if_active", cas],
      ["write_target_revision_pair", { ...base, p_predecessor: {} }], ["write_target_revision_checked", base],
      ["write_target_revision_if_active_checked", cas],
      ["write_target_revision_over_checked", { ...base, p_expected_id: null }],
      ["approve_target_proposal", { p_user_id: owner, p_proposal_id: String(proposal.match.id) }],
    ], [["target_profiles", owner], ["target_proposals", owner]]);
  });
  it("retention purges, telemetry writers, and direct telemetry inserts are refused with 42501", async () => {
    await assert42501(["client_timings_purge", "ai_calls_purge", "job_runs_purge", "recipe_plan_previews_purge"]
      .map((fn) => [fn, { p_max: 1 }] as const));
    const [signal, step] = [(await seed("food_signal_events", b.id)).row, (await seed("onboarding_events", b.id)).row];
    const batches = [["record_food_signals", { p_events: [signal] }], ["record_onboarding_events", { p_events: [step] }]] as const;
    await assert42501([...batches, ...[a.id, b.id].flatMap((p_user_id) =>
      batches.map(([fn, args]) => [`${fn}_for`, { p_user_id, ...args }] as const))],
    [["food_signal_events", b.id], ["onboarding_events", b.id], ["food_signal_events", a.id], ["onboarding_events", a.id]]);
    for (const table of ["client_timings", "food_signal_events", "onboarding_events"] as const) {
      const f = await build(table, a.id);
      expect({ table, code: (await asA.from(table).insert(f.row)).error?.code }).toEqual({ table, code: "42501" });
      expect(await readRow(admin(), table, f.match)).toBeNull();
    }
  });
});
