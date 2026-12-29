/** A saved plan copy is judged by the food rules of the build that saved it, so another build never reuses it. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { MEAL_SNAPSHOT_KEY, readMealSnapshot, saveMealSnapshot, snapshotEpoch } from "@/lib/foods/meal-snapshot-store";
import { RANKING_VERSION, SNAPSHOT_SCHEMA_VERSION, SUGGESTIONS_NEED_CONNECTION, type MealSnapshotV2 } from "@/lib/meals/snapshot";
import type { EligibleFoods } from "@/lib/server/eligible-foods";
import { getMeta, putMeta } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { eats, F } from "@/tests/helpers/meal-foods";
import { failingFetch } from "./_client_helpers";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FOODS = eats(F.eggs, F.toast);
const ELIGIBLE: EligibleFoods = { eligibleRefIds: [], eligibleFoodIds: Object.keys(FOODS),
  eligibleCatalogFoodIds: [], excluded: [], rulesRevision: 1, preferenceFlags: [] };
const snapshot = (accountId: string): MealSnapshotV2 => ({ schemaVersion: SNAPSHOT_SCHEMA_VERSION,
  rankingVersion: RANKING_VERSION, accountId, computedAt: new Date().toISOString(), inputsHash: "h", foods: {} });
const save = async (id: string) => {
  const account = await resetTestAccount(id);
  await saveMealSnapshot(account, snapshot(id), ELIGIBLE, await snapshotEpoch(account));
  return account;
};
const build = (sha: string) => vi.stubEnv("NEXT_PUBLIC_BUILD_SHA", sha);

beforeEach(async () => { await resetTestAccount(A); globalThis.indexedDB = new IDBFactory(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("offline, uses a copy only in the build that saved it, for each account across a switch", async () => {
  vi.stubGlobal("fetch", failingFetch(new TypeError("Failed to fetch")));
  build("build-1");
  await save(A);
  await save(B);
  const a = await resetTestAccount(A);
  expect((await loadEligibleLocalFoodIds(a, FOODS)).size).toBe(Object.keys(FOODS).length);
  build("build-2");
  await expect(loadEligibleLocalFoodIds(a, FOODS)).rejects.toThrow(SUGGESTIONS_NEED_CONNECTION);
  const b = await resetTestAccount(B);
  await expect(loadEligibleLocalFoodIds(b, FOODS)).rejects.toThrow(SUGGESTIONS_NEED_CONNECTION);
});

it("refuses a copy saved before copies named their build", async () => {
  build("build-1");
  const a = await save(A);
  const held = await getMeta<Record<string, unknown>>(a, MEAL_SNAPSHOT_KEY);
  await putMeta(a, MEAL_SNAPSHOT_KEY, { snapshot: held!.snapshot, eligible: held!.eligible, epoch: held!.epoch });
  expect(await readMealSnapshot(a)).toBeNull();
});
