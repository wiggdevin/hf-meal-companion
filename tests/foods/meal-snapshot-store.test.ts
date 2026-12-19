import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount } from "@/lib/device/account";
import { loadEligibleLocalFoodIds, StampedEligibleSet } from "@/lib/foods/eligible-client";
import {
  invalidateMealSnapshot, MEAL_SNAPSHOT_KEY, readMealSnapshot, saveMealSnapshot, snapshotEpoch,
} from "@/lib/foods/meal-snapshot-store";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { mealEvidenceOf } from "@/lib/foods/rule-marks";
import { planDay } from "@/lib/meals/day";
import { RANKING_VERSION, SNAPSHOT_SCHEMA_VERSION, SUGGESTIONS_NEED_CONNECTION, type MealSnapshotV2 } from "@/lib/meals/snapshot";
import type { EligibleFoods } from "@/lib/server/eligible-foods";
import { deleteRow, getMeta, mutateRowWithOp, putMeta, putRow, receiveSnapshotInputWriteForTests } from "@/lib/sync/idb";
import { enqueue } from "@/lib/sync/outbox";
import { swapAlternatives } from "@/lib/today/swap-alternatives";
import { resetTestAccount } from "@/tests/helpers/account";
import { BREAKFAST, eats, F } from "@/tests/helpers/meal-foods";
import { failingFetch } from "./_client_helpers";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LOG = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"; const OP = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const DAY = 86_400_000; const FOODS = eats(F.eggs, F.toast, F.tuna, F.banana); const COUNT = Object.keys(FOODS).length;
const TARGET = { kcal: 500, protein: 35, carbs: 55, fat: 14 };
const ELIGIBLE: EligibleFoods = { eligibleRefIds: [], eligibleFoodIds: Object.keys(FOODS),
  eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1, preferenceFlags: [] };
const logRow = (id = LOG, rev = 1) => ({ id, user_id: A, slot: "meal-1", local_date: "2026-10-04", rev, items: [] });
const snapshot = (accountId: string, computedAt = new Date().toISOString()): MealSnapshotV2 => {
  const n = { score: 0.5, source: "neutral" as const };
  return { schemaVersion: SNAPSHOT_SCHEMA_VERSION, rankingVersion: RANKING_VERSION, accountId, computedAt,
    inputsHash: "h", foods: { tuna: { userRefId: null, catalogRefId: null, parts: ["anchor"], family: "tuna",
      occasion: { breakfast: { score: 0.93, source: "history" }, lunch: n, dinner: n, snack: n, other: n } } } };
};
const online = (body: unknown = { ...snapshot(A), eligible: ELIGIBLE }) =>
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
const loadOnline = async (body?: unknown) => {
  const account = bindAccount(A); online(body); return { account, set: await loadEligibleLocalFoodIds(account, FOODS) };
};
const saveSnap = async (a: ReturnType<typeof bindAccount>, snap = snapshot(A)) =>
  saveMealSnapshot(a, snap, ELIGIBLE, await snapshotEpoch(a));

