import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HAS_BRANCH, HAS_DB, adminClient, pgEnvFromUrl, runSql, userClient, type TestUser } from "../helpers/supabase";
import { seedPilotCatalog } from "@/lib/server/recipe-catalog-seed";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { adaptRecipeServing } from "@/lib/recipes/adapt";
import { acceptPreview, previewRecipe, previewShopping } from "@/lib/server/recipe-plan";
import { createLine, getPeriod, patchLine } from "@/lib/shopping/repository";
import { identityKey } from "@/lib/shopping/aggregate";

const isLocalHost = (raw: string) => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(raw).hostname); } catch { return false; }
};
const LOCAL = HAS_BRANCH && isLocalHost(process.env.SUPABASE_TEST_URL ?? "");
const LOCAL_DB = HAS_DB && isLocalHost(process.env.SUPABASE_TEST_DB_URL ?? "");
const [AUTHORITY_DATE, STEW_SLUG] = ["2099-04-01", "beef-tomato-vegetable-stew"];
const uuid = () => crypto.randomUUID();
const expiresAt = () => new Date(Date.now() + 20 * 60_000).toISOString();
const stewPilot = () => pilotRecipes().find((r) => r.recipeId === STEW_SLUG)!;
const clear = (baseMealId: string, extra: Record<string, unknown> = {}) => ({ baseMealId, components: [], cleared: true, ...extra });
const makeDraft = (startDate: string, endDate: string, mealCoverage: string[],
  variety: "balanced" | "repeat_friendly" | "high" = "balanced") => ({ startDate, endDate, timezone: "America/Denver",
  people: 1, mealCoverage, mode: "balanced" as const, effort: "standard" as const, maxActiveMinutes: null,
  variety, budgetAmount: null, currency: "USD", locale: "US-CO", lockMode: "none" as const });
