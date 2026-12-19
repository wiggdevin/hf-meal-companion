import "fake-indexeddb/auto";
import { resolveTargets } from "@/lib/targets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastError, lastSyncAt, pullChanges, pushOutbox, SYNCED_EVENT, syncOnce } from "./client";
import { getCursor, getRow, setCursor } from "./idb";
import { enqueue } from "./outbox";
import { markDeleted, markInFlight } from "@/lib/log/pending";
import { defaultStore, loadStore, saveStore } from "../store";
import type { ChangeRow, ChangesResponse, SyncOp } from "./types";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { readFoodMembership } from "@/lib/foods/prefs-client";
import { appliedResults, changeRow as row, DAY, freshAccount, jsonResponse, opsResponse, pageFn, uid, WATER_OP as OP }
  from "@/tests/helpers/coloc-sync-harness";

let h: AccountHandle;
const idb = vi.hoisted(() => ({ putRow: vi.fn(), actual: null as null | ((...a: never[]) => Promise<void>) }));
const rq = vi.hoisted(() => ({ putPulledRow: vi.fn(), actual: null as null | ((...a: never[]) => Promise<unknown>) }));
const fd = vi.hoisted(() => ({ loadAccountFoodSnapshot: vi.fn() }));
const st = vi.hoisted(() => ({ selectAndFreezeSettings: vi.fn(), actual: null as null | ((...a: never[]) => Promise<unknown>) }));
vi.mock("./row-queue", async (o) => { const a = await o<typeof import("./row-queue")>(); rq.actual = a.putPulledRow as never;
  return { ...a, putPulledRow: (...x: unknown[]) => rq.putPulledRow(...x) }; });
vi.mock("./food-refs", () => ({ loadAccountFoodSnapshot: fd.loadAccountFoodSnapshot }));
vi.mock("./idb", async (o) => { const a = await o<typeof import("./idb")>(); idb.actual = a.putRow as never;
  return { ...a, putRow: (...x: unknown[]) => idb.putRow(...x) }; });
vi.mock("./settings", async (o) => { const a = await o<typeof import("./settings")>();
  st.actual = a.selectAndFreezeSettings as never;
  return { ...a, selectAndFreezeSettings: (...x: unknown[]) => st.selectAndFreezeSettings(...x) }; });
const pull = (since: number | undefined, changes: ChangeRow[], next = changes.at(-1)?.seq ?? since ?? 0) =>
  pullChanges(h, since, { fetchFn: pageFn({ changes, next_cursor: next, has_more: false }) });
const cfg = () => loadStore().settings;
const [FOOD_ID, REF_ID, TS20] = [uid(21), uid(22), "2026-09-20T12:00:00.000Z"];
const MEM_ID = "22222222-2222-4222-8222-222222222222";
const food = () => loadStore().foods[FOOD_ID];
const baseF = (name = "Brown rice") => ({ id: FOOD_ID, name, per_100g: {}, deleted_at: null });
const snap = (foods: unknown[], prefs: unknown[] = [], refs: unknown[] = [], extra = {}) =>
  fd.loadAccountFoodSnapshot.mockResolvedValue({ foods, prefs, refs, ...extra });
const fsnap = (status: string, name = "Brown rice", note?: string) =>
  snap([baseF(name)], [{ food_ref_id: REF_ID, status, ...(note ? { note } : {}) }], [{ id: REF_ID, user_food_id: FOOD_ID }]);
const patchFood = (over: Record<string, unknown>) =>
  saveStore({ ...loadStore(), foods: { ...loadStore().foods, [FOOD_ID]: { ...food(), ...over } } });
const logR = (seq: number, entity_key: string, op: ChangeRow["op"], current: ChangeRow["current"]) =>
  row(seq, { entity: "log_entries", entity_key, op, current });
const TB = { user_id: uid(10), mode: "grams", target_source: "derived", pin_training_kcal: null, pin_rest_kcal: null,
  pin_protein_g: null, input_weight_kg: 60, input_weight_source: "weigh-in", input_training_weekdays: [1],
  input_activity_level: "moderate", input_goal: "recomp", formula_name: "profile-energy-v1",
  rest_macros: { kcal: 1700, protein: 120, carbs: 160, fat: 66 },
  training_macros: { kcal: 1900, protein: 120, carbs: 200, fat: 70 } };