const freshIdb = async () => { await resetTestAccount(A); globalThis.indexedDB = new IDBFactory(); };
beforeEach(freshIdb);
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("meal-snapshot-store", () => {
  it("loads v3/v1 online, refuses foreign v2, and enforces offline freshness and isolation", async () => {
    const { account, set } = await loadOnline();
    expect(vi.mocked(fetch).mock.calls.map(([u]) => u)).toEqual(["/api/foods/rules-version", "/api/foods/eligible?v=3"]);
    expect([[...set].sort(), mealEvidenceOf(set)?.history, (await readMealSnapshot(account))?.snapshot.accountId])
      .toEqual([Object.keys(FOODS).sort(), { "tuna, canned in water": { breakfast: 0.93 } }, A]);
    await freshIdb(); const v1 = await loadOnline(ELIGIBLE); const acc = v1.account;
    expect([v1.set.size, mealEvidenceOf(v1.set), await readMealSnapshot(acc)]).toEqual([COUNT, undefined, null]);
    online({ ...snapshot(B), eligible: ELIGIBLE });
    await expect(loadEligibleLocalFoodIds(acc, FOODS)).rejects.toThrow("Couldn’t check your food rules");

    await saveSnap(acc); vi.stubGlobal("fetch", failingFetch(new TypeError("Failed to fetch")));
    const off = await loadEligibleLocalFoodIds(acc, FOODS);
    expect([off.size, Boolean(mealEvidenceOf(off)?.history["tuna, canned in water"])]).toEqual([COUNT, true]);
    await saveSnap(acc, snapshot(A, new Date(Date.now() - 7 * DAY - 60_000).toISOString()));
    expect(await readMealSnapshot(acc)).toBeNull();
    await expect(loadEligibleLocalFoodIds(acc, FOODS)).rejects.toThrow(SUGGESTIONS_NEED_CONNECTION);
    await putMeta(acc, MEAL_SNAPSHOT_KEY, { snapshot: snapshot(B), eligible: ELIGIBLE, epoch: 0 });
    await expect(loadEligibleLocalFoodIds(acc, FOODS)).rejects.toThrow(SUGGESTIONS_NEED_CONNECTION);
    await vi.waitFor(async () => expect(await getMeta(acc, MEAL_SNAPSHOT_KEY)).toBeUndefined());
    const plan = planDay("2026-10-04", [{ id: "meal-1", target: BREAKFAST, clock: "07:30" }], FOODS, undefined, null);
    expect([plan.plates, plan.shortages])
      .toEqual([[], [{ slot: "meal-1", shortage: { missing: [], reason: SUGGESTIONS_NEED_CONNECTION } }]]);

    await saveSnap(acc); const b = await resetTestAccount(B);
    expect(await readMealSnapshot(b)).toBeNull();
    await expect(loadEligibleLocalFoodIds(b, FOODS)).rejects.toThrow(SUGGESTIONS_NEED_CONNECTION);
    const a2 = await resetTestAccount(A); await saveSnap(a2); noteFoodRulesChanged(undefined, A);
    await vi.waitFor(async () => expect(await readMealSnapshot(a2)).toBeNull());
  });

  it.each<[string, (a: ReturnType<typeof bindAccount>) => Promise<unknown>]>([
    ["putRow", (a) => putRow(a, "log_entries", LOG, logRow())],
    ["deleteRow", (a) => deleteRow(a, "log_entries", LOG)],
    ["mutateRowWithOp", (a) => mutateRowWithOp(a, "log_entries", LOG, () => ({ row: { ...logRow(), slot: "meal-2" },
      result: null, op: { op_id: OP, entity: "log_entries", entity_id: LOG, kind: "update", base_rev: 1,
        client_ts: new Date().toISOString(), payload: { slot: "meal-2" } } }))],
    ["enqueue user_food_prefs", (a) => enqueue(a, { op_id: OP, entity: "user_food_prefs",
      entity_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", kind: "create", base_rev: null,
      client_ts: new Date().toISOString(), payload: { food_ref_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", status: "eats" } })],
  ])("forgets snapshot on %s", async (_l, change) => {
    const a = bindAccount(A); await saveSnap(a); expect(await readMealSnapshot(a)).not.toBeNull();
    await change(a); expect(await readMealSnapshot(a)).toBeNull();
  });

  it("ignores non-input writes, rejects stale saves, retries once, and revokes held sets", async () => {
    const a = bindAccount(A); await saveSnap(a);
    await putRow(a, "water_log", "2026-10-04", { local_date: "2026-10-04", cups: 2 });
    expect(await readMealSnapshot(a)).not.toBeNull();
    const started = await snapshotEpoch(a); await putRow(a, "log_entries", LOG, logRow());
    expect([await saveMealSnapshot(a, snapshot(A), ELIGIBLE, started), await readMealSnapshot(a)]).toEqual(["stale", null]);
    await invalidateMealSnapshot(a);
    expect(await saveMealSnapshot(a, snapshot(A), ELIGIBLE, started)).toBe("stale");

    const race = (times: number) => {
      let calls = 0;
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        if (url === "/api/foods/rules-version") return new Response("not found", { status: 404 });
        if (++calls <= times) await putRow(a, "log_entries", `${LOG.slice(0, -1)}2`, logRow(`${LOG.slice(0, -1)}2`, calls));
        return Response.json({ ...snapshot(A), eligible: ELIGIBLE });
      }));
    };
    race(1); const first = await loadEligibleLocalFoodIds(a, FOODS);
    expect([vi.mocked(fetch).mock.calls.filter(([u]) => u !== "/api/foods/rules-version").length,
      Boolean(mealEvidenceOf(first)), Boolean(await readMealSnapshot(a))]).toEqual([2, true, true]);
    race(2); const second = await loadEligibleLocalFoodIds(a, FOODS);
    expect([second.size, second.meals, mealEvidenceOf(second), await readMealSnapshot(a)]).toEqual([COUNT, null, null, null]);

    const { account, set } = await loadOnline(); expect(set.has("tuna")).toBe(true);
    vi.useFakeTimers({ now: Date.now() + 7 * DAY + 60_000, toFake: ["Date"] });
    expect([set.revoked, set.has("tuna"), mealEvidenceOf(set)]).toEqual([true, false, null]);
    vi.useRealTimers();

    const { set: r } = await loadOnline(); noteFoodRulesChanged(undefined, A);
    expect([r.revoked, mealEvidenceOf(r),
      swapAlternatives({ slot: "meal-1", target: TARGET, foods: FOODS, clock: "07:30", eligible: r })])
      .toEqual([true, null, []]);
    const { set: lw } = await loadOnline();
    await putRow(account, "log_entries", `${LOG.slice(0, -1)}2`, logRow(`${LOG.slice(0, -1)}2`, 9));
    expect([lw.meals, mealEvidenceOf(lw), lw.has("tuna")]).toEqual([undefined, undefined, true]);
    const { set: tab } = await loadOnline();
    receiveSnapshotInputWriteForTests(B); expect(mealEvidenceOf(tab)).toBeDefined();
    receiveSnapshotInputWriteForTests(A); expect(mealEvidenceOf(tab)).toBeUndefined();
    for (const bad of [{ ...snapshot(A), rankingVersion: "o1" }, snapshot(A, new Date(Date.now() + DAY).toISOString())]) {
      await freshIdb(); const { account: ba, set: s } = await loadOnline({ ...bad, eligible: ELIGIBLE });
      expect([s.size, mealEvidenceOf(s), await readMealSnapshot(ba)]).toEqual([COUNT, undefined, null]);
    }
    const { set: sw } = await loadOnline();
    const base = { slot: "meal-1" as const, target: TARGET, foods: FOODS, clock: "07:30", date: "2026-10-04" };
    expect(swapAlternatives({ ...base, eligible: sw })).toEqual(swapAlternatives({ ...base, evidence: sw.meals }));
    const off = new StampedEligibleSet(sw, sw.marks, sw.rulesKey, sw.epoch, null, sw.verifiedAt);
    expect(swapAlternatives({ ...base, eligible: off })).toEqual([]);
  });
});