const targetRow = (userId: string, date: string, rev: number, kcal: number, carb: number) => ({
  user_id: userId, effective_from: date, rev, kcal_train: kcal, kcal_rest: kcal, authored_by: "user", mode: "grams",
  protein_g: 120, fat_g: 70, carb_g: carb, protein_g_min: 120,
  training_macros: { kcal, protein: 120, fat: 70, carbs: carb }, rest_macros: { kcal, protein: 120, fat: 70, carbs: carb },
});
const runPsql = (args: string[], stdin?: string) => {
  const child = spawn("psql", ["-At", "-v", "ON_ERROR_STOP=1", ...args], {
    env: { ...process.env, ...pgEnvFromUrl(process.env.SUPABASE_TEST_DB_URL!) },
    stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  if (stdin !== undefined) child.stdin?.end(stdin);
  return child;
};
const must = async <T>(p: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> => {
  const { data, error } = await p; expect(error).toBeNull(); return data as T;
};
const ok = async (p: PromiseLike<{ error: unknown }>) => { expect((await p).error).toBeNull(); };
const byIdKey = <T extends { identity: Parameters<typeof identityKey>[0] | null }>(lines: T[], id: Parameters<typeof identityKey>[0]) =>
  lines.find((l) => l.identity && identityKey(l.identity) === identityKey(id))!;

describe.skipIf(!LOCAL)("recipe proof RPCs on an approved local test stack", () => {
  let a: TestUser, b: TestUser, aClient: SupabaseClient, bClient: SupabaseClient, admin: SupabaseClient;
  let targetId = "", targetRev = 0; const previewIds: string[] = [];
  const acceptRpc = (c: SupabaseClient, p_preview_id: string, p_request_id = uuid()) =>
    c.rpc("recipe_accept_preview", { p_preview_id, p_request_id, p_accept_approximate: true });
  const expectCode = async (p: PromiseLike<{ error: { code?: string } | null }>, code: string) =>
    expect((await p).error?.code).toBe(code);
  const storePreview = async (kind: string, proof: unknown, stateRev: number) => {
    const id = await must<string>(admin.rpc("recipe_store_preview", {
      p_user_id: a.id, p_kind: kind, p_state_rev: stateRev, p_expires_at: expiresAt(), p_proof: proof }));
    previewIds.push(id); return id;
  };
  const acceptForged = async (previewId: string, mutate: (proof: Record<string, unknown>) => void) => {
    const stored = await must<{ proof: unknown; state_rev: number }>(
      admin.from("recipe_plan_previews").select("proof,state_rev").eq("id", previewId).single());
    const proof = structuredClone(stored.proof) as Record<string, unknown>;
    mutate(proof);
    return acceptRpc(aClient, await storePreview("shopping", proof, stored.state_rev));
  };
  const stewRoot = async () => {
    await seedPilotCatalog(admin);
    return must<{ id: string; current_revision_id: string }>(
      admin.from("recipe_catalog").select("id,current_revision_id").eq("slug", STEW_SLUG).single());
  };
  const ins = <T = { id: string }>(table: string, row: Record<string, unknown>) =>
    must<T>(admin.from(table).insert(row).select("id").single());
  const insDay = (date: string, extra: Record<string, unknown> = {}) =>
    ok(admin.from("plan_days").insert({ user_id: a.id, local_date: date, ...extra }));
  const updDay = (date: string, patch: Record<string, unknown>) =>
    ok(admin.from("plan_days").update(patch).eq("user_id", a.id).eq("local_date", date));
  const supAt = async (id: string) =>
    (await aClient.from("recipe_plan_selections").select("superseded_at").eq("id", id).single()).data?.superseded_at;
  const dayRow = (c: SupabaseClient, date: string) =>
    must<{ eaten_slots: Record<string, unknown>; slot_notes: Record<string, unknown>; rev: number }>(
      c.from("plan_days").select("eaten_slots,slot_notes,rev").eq("local_date", date).single());
  const syncStatus = async (c: SupabaseClient, date: string, base_rev: number, payload: Record<string, unknown>, status: string) => {
    const res = await must<{ status: string }>(c.rpc("apply_sync_op", { p_user_id: a.id, p_op: {
      op_id: uuid(), entity: "plan_days", entity_id: date, kind: "update", base_rev, payload, client_ts: new Date().toISOString(),
    } }));
    expect(res.status).toBe(status);
  };
  const syncSince = (c: SupabaseClient, p_since: number) =>
    must<{ seq: number; current?: { eaten_slots?: Record<string, { eaten_at?: unknown }> } }[]>(
      c.rpc("sync_changes", { p_user_id: a.id, p_since, p_limit: 500 }));
  const patchWin = (p_period_id: string, p_window_id: string, p_expected_revision: number, p_patch: Record<string, unknown>) =>
    aClient.rpc("shopping_patch_purchase_window", { p_period_id, p_window_id, p_expected_revision, p_request_id: uuid(), p_patch });
  const stewChoice = (root: { id: string; current_revision_id: string }, slotId: string,
    servingFraction: number, expectedPlanRevision: number) => ({ localDate: AUTHORITY_DATE, slotId,
    recipeId: root.id, recipeRevisionId: root.current_revision_id, servingFraction, expectedPlanRevision, evidenceIssues: [] });
  const shopPreview = (draft: ReturnType<typeof makeDraft>, extra: Record<string, unknown> = {}) =>
    previewShopping(aClient, a.id, { draft, basket: [], ...extra });
  const shopAccept = (previewId: string) => acceptPreview(aClient, a.id, previewId, uuid(), true);
  const withTemp = async (table: string, row: Record<string, unknown>, fn: () => Promise<void>) => {
    const { id } = await ins(table, row);
    try { await fn(); } finally { await admin.from(table).delete().eq("id", id); }
  };
  const acceptStew = async (date: string, slotId: "meal-1" | "meal-2" | "meal-3", servingFraction: number, c = aClient) => {
    const root = await stewRoot();
    return (await acceptPreview(c, a.id, (await previewRecipe(c, a.id, root.id, { date, slotId, servingFraction })).previewId,
      uuid(), true)).selections[0];
  };
  const logRpc = (c: SupabaseClient, p_request_id: string, date: string, sel: { id: string; planRevision: number }) =>
    c.rpc("recipe_log_consumed", { p_request_id, p_local_date: date, p_slot_id: "meal-3",
      p_selection_id: sel.id, p_plan_revision: sel.planRevision, p_actual_servings: 0.25 });
  const undoRpc = (c: SupabaseClient, p_request_id: string, date: string, p_expected_changed_at: string) =>
    c.rpc("recipe_undo_consumed", { p_request_id, p_local_date: date, p_slot_id: "meal-3", p_expected_changed_at });

  async function issue(choices: unknown[] = []): Promise<string> {
    const [state, catalog] = await Promise.all([
      must<{ rev: number } | null>(aClient.from("recipe_plan_state").select("rev").eq("user_id", a.id).maybeSingle()),
      must<{ rev: number }>(aClient.from("recipe_catalog_clock").select("rev").eq("id", 1).single()),
    ]);
    // W072: a preview's state rev is the account's rev plus the global catalog rev.
    const withBaselines = await Promise.all(choices.map(async (choice) => {
      const row = choice as { localDate: string; slotId: string };
      const day = await must<{ rev: number; swaps: Record<string, unknown>; item_overrides: Record<string, unknown>;
        eaten_slots: Record<string, unknown> } | null>(aClient.from("plan_days").select("rev,swaps,item_overrides,eaten_slots")
        .eq("user_id", a.id).eq("local_date", row.localDate).maybeSingle());
      return { ...row, slotBaseline: { dayRevision: day?.rev ?? 0, swap: day?.swaps?.[row.slotId] ?? null,
        override: day?.item_overrides?.[row.slotId] ?? null, eaten: day?.eaten_slots?.[row.slotId] ?? null } };
    }));
    return storePreview("recipe", { authorityDate: AUTHORITY_DATE,
      authority: { targetRevisionId: targetId, targetRevision: targetRev }, choices: withBaselines, blockingIssues: [],
    }, Number(state?.rev ?? 0) + Number(catalog.rev));
  }
  beforeAll(async () => {
    admin = adminClient();
    const tempUser = async (): Promise<TestUser> => {
      const [email, password] = [`recipe-proof-${uuid()}@meal-companion.test`, `Local-${uuid()}-1`];
      const res = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (res.error || !res.data.user) throw res.error ?? new Error("Test user failed");
      return { id: res.data.user.id, email, password };
    };
    [a, b] = await Promise.all([tempUser(), tempUser()]);
    [aClient, bClient] = await Promise.all([userClient(a), userClient(b)]);
    const prior = await must(admin.from("target_profiles").select("rev").eq("user_id", a.id)
      .order("rev", { ascending: false }).limit(1));
    targetRev = Number(prior[0]?.rev ?? 0) + 1;
    targetId = (await ins("target_profiles", targetRow(a.id, AUTHORITY_DATE, targetRev, 2000, 200))).id;
  });
  afterAll(async () => {
    if (!admin || !a) return;
    for (const id of previewIds) await admin.from("recipe_plan_previews").delete().eq("id", id).eq("user_id", a.id);
    await admin.from("recipe_plan_selections").delete().eq("user_id", a.id);
    if (targetId) await admin.from("target_profiles").delete().eq("id", targetId);
    for (const u of [a, b]) if (u?.id) await ok(admin.auth.admin.deleteUser(u.id));
  });
  it("denies forged proofs, scopes proof/accept to owner, and rejects stale clocks", async () => {
    const forged = await aClient.rpc("recipe_store_preview", { p_user_id: a.id, p_kind: "recipe", p_state_rev: 0,
      p_expires_at: expiresAt(), p_proof: { authorityDate: AUTHORITY_DATE, authority: {},
        choices: [{ nutritionSnapshot: { kcal: { value: 1_000_000 } } }], blockingIssues: [] } });
    expect([Boolean(forged.error), forged.data]).toEqual([true, null]);

    const id = await issue();
    expect((await bClient.from("recipe_plan_previews").select("id").eq("id", id)).data).toEqual([]);
    await expectCode(acceptRpc(bClient, id), "P0002");
    const key = uuid();
    const [first, retry] = [await acceptRpc(aClient, id, key), await acceptRpc(aClient, id, key)];
    expect([first.error, retry.error, retry.data]).toEqual([null, null, first.data]);
    await expectCode(acceptRpc(aClient, id), "40001");
    const [userProof, profileId] = [await issue(), `recipe-clock-${uuid()}`];
    await ok(admin.from("user_dietary_profiles").insert({ user_id: a.id, profile_id: profileId,
      source: "user_stated", confirmed_at: new Date().toISOString(), rules: [] }));
    try { await expectCode(acceptRpc(aClient, userProof), "40001"); }
    finally { await admin.from("user_dietary_profiles").delete().eq("user_id", a.id).eq("profile_id", profileId); }
    const globalProof = await issue();
    await withTemp("recipe_catalog", { slug: `recipe-clock-${uuid()}`, author: "Test", rights_kind: "original",
      rights_record: "Local clock test only", source_revision: "test", publication_state: "draft" },
    () => expectCode(acceptRpc(aClient, globalProof), "40001"));
  });
  it.skipIf(!LOCAL_DB)("scopes private food ref clocks while concurrent owners edit foods", async () => {
    const addFoods = async (prefix: string) => {
      const pair = [[uuid(), a.id], [uuid(), b.id]] as const;
      for (const [id, owner] of pair) await ok(admin.from("user_foods")
        .insert({ id, user_id: owner, name: `${prefix} ${id}`, kind: "custom" }));
      return pair.map(([id]) => id);
    };
    const [, bFood] = await addFoods("Clock food");
    const unaffectedProof = await issue();
    await ok(admin.from("food_refs").insert({ kind: "user", user_food_id: bFood }));
    await ok(acceptRpc(aClient, unaffectedProof));
    const [nextAFood, nextBFood] = await addFoods("Concurrent food");
    const ownProof = await issue();
    // Both transactions hold their own account clock before creating private refs (no global deadlock).
    const editAndAddRef = (foodId: string) => new Promise<void>((resolve, reject) => {
      const child = runPsql(["-c", `begin; set local lock_timeout = '5s'; update public.user_foods set name = name || ' edited'`
        + ` where id = '${foodId}'; select pg_sleep(0.6); insert into public.food_refs(kind, user_food_id)`
        + ` values ('user', '${foodId}'); commit;`]);
      let errors = "";
      child.stderr?.setEncoding("utf8").on("data", (c: string) => { errors += c; });
      child.on("error", reject).on("exit", (code) => code === 0 ? resolve() : reject(new Error(errors)));
    });
    await Promise.all([editAndAddRef(nextAFood), editAndAddRef(nextBFood)]);
    await expectCode(acceptRpc(aClient, ownProof), "40001");
    const catalogProof = await issue();
    const cat = await ins("catalog_foods", { source: "fdc_branded", source_id: `clock-${uuid()}` });
    const ref = await ins("food_refs", { kind: "catalog", catalog_food_id: cat.id });
    await expectCode(acceptRpc(aClient, catalogProof), "40001");
    await ok(admin.from("food_refs").delete().eq("id", ref.id));
    await ok(admin.from("catalog_foods").delete().eq("id", cat.id));
  });
  it("rejects scheduled target transitions and stale slots, and commits a real portion", async () => {
    await withTemp("target_profiles", targetRow(a.id, "2099-04-02", targetRev + 1, 2200, 250), async () => {
      const res = await acceptRpc(aClient, await issue([{ localDate: "2099-04-02", slotId: "meal-1" }]));
      expect([res.error?.code, /target changed for meal date/.test(res.error?.message ?? "")]).toEqual(["40001", true]);
    });
    const root = await stewRoot();
    const stale = await acceptRpc(aClient, await issue([stewChoice(root, "meal-1", 1, 9)]));
    expect([stale.error?.code, /plan selection changed/.test(stale.error?.message ?? "")]).toEqual(["40001", true]);
    const accepted = await must<{ selections: [{ id: string; ingredient_snapshot: { quantity: number;
      nutritionEvidence: { kcal: { sourceKey: string } } }[]; nutrition_snapshot: { kcal: { value: number } } }] }>(
      acceptRpc(aClient, await issue([stewChoice(root, "meal-2", 0.5, 0)])));
    const [row, expected] = [accepted.selections[0], adaptRecipeServing(stewPilot(), 0.5, { retainedFractionBySeq: {} })];
    expect(row.ingredient_snapshot.map((l) => Number(l.quantity))).toEqual(expected.lines.map((l) => l.quantity));
    expect(row.ingredient_snapshot[0].nutritionEvidence.kcal.sourceKey).toBe(expected.lines[0].nutritionEvidence?.kcal.sourceKey);
    expect(Number(row.nutrition_snapshot.kcal.value)).toBeCloseTo(expected.nutrition.kcal.value!, 4);
    expect((await bClient.from("recipe_plan_selections").select("id").eq("id", row.id)).data).toEqual([]);
    await insDay(AUTHORITY_DATE, { item_overrides: { "meal-2": clear(`recipe:${root.current_revision_id}`) } });
    expect(await supAt(row.id)).not.toBeNull();
  });
  it("handles captured clear replays, time-only edits, fresh-preview edits, and avoided-food staleness", async () => {
    const oldClear = clear("old-meal");
    await insDay("2099-04-03", { item_overrides: { "meal-1": oldClear }, slot_notes: { "meal-2": "Keep this" } });
    const s1 = await acceptStew("2099-04-03", "meal-1", 0.5);
    expect(s1.baselineOverride).toEqual(oldClear);
    await updDay("2099-04-03", { item_overrides: { "meal-1": oldClear },
      slot_notes: { "meal-2": "Keep this", "meal-3": "Offline note" }, rev: 2 });
    expect(await supAt(s1.id)).toBeNull();
    await updDay("2099-04-03", { item_overrides: { "meal-1": clear("new-meal") }, rev: 3 });
    expect(await supAt(s1.id)).not.toBeNull();
    const [avoidDate, root] = ["2099-04-04", await stewRoot()];
    const meals = () => aClient.from("recipe_plan_selections").select("id").eq("local_date", avoidDate);
    const preview = await previewRecipe(aClient, a.id, root.id, { date: avoidDate, slotId: "meal-1", servingFraction: 0.5 });
    const key = { user_id: a.id, name_norm: stewPilot().ingredients[0].name.toLowerCase() };
    await ok(admin.from("food_membership_revisions").insert({ ...key, status: "avoid", rev: 1 }));
    try {
      await expect(shopAccept(preview.previewId)).rejects.toMatchObject({ status: 409, code: "stale_preview" });
      expect((await meals()).data).toEqual([]);
    } finally { await admin.from("food_membership_revisions").delete().match(key); }
    await shopAccept(preview.previewId);
    expect((await meals()).data).toHaveLength(1);
    await insDay(avoidDate, { item_overrides: { "meal-1": oldClear } });
    const fresh = await previewRecipe(aClient, a.id, root.id, { date: avoidDate, slotId: "meal-1", servingFraction: 0.5 });
    await updDay(avoidDate, { item_overrides: { "meal-1": clear("new-meal") }, rev: 2 });
    await expectCode(acceptRpc(aClient, fresh.previewId), "40001");
    const mutClear = clear("old-meal", { mutationId: uuid() });
    await insDay("2099-04-05", { item_overrides: { "meal-1": mutClear } });
    const s2 = await acceptStew("2099-04-05", "meal-1", 0.5);
    expect(s2.baselineOverride).toEqual(mutClear);
    await updDay("2099-04-05", { item_overrides: { "meal-1": mutClear }, slot_notes: { "meal-2": "Later note" }, rev: 2 });
    expect(await supAt(s2.id)).toBeNull();
    await updDay("2099-04-05", { item_overrides: { "meal-1": { ...mutClear, time: "13:15" } }, rev: 3 });
    expect(await supAt(s2.id)).toBeNull();
    await updDay("2099-04-05", { item_overrides: { "meal-1": { ...mutClear, mutationId: uuid() } }, rev: 4 });
    expect(await supAt(s2.id)).not.toBeNull();
  });
  it("rejects stale consumed writes across tabs and never replays an undone request", async () => {
    const [date, secondTab] = ["2099-04-06", await userClient(a)];
    const opened = await acceptStew(date, "meal-3", 0.5, aClient);
    const current = await acceptStew(date, "meal-3", 1, secondTab);
    expect(current.planRevision).toBe(opened.planRevision + 1);
    const requestId = uuid();
    await expectCode(logRpc(aClient, requestId, date, opened), "40001");
    expect((await admin.from("plan_days").select("eaten_slots").eq("user_id", a.id).eq("local_date", date).maybeSingle())
      .data?.eaten_slots?.["meal-3"]).toBeUndefined();
    const cursor = Math.max(0, ...(await syncSince(secondTab, 0)).map((r) => r.seq));
    const saved = await must<{ row: { rev: number; item_overrides: unknown; eaten_slots: Record<string, {
      consumed: { components: { qty: number }[] }; history_epoch: string; changed_at: string }> } }>(
      logRpc(aClient, requestId, date, current));
    const mark = saved.row.eaten_slots["meal-3"];
    expect([mark.consumed.components[0].qty, saved.row.item_overrides]).toEqual([0.25, {}]);
    expect(mark.history_epoch).toMatch(/^[0-9a-f-]{36}$/);
    const pulled = await syncSince(secondTab, cursor);
    expect(pulled).toEqual(expect.arrayContaining([expect.objectContaining({ entity: "plan_days", entity_key: date,
      current: expect.objectContaining({ eaten_slots: expect.objectContaining({
        "meal-3": expect.objectContaining({ consumed: expect.any(Object) }) }) }) })]));
    expect(await must(logRpc(secondTab, requestId, date, current))).toMatchObject({ replayed: true, row: { rev: saved.row.rev } });
    await expectCode(logRpc(secondTab, uuid(), date, current), "40001");
    const staleMark = { eaten_at: null, changed_at: "2999-01-01T00:00:00Z" };
    await syncStatus(secondTab, date, saved.row.rev - 1, { eaten_slots: { "meal-3": staleMark } }, "conflict");
    await syncStatus(secondTab, date, saved.row.rev,
      { eaten_slots: { "meal-3": staleMark }, slot_notes: { "meal-1": "Later" } }, "applied");
    const protectedDay = await dayRow(secondTab, date);
    expect([protectedDay.eaten_slots["meal-3"], protectedDay.slot_notes["meal-1"]]).toEqual([mark, "Later"]);
    const undoId = uuid();
    const undone = await must<{ row: { rev: number; eaten_slots: Record<string, { eaten_at: unknown; history_epoch: string }> } }>(
      undoRpc(aClient, undoId, date, mark.changed_at));
    expect(undone.row.eaten_slots["meal-3"]).toMatchObject({ eaten_at: null, history_epoch: expect.any(String) });
    expect(await must(undoRpc(secondTab, undoId, date, mark.changed_at))).toMatchObject({ replayed: true, row: { rev: undone.row.rev } });
    expect((await syncSince(secondTab, Math.max(...pulled.map((r) => r.seq)))).at(-1)?.current?.eaten_slots?.["meal-3"]?.eaten_at)
      .toBeNull();
    await syncStatus(secondTab, date, undone.row.rev, { eaten_slots: { "meal-3": mark } }, "applied");
    const afterResurrect = await dayRow(secondTab, date);
    expect(afterResurrect.eaten_slots["meal-3"]).toEqual(undone.row.eaten_slots["meal-3"]);
    const ordinary = { eaten_at: new Date(Date.now() + 60_000).toISOString(),
      changed_at: new Date(Date.now() + 60_000).toISOString(), history_epoch: undone.row.eaten_slots["meal-3"].history_epoch };
    await syncStatus(secondTab, date, afterResurrect.rev, { eaten_slots: { "meal-3": ordinary } }, "applied");
    const afterOrdinary = await dayRow(secondTab, date);
    expect(afterOrdinary.eaten_slots["meal-3"]).toEqual(ordinary);
    await syncStatus(secondTab, date, afterOrdinary.rev, { eaten_slots: { "meal-3": mark } }, "applied");
    expect((await dayRow(secondTab, date)).eaten_slots["meal-3"]).toEqual(ordinary);
    await expectCode(logRpc(aClient, requestId, date, current), "40001");
    const [d2, firstId, secondId] = ["2099-04-07", uuid(), uuid()];
    const sel = await acceptStew(d2, "meal-3", 0.5);
    const first = await must<{ row: { eaten_slots: Record<string, { consumed: unknown; history_epoch: string;
      changed_at: string }> } }>(logRpc(aClient, firstId, d2, sel));
    await ok(undoRpc(aClient, uuid(), d2, first.row.eaten_slots["meal-3"].changed_at));
    const second = await must<{ row: { rev: number; eaten_slots: Record<string, { consumed: unknown; history_epoch: string }> } }>(
      logRpc(aClient, secondId, d2, sel));
    expect(second.row.eaten_slots["meal-3"].consumed).toEqual(first.row.eaten_slots["meal-3"].consumed);
    expect(second.row.eaten_slots["meal-3"].history_epoch).not.toBe(first.row.eaten_slots["meal-3"].history_epoch);
    await expectCode(logRpc(aClient, firstId, d2, sel), "40001");
    expect((await logRpc(aClient, secondId, d2, sel)).data).toMatchObject({ replayed: true, row: { rev: second.row.rev } });
  });
  it("accepts seven real pilot dinners with fractional servings and unknown cooked conversion", async () => {
    await seedPilotCatalog(admin);
    const preview = await shopPreview(makeDraft("2099-06-01", "2099-06-07", ["meal-3"]));
    expect([preview.blockingIssues, preview.choices.length]).toEqual([[], 7]);
    expect(preview.replenishment[0].lines.some((r) => r.needGrams === null && r.confirmedStockGrams === null
      && r.buyGrams === null)).toBe(true);
    const accepted = await shopAccept(preview.previewId);
    expect([accepted.selections.length, accepted.purchaseWindows.length > 0]).toEqual([7, true]);
  });
  it.skipIf(!LOCAL_DB)("avoids lock cycles with period, line, pantry, target and day writers", async () => {
    await seedPilotCatalog(admin);
    const draft = makeDraft("2099-08-01", "2099-08-07", ["meal-1"]);
    await insDay(draft.startDate);
    const accepted = await shopAccept((await shopPreview(draft)).previewId);
    const [periodId, lineId] = [accepted.period!.id, accepted.lines[0].id];
    const pantry = await ins("shopping_pantry", { user_id: a.id, name: "race stock",
      identity: { foodRefId: null, foodDbId: `race-${uuid()}`, catalogFoodRevisionId: null,
        purchaseState: "raw", variantKey: "raw" }, confirmed_grams: 1 });
    const blockers = [
      [`select id from public.shopping_periods where id='${periodId}' for update;`,
        `update public.shopping_periods set updated_at=clock_timestamp() where id='${periodId}';`],
      [`select id from public.shopping_lines where id='${lineId}' for update;`,
        `update public.shopping_lines set note='race writer' where id='${lineId}';`],
      [`select id from public.shopping_pantry where id='${pantry.id}' for update;`,
        `update public.shopping_pantry set name='race writer' where id='${pantry.id}';`],
      [`select id from public.target_profiles where id='${targetId}' for update;`,
        `update public.target_profiles set kcal_train=kcal_train where id='${targetId}';`],
      [`select local_date from public.plan_days where user_id='${a.id}' and local_date='${draft.startDate}' for update;`,
        `update public.plan_days set slot_notes='{"meal-2":"race writer"}'::jsonb`
          + ` where user_id='${a.id}' and local_date='${draft.startDate}';`],
    ];
    for (const [lockSql, writeSql] of blockers) {
      const cur = await getPeriod(aClient, a.id, periodId);
      const preview = await shopPreview(draft, { periodId, expectedRevision: cur.period.revision });
      const child = runPsql([], `begin; ${lockSql} select 'LOCKED'; select pg_sleep(0.5); ${writeSql} commit;\n`);
      let [output, errors] = ["", ""];
      child.stderr?.setEncoding("utf8").on("data", (c: string) => { errors += c; });
      const locked = new Promise<void>((resolve, reject) => {
        child.stdout?.setEncoding("utf8").on("data", (c: string) => { output += c; if (output.includes("LOCKED")) resolve(); });
        child.on("error", reject).on("exit", (c) => !output.includes("LOCKED") && reject(new Error(`exited ${c}: ${errors}`)));
      });
      const finished = new Promise<number | null>((resolve) => child.on("exit", resolve));
      await locked;
      const result = await acceptRpc(aClient, preview.previewId);
      expect(result.error?.code).not.toBe("40P01");
      expect([undefined, "40001", "55P03"]).toContain(result.error?.code);
      expect([await finished, errors]).toEqual([0, ""]);
    }
  }, 20_000);
  it("accepts dated purchases and preserves a checked first week on equal replan", async () => {
    await seedPilotCatalog(admin);
    const draft = makeDraft("2099-05-01", "2099-05-08", ["meal-1"], "repeat_friendly");
    const initial = await shopPreview(draft);
    expect([initial.blockingIssues, initial.replenishment.length]).toEqual([[], 2]);
    const common = initial.replenishment[0].lines.find((r) => (r.needGrams ?? 0) > 0
      && initial.replenishment[1].lines.some((n) => n.lineId === r.lineId && (n.needGrams ?? 0) > 0))!;
    const id = initial.lines.find((l) => l.id === common.lineId)!.identity!;
    await ins("shopping_pantry", { user_id: a.id, name: "dated stock", identity: id, confirmed_grams: common.needGrams });
    const first = await shopPreview(draft);
    const dates = first.replenishment.map((r) => r.lines.find((l) => l.lineId === byIdKey(first.lines, id).id)!);
    expect([dates[0].confirmedStockGrams, dates[0].buyGrams, dates[1].confirmedStockGrams, dates[1].buyGrams])
      .toEqual([dates[0].needGrams, 0, 0, null]);
    await expectCode(acceptRpc(aClient, initial.previewId), "40001");
    await expectCode(acceptForged(first.previewId, (p) => {
      (p.replenishment as { lines: { needGrams: number }[] }[]).find((r) => r.lines.length > 0)!.lines[0].needGrams += 1;
    }), "22023");
    await expectCode(acceptForged(first.previewId, (p) => {
      const rep = p.replenishment as { window: { startDate: string } }[];
      rep[1].window.startDate = rep[0].window.startDate;
    }), "22023");
    const accepted = await shopAccept(first.previewId);
    expect(accepted.purchaseWindows.length).toBeGreaterThan(0);
    const [root, ingredient] = [accepted.period!, byIdKey(accepted.lines, id)];
    expect((await patchLine(aClient, a.id, root.id, ingredient.id, ingredient.revision, uuid(), { pinned: true })).pinned).toBe(true);
    const manual = await createLine(aClient, a.id, root.id, { origin: "manual", name: "Dish soap", identity: null,
      category: "manual", needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
      purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: true, note: "Unscented" }, uuid());
    const week1 = accepted.purchaseWindows.find((r) => r.lineId === ingredient.id && r.windowStartDate === draft.startDate)!;
    const week2 = accepted.purchaseWindows.find((r) => r.lineId === week1.lineId && r.windowStartDate === "2099-05-08")!;
    expect(week2.buyGrams).toBeNull();
    const marked = await patchWin(root.id, week1.id, week1.revision, { checked: true, note: "already bought" });
    const markedUnknown = await patchWin(root.id, week2.id, week2.revision, { checked: true, note: "size at store" });
    expect([marked.data.status, markedUnknown.data.status]).toEqual(["ok", "ok"]);
    const editedRev = Number(marked.data.purchaseWindow.rev);
    const again = await shopPreview(draft, { periodId: root.id, expectedRevision: root.revision });
    expect(again.blockingIssues).toEqual([]);
    const second = await shopAccept(again.previewId);
    expect(second.lines.find((l) => l.id === ingredient.id)?.pinned).toBe(true);
    expect(second.lines.find((l) => l.id === manual.id)).toMatchObject({ origin: "manual", checked: true, note: "Unscented" });
    const kept = second.purchaseWindows.find((r) => r.id === week1.id)!;
    expect(kept).toMatchObject({ checked: true, note: "already bought", revision: editedRev });
    expect(second.purchaseWindows.find((r) => r.id === week2.id)).toMatchObject({
      checked: true, note: "size at store", buyGrams: null, revision: Number(markedUnknown.data.purchaseWindow.rev),
    });
    const racing = await shopPreview(draft, { periodId: root.id, expectedRevision: second.period!.revision });
    const [editRace, acceptRace] = await Promise.all([
      patchWin(root.id, week1.id, kept.revision, { note: "race edit" }), acceptRpc(aClient, racing.previewId),
    ]);
    expect([editRace.error?.code, acceptRace.error?.code]).not.toContain("40P01");
    expect(editRace.error).toBeNull();
    expect([undefined, "40001"]).toContain(acceptRace.error?.code);
    const afterRace = await getPeriod(aClient, a.id, root.id);
    const increased = await shopAccept((await shopPreview({ ...draft, people: 2 },
      { periodId: root.id, expectedRevision: afterRace.period.revision })).previewId);
    const reset = increased.purchaseWindows.find((r) => r.id === week1.id)!;
    expect([reset.needGrams! > kept.needGrams!, reset.checked, reset.note, reset.revision > kept.revision])
      .toEqual([true, false, null, true]);
    expect((await patchWin(root.id, week1.id, editedRev, { checked: true })).data.status).toBe("stale_revision");
    const oldLine = await ins("shopping_lines", { user_id: a.id, period_id: root.id, origin: "plan",
      name: "old checked plan item", identity: { foodRefId: null, foodDbId: `retired-${uuid()}`,
        catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "raw" }, category: "core", need_grams: 10,
      confirmed_stock_grams: 0, buy_grams: null, purchase_conversion_status: "known", checked: true,
      note: "keep this purchase", sources: [] });
    const oldWin = await ins("shopping_purchase_windows", { user_id: a.id, period_id: root.id,
      line_id: oldLine.id, window_start_date: draft.startDate, window_end_date: "2099-05-07",
      need_grams: 10, confirmed_stock_grams: 0, buy_grams: null, checked: true, note: "old dated note" });
    const shortened = await shopAccept((await shopPreview({ ...draft, people: 2, endDate: "2099-05-07" },
      { periodId: root.id, expectedRevision: increased.period!.revision })).previewId);
    expect(shortened.purchaseWindows.every((r) => r.windowStartDate === draft.startDate)).toBe(true);
    expect(shortened.lines.find((l) => l.id === oldLine.id))
      .toMatchObject({ origin: "manual", checked: true, note: "keep this purchase" });
    expect((await must<{ deleted_at: string | null }>(
      admin.from("shopping_purchase_windows").select("deleted_at").eq("id", oldWin.id).single())).deleted_at)
      .not.toBeNull();
    const stored = await getPeriod(aClient, a.id, root.id);
    expect([stored.purchaseWindows.length, stored.lines.find((l) => l.id === ingredient.id)?.pinned])
      .toEqual([shortened.purchaseWindows.length, true]);
    expect(stored.lines.find((l) => l.id === manual.id)).toMatchObject({ origin: "manual", checked: true, note: "Unscented" });
    expect((await bClient.from("shopping_purchase_windows").select("id").eq("period_id", root.id)).data).toEqual([]);
    expect((await bClient.from("shopping_lines").select("id").eq("period_id", root.id)).data).toEqual([]);
    await ok(admin.from("food_allergen_evidence").insert({ food_key: `user_food:${uuid()}:1`,
      allergen: "soy", level: "no_evidence", label_complete: false, source: "legacy", user_id: a.id }));
  });
  it("accepts a plan made in the second week of a list from today on and leaves the days already gone alone", async () => {
    await seedPilotCatalog(admin);
    const zone = "America/Denver", today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
    const at = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    await ins("target_profiles", targetRow(a.id, at(-8), targetRev + 1, 2000, 200));
    const gone = await acceptStew(at(-7), "meal-1", 0.5);
    const preview = await shopPreview(makeDraft(at(-8), at(5), ["meal-1"], "repeat_friendly"));
    const left = [0, 1, 2, 3, 4, 5].map(at);
    expect([preview.blockingIssues, preview.choices.map((r) => r.localDate)]).toEqual([[], left]);
    const accepted = await shopAccept(preview.previewId);
    expect([accepted.period!.startDate, accepted.selections.map((r) => r.localDate)]).toEqual([at(-8), left]);
    expect([...new Set(accepted.purchaseWindows.map((r) => r.windowStartDate))]).toEqual([at(-1)]);
    expect(await supAt(gone.id)).toBeNull();
  }, 20_000);
  it("JD-005, JD-006 agrees on 14/15-day-old stock and reopens a bought line", async () => {
    await seedPilotCatalog(admin);
    const draft = makeDraft("2099-07-01", "2099-07-03", ["meal-1"], "repeat_friendly");
    const bare = await shopPreview(draft);
    const used = new Set((await must(admin.from("shopping_pantry").select("identity").eq("user_id", a.id)
      .is("deleted_at", null))).map((r) => identityKey(r.identity)));
    const target = bare.lines.find((l) => l.identity && (l.needGrams ?? 0) > 1 && !used.has(identityKey(l.identity)))!;
    const stockGrams = Math.floor(target.needGrams! / 2) || 1;
    const stock = await ins("shopping_pantry", { user_id: a.id, name: "ageing stock",
      identity: target.identity, confirmed_grams: stockGrams });
    const age = (days: number) => ok(admin.from("shopping_pantry").update({
      confirmed_at: new Date(Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: draft.timezone })
        .format(new Date())}T19:00:00Z`) - days * 86_400_000).toISOString(),
    }).eq("id", stock.id));
    let period: { id: string; revision: number } | null = null;
    const replan = async () => {
      const preview = await shopPreview(draft, period ? { periodId: period.id, expectedRevision: period.revision } : {});
      const planned = byIdKey(preview.lines, target.identity!);
      const accepted = await shopAccept(preview.previewId);
      period = accepted.period!;
      const saved = byIdKey(accepted.lines, target.identity!);
      expect(saved).toMatchObject({ confirmedStockGrams: planned.confirmedStockGrams, checked: planned.checked });
      return saved;
    };
    const buy = async (row: { id: string; revision: number }) => {
      await patchLine(aClient, a.id, period!.id, row.id, row.revision, uuid(), { checked: true });
      period = (await getPeriod(aClient, a.id, period!.id)).period;
    };
    await age(14);
    const fresh = await replan();
    expect(fresh.confirmedStockGrams).toBe(stockGrams);
    await buy(fresh);
    expect(await replan()).toMatchObject({ confirmedStockGrams: stockGrams, checked: true });
    await age(15);
    expect(await replan()).toMatchObject({ confirmedStockGrams: 0, checked: false });
    await age(0);
    const again = await replan();
    expect(again.confirmedStockGrams).toBe(stockGrams);
    await buy(again);
    await ok(admin.from("shopping_pantry").update({ deleted_at: new Date().toISOString() }).eq("id", stock.id));
    expect(await replan()).toMatchObject({ confirmedStockGrams: 0, checked: false });
  }, 20_000);
  it.skipIf(!LOCAL_DB)("blocks a withdrawn recipe inside the accept transaction", async () => {
    const root = await stewRoot();
    const id = await issue([stewChoice(root, "meal-1", 1, 0)]);
    const output = runSql(`begin; create temporary table recipe_outcome(code text);
      grant insert, select on recipe_outcome to authenticated;
      update public.recipe_catalog set publication_state='withdrawn',
        withdrawal_reason='local transactional test' where id='${root.id}';
      set role authenticated; select set_config('request.jwt.claims', '{"sub":"${a.id}","role":"authenticated"}', true);
      do $test$ begin perform public.recipe_accept_preview('${id}'::uuid, '${uuid()}'::uuid, true);
        insert into recipe_outcome values ('accepted'); exception when others then insert into recipe_outcome values (sqlstate);
      end $test$; select code from recipe_outcome; reset role; rollback;`);
    expect(output.split("\n")).toContain("40001");
  });
  it("keeps an accepted recipe when a shopping period covers its slot (audit S1)", async () => {
    const [date, mine] = ["2099-09-02", await acceptStew("2099-09-02", "meal-3", 0.5)];
    const preview = await shopPreview(makeDraft("2099-09-01", "2099-09-03", ["meal-3"], "high"));
    expect(preview.blockingIssues).toEqual([]);
    expect(preview.informationalIssues).toContain(`Keeps your chosen ${mine.recipeName} on ${date} Meal 3.`);
    expect(preview.choices.find((r) => r.localDate === date)).toMatchObject({ id: mine.id, keptSelectionId: mine.id,
      recipeRevisionId: mine.recipeRevisionId, servingFraction: 0.5, planRevision: mine.planRevision });
    expect(preview.lines.some((l) => l.sources.some((s) => s.localDate === date))).toBe(true);
    const guarded = LOCAL_DB && runSql(`select position('kept selection changed' in
      pg_get_functiondef('public.recipe_accept_preview(uuid,uuid,boolean)'::regprocedure)) > 0;`).trim().split("\n").includes("t");
    if (guarded) await expectCode(acceptForged(preview.previewId, (p) => {
      for (const r of p.choices as Record<string, unknown>[]) if (r.localDate === date) {
        delete r.keptSelectionId; r.expectedSelectionId = null;
      }
    }), "40001");
    await shopAccept(preview.previewId);
    const after = await must<{ id: string; recipe_revision_id: string; serving_fraction: number;
      plan_revision: number; superseded_at: string | null }>(admin.from("recipe_plan_selections")
      .select("id,recipe_revision_id,serving_fraction,plan_revision,superseded_at")
      .eq("user_id", a.id).eq("local_date", date).eq("slot_id", "meal-3").single());
    expect([after.id, after.recipe_revision_id, after.superseded_at, Number(after.serving_fraction)])
      .toEqual([mine.id, mine.recipeRevisionId, null, 0.5]);
    if (guarded) expect(after.plan_revision).toBe(mine.planRevision);
  }, 20_000);
});