const tp = (seq: number, n: number, effective_from: string, rev: number, over: Record<string, unknown> = {}) =>
  row(seq, { entity: "target_profiles", entity_key: uid(n), rev, current: { ...TB, id: uid(n), effective_from, rev, ...over } });
const memOp = (name_norm: string, status: string, rev: number, note?: null): SyncOp => ({
  op_id: OP.op_id, entity: "food_membership", entity_id: MEM_ID, kind: "update", base_rev: null,
  payload: { id: MEM_ID, name_norm, status, ...(note === null ? { note } : {}), rev }, client_ts: TS20 });
const opsFetch = (onOps?: (ops: SyncOp[]) => Promise<void> | void) => vi.fn(async (url: string, init?: RequestInit) => {
  if (url.startsWith("/api/sync/changes")) return jsonResponse({ changes: [], next_cursor: 0, has_more: false });
  const { ops } = JSON.parse(String(init?.body)) as { ops: SyncOp[] };
  await onOps?.(ops); return jsonResponse(opsResponse(appliedResults(ops, 2, 9)));
});
const pinToday = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(y, m - 1, d, 12));
};
const stFetch = (status: number) => (async () => new Response("{}", { status })) as unknown as typeof fetch;
const setDays = (days: Record<string, unknown>) => saveStore({ ...loadStore(), days: { ...loadStore().days, ...days } } as never);
const extra = (id: string, at = "2026-10-05T08:00:00.000Z") => ({ id, foodId: "meal", name: "Eggs", slot: "snack", qty: 1,
  grams: 100, macros: { kcal: 150, protein: 12, carbs: 1, fat: 10 }, at });
