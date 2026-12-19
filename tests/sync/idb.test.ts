// T11b audit finding 5: mutateRowWithOp checks caller entity/key, op entity/entity_id, and row key agree before writing.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { countOps, getRow, mutateRowWithOp } from "@/lib/sync/idb";
import type { Entity, SyncOp } from "@/lib/sync/types";
import type { AccountHandle } from "@/lib/device/account";
import { freshSync } from "./_harness";

let h: AccountHandle;
const [SETTINGS, SETTINGS_KEY, WATER_DATE]: [Entity, string, string] = ["user_settings", "settings", "2026-09-12"];
const op = (over: Partial<SyncOp> = {}): SyncOp => ({ op_id: crypto.randomUUID(), entity: SETTINGS,
  entity_id: SETTINGS_KEY, kind: "update", base_rev: 4, payload: {}, client_ts: "2026-09-12T18:00:00.000Z", ...over });
const write = (entity: Entity, key: string, mutation: SyncOp, row: Record<string, unknown> = {}) =>
  mutateRowWithOp(h, entity, key, (cur) => ({ row: { ...cur, ...row, rev: 5 }, op: mutation, result: null }));

describe("the mirror row and its op must name the same record", () => {
  beforeEach(async () => { h = await freshSync(); });
  it.each<[string, Entity, string, Partial<SyncOp>, Record<string, unknown>, RegExp]>([
    ["op names another entity", SETTINGS, SETTINGS_KEY, { entity: "water_log" }, {}, /op entity water_log does not match user_settings/],
    ["op filed under another key", SETTINGS, SETTINGS_KEY, { entity_id: "another-row" }, {},
      /op entity_id another-row does not match settings/],
    ["row carries another key", "water_log", WATER_DATE, { entity: "water_log", entity_id: WATER_DATE },
      { local_date: "2026-09-11" }, /row key 2026-09-11 does not match 2026-09-12/],
  ])("refuses when %s, and writes neither half", async (_l, entity, key, over, row, err) => {
    await expect(write(entity, key, op(over), row)).rejects.toThrow(err);
    expect([await getRow(h, entity, key), await countOps(h)]).toEqual([undefined, 0]);
  });
  it("writes both halves when all three agree", async () => {
    await write(SETTINGS, SETTINGS_KEY, op(), { height_cm: 165 });
    expect([await getRow(h, SETTINGS, SETTINGS_KEY), await countOps(h)]).toMatchObject([{ height_cm: 165, rev: 5 }, 1]);
  });
});
