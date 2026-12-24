import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allOps, deleteRow, getRow, putRow } from "@/lib/sync/idb";
import { AccountChanged, bindAccount, type AccountHandle } from "@/lib/device/account";
import { enqueue } from "@/lib/sync/outbox";
import { SyncOpSchema } from "@/lib/sync/types";
import { DATE, E1, E2, GROUP_ID, OTHER_USER, resetDupAccount } from "@/tests/helpers/coloc-duplicates-helpers";

const forget = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<"done" | "conflict" | void> => {}));
vi.mock("@/lib/log/delete-entry", () => ({ forgetLoggedEntry: forget }));

import { flushHeldMerges, isMergeHeld, keepBoth, MERGE_UNDO_MS, mergeGroup, scheduleMerge, undoKeepBoth } from "./actions";
import { fingerprintOfRow, type OpenDuplicateGroup } from "./read";
import { claimCommit } from "@/lib/log/live-commits";
import { getDay, removeExtra, updateDay, upsertExtra } from "@/lib/store";
import type { LoggedFood } from "@/lib/types";

const REF = "f1111111-1111-4111-8111-111111111111", E3 = "e3333333-3333-4333-8333-333333333333";
const entryRow = (id: string, eaten_at: string, grams = 150) => ({ id, local_date: DATE, slot: "meal-2", eaten_at, rev: 1, items: [{ food_ref_id: REF, grams }] });
const log = async (id: string, at: string, grams?: number) => {
  await putRow(h, "log_entries", id, entryRow(id, at, grams));
  upsertExtra(DATE, { id, foodId: REF, name: "Chicken", slot: "meal-2", portionLabel: "150 g", qty: 1, grams: 150,
    macros: { kcal: 229, protein: 46, carbs: 0, fat: 5 }, at, rev: 1 } satisfies LoggedFood);
};
const [AT1, AT2] = ["2026-10-08T12:31:00Z", "2026-10-08T12:33:00Z"];
const [FP, NOW] = [await fingerprintOfRow(entryRow(E1, AT1)), Date.parse("2026-10-08T13:00:00Z")];
const ROW = { id: GROUP_ID, user_id: "u", local_date: DATE, fingerprint: FP, slot: "meal-2", state: "open",
  merged_into_entry_id: null, decided_at: null, rev: 3, created_at: "2026-10-08T12:40:00Z" };