const eId = (s: string) => `3f1b1a2c-0000-4000-8000-0000000000${s}`;
beforeEach(async () => {
  h = await freshAccount();
  idb.putRow.mockReset().mockImplementation(idb.actual!);
  rq.putPulledRow.mockReset().mockImplementation(rq.actual!);
  st.selectAndFreezeSettings.mockReset().mockImplementation(st.actual!);
  snap([]); saveStore(defaultStore());
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it("exports the neutral v2 sync event", () => { expect(SYNCED_EVENT).toBe("meal-companion:synced"); });
describe("pullChanges", () => {
  it("takes a log entry deleted elsewhere off Today by row date or search", async () => {
    const [E1, E2] = [eId("e1"), eId("e2")];
    setDays({ "2026-10-05": { date: "2026-10-05", extras: [extra(E1), extra("keep")] },
      "2026-10-04": { date: "2026-10-04", extras: [extra(E2)] } });
    await idb.actual!(h as never, "log_entries" as never, E1 as never, { id: E1, local_date: "2026-10-05", rev: 1 } as never);
    await pull(0, [logR(1, E1, "delete", null), logR(2, E2, "delete", { id: E2, rev: 2, deleted_at: "2026-10-05T09:00:00.000Z" })]);
    expect([loadStore().days["2026-10-05"].extras?.map((e) => e.id), loadStore().days["2026-10-04"].extras]).toEqual([["keep"], []]);
    expect(await getRow(h, "log_entries", E1)).toBeUndefined();
  });
  it("searches every day when the hinted day no longer holds the deleted entry", async () => {
    const E3 = eId("e3");
    setDays({ "2026-10-05": { date: "2026-10-05", extras: [] },
      "2026-10-06": { date: "2026-10-06", extras: [extra(E3, "2026-10-06T08:00:00.000Z")] } });
    await pull(0, [logR(1, E3, "delete", { id: E3, rev: 2, local_date: "2026-10-05", deleted_at: "2026-10-06T09:00:00.000Z" })]);
    expect(loadStore().days["2026-10-06"].extras).toEqual([]);
  });
  it("puts another device's new log entry on Today unless its own write is queued", async () => {
    const [E4, E5, E6, E7] = ["e4", "e5", "e6", "e7"].map(eId);
    const entry = (id: string) => ({ id, local_date: "2026-10-07", eaten_at: "2026-10-07T12:00:00.000Z", slot: "meal-2",
      title: "Tuna bowl", note: null, rev: 1, deleted_at: null,
      items: [{ id: `${id}-i`, seq: 1, food_ref_id: "ref-1", grams: 150, qty: 150, unit: "g",
        snapshot: { energy_kcal: { amount: 200, unit: "kcal", basis: "per_100g" } } }] });
    await enqueue(h, { op_id: "op-e5", entity: "log_entries", entity_id: E5, kind: "update", base_rev: 1,
      payload: { id: E5, note: "mine" }, client_ts: "2026-10-07T12:00:00.000Z" } as never);
    await pull(0, [logR(1, E4, "create", entry(E4)), logR(2, E5, "create", entry(E5))]);
    const extras = loadStore().days["2026-10-07"]?.extras ?? [];
    expect(extras.map((e) => e.id)).toEqual([E4]);
    await markDeleted(h, E6); await markInFlight(h, E7, null);
    await pull(2, [logR(3, E6, "update", entry(E6)), logR(4, E7, "update", entry(E7))]);
    expect((loadStore().days["2026-10-07"]?.extras ?? []).map((e) => e.id)).toEqual([E4]);
    await pull(4, [logR(5, E4, "update", { ...entry(E4), rev: 0, title: "Old" })]);
    expect([await getRow(h, "log_entries", E4), loadStore().days["2026-10-07"]?.extras?.[0]?.name, extras[0]?.name])
      .toEqual([expect.objectContaining({ rev: 1 }), "Tuna bowl", "Tuna bowl"]);
    await expect(getRow(h, "log_entries", E5)).resolves.toMatchObject({ id: E5 });
  });
  it("writes each ChangeRow.current into its entity store", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({ changes: [row(1), row(2)], next_cursor: 2, has_more: false }));
    expect(await pullChanges(h, 0, { fetchFn })).toMatchObject({ applied: 2, cursor: 2, hasMore: false, pages: 1 });
    expect([await getRow(h, "water_log", DAY), fetchFn.mock.calls[0][0]])
      .toEqual([{ local_date: DAY, cups: 2, rev: 2 }, "/api/sync/changes?since=0&limit=500"]);
  });
  it("maps a pulled user_settings profile into Settings", async () => {
    await pull(0, [row(1, { entity: "user_settings", entity_key: "settings", current: { height_cm: 165, birth_year: 1996,
      sex: "female", body_fat_pct: 19.5, weight_kg: 57.6, activity_level: "moderate", goal: "recomp",
      training_weekdays: [1, 3, 4, 5], diet_prefs: { flags: ["no_dairy"], text: "Keep fibre gentle" },
      onboarded_at: "2026-09-19T18:00:00.000Z", rev: 1 } })]);
    expect(cfg()).toMatchObject({ heightCm: 165, birthYear: 1996, sex: "female", bodyFatPct: 19.5, weightKg: 57.6,
      activityLevel: "moderate", goal: "recomp", trainingWeekdays: [1, 3, 4, 5],
      dietPrefs: { flags: ["no_dairy"], text: "Keep fibre gentle" }, onboardedAt: "2026-09-19T18:00:00.000Z" });
  });
  it("mirrors the latest target profile into the cache and its pins", async () => {
    const [tm, rm] = [{ kcal: 2200, protein: 130, carbs: 250, fat: 76 }, { kcal: 1800, protein: 130, carbs: 150, fat: 76 }];
    await pull(0, [tp(1, 1, "2026-09-19", 4, { target_source: "manual", training_macros: tm, rest_macros: rm,
      pin_training_kcal: 2200, pin_protein_g: 130, input_weight_kg: 59.25, input_training_weekdays: [1, 3, 4, 5] })]);
    expect(cfg()).toMatchObject({ trainingKcal: 2200, restKcal: null, proteinG: 130,
      activeTargetProfile: { id: uid(1), revision: 4, source: "manual", training: tm, rest: rm } });
  });
  it.each<[string, ChangeRow[], () => void]>([
    ["keeps an older pulled revision in dated history",
      [tp(1, 2, "2026-10-05", 5, { training_macros: { kcal: 2200, protein: 130, carbs: 250, fat: 76 } }),
        tp(2, 1, "2026-10-01", 4)],
      () => expect([cfg().activeTargetProfile?.revision, cfg().targetHistory?.map((r) => [r.effectiveFrom, r.revision])])
        .toEqual([5, [["2026-10-01", 4], ["2026-10-05", 5]]])],
    ["makes a lower rev with later effective date current",
      [tp(1, 4, "2026-09-25", 8, { pin_training_kcal: 1900 }), tp(2, 3, "2026-09-20", 9)],
      () => expect([cfg().activeTargetProfile?.id, cfg().trainingKcal]).toEqual([uid(4), 1900])],
    ["leaves a malformed-only account at needs_profile",
      [tp(1, 5, "2026-09-20", 1, { training_macros: { kcal: null, protein: 120, carbs: 200, fat: 70 } })],
      () => expect([cfg().activeTargetProfile ?? null, resolveTargets("training-10", cfg(), "2026-09-21")]).toEqual([null, null])],
  ])("%s", async (_n, rows, check) => { pinToday("2026-10-06"); await pull(0, rows); check(); });
  describe("a cached target the mirror no longer backs (#23)", () => {
    const id = uid(6);
    const rev1 = { id, revision: 1, source: "derived", effectiveFrom: "2026-09-20",
      training: TB.training_macros, rest: TB.rest_macros, pins: { trainingKcal: 1900, restKcal: null, proteinG: null },
      inputs: { effectiveDate: "2026-09-20", weightKg: 60, weightSource: "weigh-in", trainingWeekdays: [1],
        activity: "moderate", goal: "recomp", goalRateBpWeek: 0, formulaName: "profile-energy-v1" }, seed: null } as const;
    const cache = (active: unknown) => saveStore({ ...defaultStore(), settings: { ...defaultStore().settings, trainingKcal: 1900,
      activeTargetProfile: active as never, targetHistory: active ? [active as never] : [] } });
    beforeEach(() => pinToday("2026-10-06"));
    it("returns a coerced cache to needs_profile when the only row is malformed", async () => {
      cache({ ...rev1, training: { kcal: 0, protein: 120, carbs: 200, fat: 70 } });
      await pull(0, [tp(1, 6, "2026-09-20", 1, { pin_training_kcal: 1900,
        training_macros: { kcal: null, protein: 120, carbs: 200, fat: 70 } })]);
      expect([cfg().activeTargetProfile ?? null, cfg().trainingKcal, resolveTargets("training-10", cfg(), "2026-09-21")])
        .toEqual([null, null, null]);
      await pull(1, []); expect(cfg().activeTargetProfile ?? null).toBeNull();
    });
    it("does not resurrect a deleted current row", async () => {
      cache(rev1);
      await pull(0, [tp(1, 6, "2026-09-20", 1, { pin_training_kcal: 1900 }),
        row(2, { entity: "target_profiles", entity_key: id, rev: 1, op: "delete", current: null })]);
      expect(cfg().activeTargetProfile ?? null).toBeNull(); await pull(2, []); expect(cfg().activeTargetProfile ?? null).toBeNull();
    });
    it("keeps a saved revision whose row has not been pulled yet", async () => {
      cache(rev1); await pull(0, []);
      expect([cfg().activeTargetProfile?.id, resolveTargets("training-10", cfg(), "2026-09-21")?.macros.kcal]).toEqual([id, 1900]);
    });
    it("keeps a future-dated first revision out of current until its date", async () => {
      pinToday("2026-09-19"); await pull(0, [tp(1, 6, "2026-09-20", 1, { pin_training_kcal: 1900 })]);
      expect([cfg().activeTargetProfile ?? null, cfg().targetHistory?.map((r) => r.id)]).toEqual([null, [id]]);
      pinToday("2026-09-20"); await pull(1, []); expect([cfg().activeTargetProfile?.id, cfg().trainingKcal]).toEqual([id, 1900]);
    });
    it("leaves an unsaved onboarding preview alone", async () => {
      const preview = { training: rev1.training, rest: rev1.rest };
      cache(null); saveStore({ ...loadStore(), settings: { ...cfg(), activeTargetProfile: preview } });
      await pull(0, []); expect([cfg().activeTargetProfile, cfg().trainingKcal]).toEqual([preview, 1900]);
    });
  });
  it("refreshes the food projection after pulled foods and preferences", async () => {
    const f = { id: FOOD_ID, name: "Brown rice", per_100g: { protein: 2.6, carbohydrate: 23, fat_total: 0.9 }, updated_at: TS20 };
    const p = { food_ref_id: REF_ID, status: "eats", role: "carb", updated_at: "2026-09-20T12:01:00.000Z" };
    snap([{ ...f, catalog_food_id: null, deleted_at: null }], [p], [{ id: REF_ID, user_food_id: FOOD_ID }]);
    await pull(0, [row(1, { entity: "user_foods", entity_key: FOOD_ID, current: f }),
      row(2, { entity: "user_food_prefs", entity_key: REF_ID, current: p })]);
    expect(food()).toMatchObject({ name: "Brown rice", status: "eats", role: "carb" });
    expect([food().perUnit.protein, food().perUnit.carbs, food().perUnit.fat])
      .toEqual([expect.closeTo(0.026), expect.closeTo(0.23), expect.closeTo(0.009)]);
  });
  it("hydrates direct server food writes despite an empty feed and consumed cursor", async () => {
    await setCursor(h, 7); fsnap("avoid"); await pull(undefined, [], 7); expect(food().status).toBe("avoid");
    unbindAccount(); h = bindAccount(h.userId); await pull(undefined, [], 7);
    expect([food().status, fd.loadAccountFoodSnapshot.mock.calls.length]).toEqual(["avoid", 2]);
  });
  it("repairs the same mounted account after an empty snapshot", async () => {
    await pull(0, []); expect(loadStore().foods).toEqual({}); fsnap("eats", "Tofu"); await pull(undefined, [], 0);
    expect([food().status, fd.loadAccountFoodSnapshot.mock.calls.length]).toEqual(["eats", 2]);
  });
  it("does not replace an optimistic local food edit on a later no-change pull", async () => {
    snap([baseF()]);
    await pull(0, [row(1, { entity: "user_foods", entity_key: FOOD_ID, current: { id: FOOD_ID, name: "Brown rice", per_100g: {} } })]);
    patchFood({ status: "eats" }); await enqueue(h, memOp("brown rice", "eats", 1)); await pull(undefined, [], 1);
    expect(food().status).toBe("eats");
  });
  it("refreshes mark cache from server marks except a name with a queued op", async () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } });
    snap([], [], [], { memberships: [{ name_norm: "kiwi", status: "eats", note: null, rev: 7 },
      { name_norm: "tofu", status: "avoid", note: null, rev: 9 }] });
    await enqueue(h, memOp("tofu", "eats", 10, null)); await pull(0, []);
    expect([readFoodMembership(h.userId, "kiwi"), readFoodMembership(h.userId, "tofu")])
      .toEqual([{ status: "eats", note: null, rev: 7 }, { status: "eats", note: null, rev: 10 }]);
  });
  it("preserves the server note when a queued membership change has no note edit", async () => {
    fsnap("avoid", "Tofu", "Old note"); await enqueue(h, memOp("tofu", "eats", 1, null)); await pull(0, []);
    expect([food().status, food().note]).toEqual(["eats", "Old note"]);
  });
  it("keeps an unsent food-row edit while the canonical snapshot has the old row", async () => {
    snap([baseF()]); await pull(0, []); patchFood({ name: "My brown rice" });
    await enqueue(h, { op_id: "33333333-3333-4333-8333-333333333333", entity: "user_foods", entity_id: FOOD_ID,
      kind: "update", base_rev: 1, payload: { id: FOOD_ID, name: "My brown rice" }, client_ts: TS20 });
    await pull(undefined, [], 0); expect(food().name).toBe("My brown rice");
  });
  it("deletes row when current is null", async () => {
    await pull(0, [row(1)]); await pull(1, [row(2, { op: "delete", current: null })]);
    expect(await getRow(h, "water_log", DAY)).toBeUndefined();
  });
  it("starts from stored cursor and saves next after page", async () => {
    await setCursor(h, 41);
    const fn = vi.fn<typeof fetch>(async () => jsonResponse({ changes: [row(42)], next_cursor: 42, has_more: false }));
    await pullChanges(h, undefined, { fetchFn: fn });
    expect([fn.mock.calls[0][0], await getCursor(h)]).toEqual(["/api/sync/changes?since=41&limit=500", 42]);
  });
  it("quarantines an unaddressable row and advances cursor", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {}); await setCursor(h, 41);
    const good = row(42, { entity_key: "2026-09-12", current: { local_date: "2026-09-12", cups: 9, rev: 42 } });
    expect(await pull(undefined, [row(42, { entity_key: "not-a-date" }), good], 42))
      .toMatchObject({ applied: 1, skipped: 1, cursor: 42 });
    expect([await getCursor(h), await getRow(h, "water_log", "2026-09-12")]).toEqual([42, expect.objectContaining({ cups: 9 })]);
    expect(warn).toHaveBeenCalled(); warn.mockRestore();
  });
  it("keeps cursor when writing a row fails", async () => {
    await setCursor(h, 41); rq.putPulledRow.mockRejectedValue(new Error("disk is full"));
    await expect(pull(undefined, [row(42)], 42)).rejects.toThrow(/disk is full/); expect(await getCursor(h)).toBe(41);
  });
  it("follows has_more across pages", async () => {
    const p: ChangesResponse[] = [
      { changes: [row(1)], next_cursor: 1, has_more: true }, { changes: [row(2)], next_cursor: 2, has_more: false },
    ];
    const fetchFn = vi.fn(async () => jsonResponse(p.shift()!)) as unknown as typeof fetch;
    expect(await pullChanges(h, 0, { fetchFn })).toMatchObject({ applied: 2, cursor: 2, pages: 2, hasMore: false });
  });
  it("throws on non-2xx response", async () => { await expect(pullChanges(h, 0, { fetchFn: stFetch(429) })).rejects.toThrow(/429/); });
  it("POSTs due ops to /api/sync/ops and applies results", async () => {
    await enqueue(h, OP, 1_000); const fn = opsFetch();
    expect([await pushOutbox(h, { fetchFn: fn as unknown as typeof fetch }), fn.mock.calls[0][0], fn.mock.calls[0][1]?.method])
      .toEqual([expect.objectContaining({ pushed: 1, applied: 1, failed: false }), "/api/sync/ops", "POST"]);
  });
  it("reports failure when push route is down", async () => {
    await enqueue(h, OP, 1_000); expect((await pushOutbox(h, { fetchFn: stFetch(503) })).failed).toBe(true);
  });
  it("pulls, pushes, then stamps last sync", async () => {
    const order: string[] = [];
    const fn = vi.fn(async (url: string, init?: RequestInit) => { order.push(url); return opsFetch()(url, init); });
    await enqueue(h, OP, 1_000); await syncOnce(h, { fetchFn: fn as unknown as typeof fetch });
    expect([order[0].includes("/api/sync/changes"), order[1], await lastError(h)]).toEqual([true, "/api/sync/ops", null]);
    await expect(lastSyncAt(h)).resolves.toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
  it("runs once more for a write queued mid-push", async () => {
    const pushes: SyncOp[][] = []; let release!: () => void;
    const fetchFn = opsFetch(async (ops) => {
      pushes.push(ops); if (pushes.length === 1) await new Promise<void>((r) => { release = r; });
    }) as unknown as typeof fetch;
    await enqueue(h, OP, 1_000); const first = syncOnce(h, { fetchFn });
    await vi.waitFor(() => { expect(release).toBeDefined(); });
    await enqueue(h, { ...OP, op_id: MEM_ID, entity_id: "2026-09-12", payload: { local_date: "2026-09-12", cups: 2 } }, 1_000);
    const [second, third] = [syncOnce(h, { fetchFn }), syncOnce(h, { fetchFn })];
    expect(pushes).toHaveLength(1); release(); await Promise.all([first, second, third]);
    await vi.waitFor(() => { expect(pushes).toHaveLength(2); }); await new Promise((r) => setTimeout(r, 10));
    expect([pushes.length, pushes[1].map((o) => o.entity_id)]).toEqual([2, ["2026-09-12"]]);
  });
  it("does not stamp a failed sync and records error", async () => {
    await enqueue(h, OP, 1_000); const fetchFn = (async (url: string) => url.startsWith("/api/sync/changes")
      ? jsonResponse({ changes: [], next_cursor: 0, has_more: false }) : new Response("{}", { status: 503 })) as typeof fetch;
    expect([(await syncOnce(h, { fetchFn })).push.failed, await lastSyncAt(h), await lastError(h)])
      .toEqual([true, null, expect.any(String)]);
  });
  it.each<[string, () => Promise<void>, RegExp]>([
    ["records error and rethrows on pull failure",
      async () => { await expect(syncOnce(h, { fetchFn: stFetch(500) })).rejects.toThrow(/500/); }, /500/],
    ["records error and rethrows on pre-network push throw", async () => {
      st.selectAndFreezeSettings.mockRejectedValueOnce(new Error("quota exceeded"));
      await expect(syncOnce(h, { fetchFn: opsFetch() as unknown as typeof fetch })).rejects.toThrow(/quota exceeded/);
    }, /quota exceeded/],
  ])("%s", async (_n, act, re) => {
    await act(); expect([await lastError(h), await lastSyncAt(h)]).toEqual([expect.stringMatching(re), null]);
  });
});
