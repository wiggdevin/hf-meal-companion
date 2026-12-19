import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { AccountChanged, bindAccount, type AccountHandle } from "@/lib/device/account";
import { SyncOpSchema } from "@/lib/sync/types";
import { DATE, E1, E2, GROUP_ID, OTHER_USER, resetDupAccount } from "@/tests/helpers/coloc-duplicates-helpers";

const forget = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock("@/lib/log/delete-entry", () => ({ forgetLoggedEntry: forget }));

import { flushHeldMerges, isMergeHeld, keepBoth, MERGE_UNDO_MS, mergeGroup, scheduleMerge, undoKeepBoth } from "./actions";
import type { OpenDuplicateGroup } from "./read";

const [FP, NOW] = ["ab".repeat(32), Date.parse("2026-10-08T13:00:00Z")];
const ROW = { id: GROUP_ID, user_id: "u", local_date: DATE, fingerprint: FP, slot: "meal-2", state: "open",
  merged_into_entry_id: null, decided_at: null, rev: 3, created_at: "2026-10-08T12:40:00Z" };
const OPEN: OpenDuplicateGroup = {
  group: { id: GROUP_ID, localDate: DATE, fingerprint: FP, slot: "meal-2", state: "open", rev: 3 },
  members: [{ entryId: E1, at: "2026-10-08T12:31:00Z", name: "Chicken", itemNames: ["Chicken"], kcal: 300 },
    { entryId: E2, at: "2026-10-08T12:33:00Z", name: "Chicken", itemNames: ["Chicken"], kcal: 300 }],
};
const opsOf = async (a: AccountHandle) => (await allOps(a)).filter((o) => o.entity === "duplicate_groups");
const noOps = async (a: AccountHandle) => expect(await opsOf(a)).toHaveLength(0);
let h: AccountHandle;
beforeEach(async () => { h = await resetDupAccount(); forget.mockClear(); await putRow(h, "duplicate_groups", GROUP_ID, ROW); });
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
      expect(forget).toHaveBeenCalledTimes(1); expect(forget).toHaveBeenCalledWith(DATE, E2, h);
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
    ["MERGE_UNDO_MS exceeds toast lifetime", () => expect(MERGE_UNDO_MS).toBeGreaterThan(5_000)],
    ["scheduleMerge waits for window then merges", async () => {
      scheduleMerge(h, OPEN, 80); expect(isMergeHeld(h, GROUP_ID)).toBe(true);
      expect(forget).not.toHaveBeenCalled(); await noOps(h);
      await vi.waitFor(async () => expect(await opsOf(h)).toHaveLength(1));
      expect(forget).toHaveBeenCalledWith(DATE, E2, h); expect(isMergeHeld(h, GROUP_ID)).toBe(false);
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