const OPEN: OpenDuplicateGroup = {
  group: { id: GROUP_ID, localDate: DATE, fingerprint: FP, slot: "meal-2", state: "open", rev: 3 },
  members: [{ entryId: E1, at: AT1, name: "Chicken", itemNames: ["Chicken"], kcal: 300, rev: 1 },
    { entryId: E2, at: AT2, name: "Chicken", itemNames: ["Chicken"], kcal: 300, rev: 1 }],
};
const AT3 = "2026-10-08T12:34:00Z", THREE = { ...OPEN, members: [...OPEN.members, { ...OPEN.members[1], entryId: E3, at: AT3 }] };
const remove = async (_date: unknown, id: unknown) => { removeExtra(DATE, String(id)); await deleteRow(h, "log_entries", String(id)); };
const opsOf = async (a: AccountHandle) => (await allOps(a)).filter((o) => o.entity === "duplicate_groups");
const noOps = async (a: AccountHandle) => expect(await opsOf(a)).toHaveLength(0);
let h: AccountHandle;
beforeEach(async () => {
  h = await resetDupAccount(); forget.mockReset(); await putRow(h, "duplicate_groups", GROUP_ID, ROW);
  updateDay(DATE, { extras: [] }); await log(E1, AT1); await log(E2, AT2);
});
afterEach(async () => { await flushHeldMerges(); vi.restoreAllMocks(); });
describe("duplicate actions", () => {
  it.each([
    ["keepBoth queues dismissed update", async () => {
      expect(await keepBoth(h, GROUP_ID, NOW)).toBe("queued");
      const [op] = await opsOf(h);
      expect(op).toMatchObject({ entity: "duplicate_groups", entity_id: GROUP_ID, kind: "update", base_rev: 3, user_id: h.userId,
        payload: { id: GROUP_ID, local_date: DATE, fingerprint: FP, slot: "meal-2", state: "dismissed",
          merged_into_entry_id: null, decided_at: "2026-10-08T13:00:00.000Z" } });
      expect([SyncOpSchema.safeParse(op).success, await getRow(h, "duplicate_groups", GROUP_ID)])
        .toEqual([true, expect.objectContaining({ state: "dismissed", rev: 3 })]);
    }],
    ["keepBoth is idempotent", async () => {
      await keepBoth(h, GROUP_ID, NOW);
      expect([await keepBoth(h, GROUP_ID, NOW), (await opsOf(h)).length]).toEqual(["already_decided", 1]);
    }],
    ["keepBoth missing for unmirrored group", async () => {
      expect(await keepBoth(h, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", NOW)).toBe("missing"); await noOps(h);
    }],
    ["undoKeepBoth ignores non-dismissed", async () => {
      expect(await undoKeepBoth(h, GROUP_ID, NOW)).toBe("already_decided"); await noOps(h);
    }],
    ["undoKeepBoth reopens at rev+1", async () => {
      await keepBoth(h, GROUP_ID, NOW);
      expect(await undoKeepBoth(h, GROUP_ID, NOW + 1_000)).toBe("queued");
      const ops = (await opsOf(h)).sort((a, b) => a.seq - b.seq);
      expect(ops.map((o) => [o.payload.state, o.base_rev])).toEqual([["dismissed", 3], ["open", 4]]);
      expect(ops[1].payload).toMatchObject({ decided_at: null, merged_into_entry_id: null });
      expect(await getRow(h, "duplicate_groups", GROUP_ID)).toMatchObject({ state: "open" });
    }],
    ["mergeGroup deletes newer and merges into oldest", async () => {
      expect(await mergeGroup(h, OPEN, NOW)).toBe("queued");
      expect(forget).toHaveBeenCalledTimes(1); expect(forget).toHaveBeenCalledWith(DATE, E2, h, { expectRev: 1 });
      const [op] = await opsOf(h);
      expect(op).toMatchObject({ kind: "update", base_rev: 3, payload: { state: "merged", merged_into_entry_id: E1 } });
      expect(SyncOpSchema.safeParse(op).success).toBe(true);
    }],
    ["mergeGroup idempotent on repeat", async () => {
      await mergeGroup(h, OPEN, NOW);
      expect(await mergeGroup(h, OPEN, NOW)).toBe("already_decided");
      expect(await Promise.all([mergeGroup(h, OPEN, NOW), mergeGroup(h, OPEN, NOW)])).toEqual(["already_decided", "already_decided"]);
      expect(forget).toHaveBeenCalledTimes(1); expect(await opsOf(h)).toHaveLength(1);
    }],
    ["mergeGroup never runs twice at once", async () => {
      expect((await Promise.all([mergeGroup(h, OPEN, NOW), mergeGroup(h, OPEN, NOW)])).sort()).toEqual(["already_decided", "queued"]);
      expect(forget).toHaveBeenCalledTimes(1);
    }],
    ["a held merge deletes nothing once the older entry was removed by hand", async () => {
      scheduleMerge(h, OPEN, 60_000); removeExtra(DATE, E1); await deleteRow(h, "log_entries", E1); await flushHeldMerges();
      expect(forget).not.toHaveBeenCalled(); await noOps(h);
      expect(await getRow(h, "duplicate_groups", GROUP_ID)).toMatchObject({ state: "open" });
    }],
    ["a held merge keeps an entry edited since the tap", async () => {
      scheduleMerge(h, OPEN, 60_000); await log(E2, AT2, 300); await flushHeldMerges();
      expect(forget).not.toHaveBeenCalled(); await noOps(h);
    }],
    ["a held merge waits for an entry that is being saved", async () => {
      scheduleMerge(h, OPEN, 60_000); const done = claimCommit(E2, Promise.resolve()); await flushHeldMerges(); done();
      expect(forget).not.toHaveBeenCalled(); await noOps(h);
    }],
    ["a held merge does nothing when a copy the person never saw has arrived", async () => {
      scheduleMerge(h, OPEN, 60_000); await log(E3, "2026-10-08T12:30:00Z"); await flushHeldMerges();
      expect(forget).not.toHaveBeenCalled(); await noOps(h);
    }],
    ["three copies merge into the oldest", async () => {
      await log(E3, AT3); forget.mockImplementation(remove);
      expect(await mergeGroup(h, THREE, NOW)).toBe("queued");
      expect(getDay(DATE)?.extras?.map((e) => e.id)).toEqual([E1]);
      expect((await opsOf(h))[0].payload).toMatchObject({ state: "merged", merged_into_entry_id: E1 });
    }],
    ["a copy whose own change waits to be sent is not deleted", async () => {
      await enqueue(h, { op_id: crypto.randomUUID(), entity: "log_entries", entity_id: E2, kind: "update", base_rev: 1, payload: { id: E2, note: "with rice" }, client_ts: AT2 });
      expect(await mergeGroup(h, OPEN, NOW)).toBe("missing");
      expect(forget).not.toHaveBeenCalled(); await noOps(h);
    }],
    ["the last copy stays when the oldest is removed by hand between two deletes", async () => {
      await log(E3, AT3); forget.mockImplementation(async (date, id) => { await remove(date, id); await remove(date, E1); });
      expect(await mergeGroup(h, THREE, NOW)).toBe("missing");
      expect(getDay(DATE)?.extras?.map((e) => e.id)).toEqual([E2]); await noOps(h);
    }],
    ["MERGE_UNDO_MS exceeds toast lifetime", () => expect(MERGE_UNDO_MS).toBeGreaterThan(5_000)],
    ["scheduleMerge waits for window then merges", async () => {
      scheduleMerge(h, OPEN, 80); expect(isMergeHeld(h, GROUP_ID)).toBe(true);
      expect(forget).not.toHaveBeenCalled(); await noOps(h);
      await vi.waitFor(async () => expect(await opsOf(h)).toHaveLength(1));
      expect(forget).toHaveBeenCalledWith(DATE, E2, h, { expectRev: 1 }); expect(isMergeHeld(h, GROUP_ID)).toBe(false);
    }],
    ["scheduleMerge Undo leaves state untouched", async () => {
      const held = scheduleMerge(h, OPEN, 40); expect(held.undo()).toBe(true);
      await new Promise((r) => setTimeout(r, 120));
      expect(forget).not.toHaveBeenCalled(); await noOps(h);
      expect(await getRow(h, "duplicate_groups", GROUP_ID)).toMatchObject({ state: "open", rev: 3 });
      expect(held.undo()).toBe(false);
    }],
    ["scheduleMerge dedupes taps and flushes", async () => {
      scheduleMerge(h, OPEN, 60_000); scheduleMerge(h, OPEN, 60_000); await flushHeldMerges();
      expect(forget).toHaveBeenCalledTimes(1); expect(await opsOf(h)).toHaveLength(1);
    }],
    ["scheduleMerge skips departed account", async () => {
      scheduleMerge(h, OPEN, 60_000); const other = bindAccount(OTHER_USER); await flushHeldMerges();
      expect(forget).not.toHaveBeenCalled(); await noOps(other);
    }],
  ])("%s", (_n, fn) => fn());
  it.each([
    ["keepBoth", () => keepBoth(h, GROUP_ID, NOW), true],
    ["mergeGroup", () => mergeGroup(h, OPEN, NOW), false],
  ])("%s is account-switch safe", async (_n, fn, checkBack) => {
    const other = bindAccount(OTHER_USER);
    await expect(fn()).rejects.toBeInstanceOf(AccountChanged); await noOps(other);
    if (!checkBack) expect(forget).not.toHaveBeenCalled();
    else {
      const back = bindAccount(h.userId); await noOps(back);
      expect(await getRow(back, "duplicate_groups", GROUP_ID)).toMatchObject({ state: "open" });
    }
  });
});
