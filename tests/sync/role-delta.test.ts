// Audit 2026-10-10 P15 (W029): meal-role saves queue and rebase as `{ role }` deltas, dropped on `gone`.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { drainOutbox, enqueueWithRow } from "@/lib/sync/outbox";
import { isRoleDelta } from "@/lib/sync/role-delta";
import type { OpResult, SyncOp } from "@/lib/sync/types";
import type { AccountHandle } from "@/lib/device/account";
import { conflictEntity, opsRes } from "./_fixtures";
import { freshSync } from "./_harness";

const REF = "88888888-8888-4888-8888-888888888888";
let h: AccountHandle;
const roleOp = (base_rev: number): SyncOp => ({ op_id: crypto.randomUUID(), entity: "user_food_prefs", entity_id: REF,
  kind: "update", base_rev, payload: { role: "fat" }, client_ts: "2026-10-11T10:05:00.000Z" });
const drain = (res: (id: string) => OpResult) =>
  drainOutbox(h, async (ops) => opsRes([res(ops[0].op_id)], undefined, "2026-10-11T10:06:00.000Z"), () => 2_000);
const queueRole = () => enqueueWithRow(h, { food_ref_id: REF, status: "eats", role: "fat", rev: 4 }, roleOp(3), 1_000);

beforeEach(async () => {
  h = await freshSync({ mockRandom: true });
  await putRow(h, "user_food_prefs", REF, { food_ref_id: REF, status: "eats", role: null, no_cook: false, note: null, rev: 3 });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("a meal-role save is a field delta", () => {
  it.each<[Partial<SyncOp>, boolean]>([
    [{}, true], [{ payload: { role: "fat", status: "eats" } }, false],
    [{ payload: { role: "dessert" } }, false], [{ entity: "user_foods" }, false],
  ])("isRoleDelta(%j) === %s", (over, expected) => { expect(isRoleDelta({ ...roleOp(3), ...over })).toBe(expected); });
  it("queues `{ role }` alone, rebases onto Avoid, drops on stored role, and drops on `gone`", async () => {
    await queueRole(); expect((await allOps(h)).map((o) => o.payload)).toEqual([{ role: "fat" }]);
    await drain((id) => conflictEntity("user_food_prefs", 4,
      { food_ref_id: REF, status: "avoid", role: null, no_cook: false, note: null, rev: 4, updated_at: "2026-10-11T10:00:00.000Z" }, id));
    const [rebased] = await allOps(h);
    expect([rebased, Object.keys(rebased.payload), await getRow(h, "user_food_prefs", REF)]).toMatchObject([
      { entity: "user_food_prefs", base_rev: 4, payload: { role: "fat" } }, ["role"], { status: "avoid", role: "fat", rev: 4 },
    ]);

    h = await freshSync({ mockRandom: true });
    await putRow(h, "user_food_prefs", REF, { food_ref_id: REF, status: "eats", role: null, no_cook: false, note: null, rev: 3 });
    await queueRole();
    await drain((id) => conflictEntity("user_food_prefs", 4,
      { food_ref_id: REF, status: "avoid", role: "protein", rev: 4, updated_at: "2026-10-11T10:00:00.000Z" }, id));
    expect([await allOps(h), await getRow(h, "user_food_prefs", REF)]).toMatchObject([[], { status: "avoid", role: "protein", rev: 4 }]);

    h = await freshSync({ mockRandom: true }); await queueRole();
    await drain((id) => ({ op_id: id, status: "gone" }));
    expect([await allOps(h), await getRow(h, "user_food_prefs", REF)]).toEqual([[], undefined]);
  });
});
