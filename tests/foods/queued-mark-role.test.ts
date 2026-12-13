/**
 * JA-015 (W13-F5 A3): a food added while its mark is only queued (no connection, or an older mark
 * still ahead of it) is saved, not failed. The role waits on this phone behind the mark, because the
 * server can have no row to hold it yet, and reaches the server once the mark has settled.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { saveFoodEdits, setFoodMembership } from "@/lib/foods/prefs-client";
import * as idb from "@/lib/sync/idb";
import { allOps, type OwnedOp } from "@/lib/sync/idb";
import { drainOutbox, enqueue, retryParked, type PushFn } from "@/lib/sync/outbox";
import { headOfLine } from "@/lib/sync/row-queue";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

type Row = Record<string, unknown>;
const REF_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BARLEY = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user_id: TEST_USER, name: "Barley",
  kind: "custom", per_100g: {}, note: null, rev: 1 };

/** The server: one food and its preference row, which is absent until a mark of it lands. */
const server = { pref: null as Row | null, food: null as Row | null, offline: true };

function markServer(status: unknown, asked: number): number {
  const rev = Math.max(asked, Number(server.pref?.rev ?? 0) + 1);
  server.pref = status === null ? null : { food_ref_id: REF_ID, user_id: TEST_USER, role: null,
    no_cook: false, note: null, ...server.pref, status, rev };
  return rev;
}

type Change = { entity: string; base_rev: number | null; payload: Row };
/** `apply_sync_op`: a missing row is gone, another revision a conflict, a role delta writes the role. */
function apply({ entity, base_rev, payload }: Change): Row {
  if (entity === "food_membership") {
    return { status: "applied", rev: markServer(payload.status, payload.rev as number), seq: 1 };
  }
  const row = entity === "user_foods" ? server.food : server.pref;
  if (!row) return { status: "gone" };
  if (base_rev !== row.rev) return { status: "conflict", current_rev: row.rev, server: { ...row } };
  Object.assign(row, payload, { rev: Number(row.rev) + 1 });
  return { status: "applied", rev: row.rev, seq: 1 };
}

const client = {
  from(table: string) {
    let written: Row | null = null;
    const data = () => written
      ?? (table === "user_foods" ? server.food : table === "food_refs" ? { id: REF_ID } : server.pref);
    const chain: Row = {
      upsert: (row: Row) => { server.food = written = { ...row, rev: 1 }; return chain; },
      maybeSingle: async () => ({ data: data(), error: null }),
      single: async () => ({ data: data(), error: data() ? null : { code: "PGRST116" } }),
    };
    for (const step of ["select", "eq", "in", "is", "order", "limit"]) chain[step] = () => chain;
    return chain;
  },
  async rpc(name: string, args: Row) {
    if (name === "get_or_create_food_ref") return { data: REF_ID, error: null };
    if (name === "apply_sync_op") return { data: apply(args.p_op as Change), error: null };
    if (name !== "set_food_membership") throw new Error(`Unexpected RPC: ${name}`);
    if (server.offline) throw new TypeError("offline");
    const rev = markServer(args.p_status, args.p_rev as number);
    return { data: { rev, status: args.p_status, updated: 1, truncated: false }, error: null };
  },
};
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => client }));
vi.mock("@/lib/catalog-client", () => ({ getFoodDetail: async () => ({ kind: "ok", detail: {
  description: "Barley", per100g: { protein: { amount: 10, unit: "g" }, carbohydrate: { amount: 70, unit: "g" },
    fat_total: { amount: 2, unit: "g" }, energy_kcal: { amount: 340, unit: "kcal" } } } }) }));
const { addCatalogFood } = await import("@/components/add-food/catalog-food");

let h: AccountHandle;
let clock = 0;
const sent: OwnedOp[] = [];
const push: PushFn = async (batch) => {
  sent.push(...batch);
  return { results: batch.map((change) => ({ op_id: change.op_id, ...apply(change as Change) })) } as never;
};
/** Passes one after the other, each past any wait, until the outbox is empty. */
async function sync(): Promise<void> {
  for (let i = 0; i < 6 && (await allOps(h)).length > 0; i += 1) {
    clock += 60 * 60_000;
    await drainOutbox(h, push, () => clock);
  }
}
const queued = async () => (await allOps(h)).map(({ entity, payload }) =>
  [entity, entity === "food_membership" ? payload.status : payload.role]);
const roles = async () => (await queued()).filter(([entity]) => entity === "user_food_prefs");

const barley = (over: Partial<Food> = {}): Food => ({ id: "barley", name: "Barley", role: "carb", unit: "g",
  perUnit: { protein: 0.1, carbs: 0.7, fat: 0.02 }, status: "eats", updatedAt: "2026-10-01T00:00:00.000Z", ...over });
const add = (food = barley()) =>
  saveFoodEdits(food, "", food.role, food.perUnit, { supabase: client as never, ensureMembership: true });
const mark = (status: "eats" | null) => setFoodMembership("Barley", status, { supabase: client as never });

beforeEach(async () => {
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  const values = new Map<string, string>();
  (globalThis as { localStorage?: Storage }).localStorage = {
    getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); }, clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null, get length() { return values.size; } } as Storage;
  Object.assign(server, { pref: null, offline: true, food: { ...BARLEY } });
  sent.length = 0;
  clock = Date.now();
});

describe("a food added while its mark is only queued", () => {
  it("is saved and says it is still syncing; the role waits behind the mark", async () => {
    const result = await add();
    expect(result.syncing).toBe(true);
    expect(result.saved.role).toBe(true);
    expect(await queued()).toEqual([["food_membership", "eats"], ["user_food_prefs", "carb"]]);
  });

  it("the role is not sent before the mark has settled, and then it lands", async () => {
    await add();
    clock += 60 * 60_000;
    await drainOutbox(h, push, () => clock);
    expect(sent.map((change) => change.entity)).toEqual(["food_membership"]);
    await sync();
    expect(server.pref).toMatchObject({ status: "eats", role: "carb" });
    expect(await allOps(h)).toEqual([]);
    // Device bookkeeping stays on the device.
    expect(sent.some((change) => "after" in change)).toBe(false);
  });

  it("a role behind a mark the server refuses for good waits with it, and lands once the mark does", async () => {
    await add();
    for (let i = 0; i < 4; i += 1) {
      clock += 60 * 60_000;
      await drainOutbox(h, async (batch) => ({ results: batch.map((change) =>
        ({ op_id: change.op_id, status: "error", message: "bad row" })) }) as never, () => clock);
    }
    expect(await queued()).toEqual([["food_membership", "eats"], ["user_food_prefs", "carb"]]);
    expect(server.pref).toBeNull();
    // "Sync now", or a new build of the server, releases a parked mark.
    await retryParked(h, () => clock);
    await sync();
    expect(server.pref).toMatchObject({ status: "eats", role: "carb" });
    expect(await allOps(h)).toEqual([]);
  });

  it("the role chosen now wins over the one the server held before", async () => {
    server.pref = { food_ref_id: REF_ID, user_id: TEST_USER, status: "avoid", role: "fat", no_cook: false,
      note: null, rev: 4 };
    await add();
    await sync();
    expect(server.pref).toMatchObject({ status: "eats", role: "carb" });
  });

  it("an older mark still ahead of it in the queue is no failure either", async () => {
    await mark("eats");
    server.offline = false;
    expect((await add(barley({ status: "avoid" }))).syncing).toBe(true);
    await sync();
    expect(server.pref).toMatchObject({ status: "avoid", role: "carb" });
  });

  it("a mark taken back before it synced leaves no role behind", async () => {
    await add();
    await mark(null);
    await sync();
    expect(server.pref).toBeNull();
    expect(await allOps(h)).toEqual([]);
  });

  it("asking twice (the catalog copy, then the sheet's save) queues the role once", async () => {
    await add();
    await add();
    expect(await roles()).toEqual([["user_food_prefs", "carb"]]);
  });

  it("with a connection both land at once, and adding it again is not 'syncing'", async () => {
    server.offline = false;
    expect((await add()).syncing).toBe(false);
    expect(server.pref).toMatchObject({ status: "eats", role: "carb" });
    expect((await add()).syncing).toBe(false);
    expect(await roles()).toEqual([]);
  });
});

/** JA-015 (W13-F6): the person's last tap wins, also when the older role is still waiting. */
describe("a role chosen while an older one is still queued", () => {
  const save = (role: Food["role"], from: Food["role"] = "carb") =>
    saveFoodEdits(barley({ role: from }), "", role, barley().perUnit, { supabase: client as never });
  /** Offline add as a carb; the mark lands on the first pass, the carb stays queued. */
  const carbQueued = async () => {
    await add();
    clock += 60 * 60_000;
    await drainOutbox(h, push, () => clock);
    expect(await queued()).toEqual([["user_food_prefs", "carb"]]);
    server.offline = false;
  };

  it("with a connection, after the mark settled: the newer role is what the server ends at", async () => {
    await carbQueued();
    await save("protein");
    await sync();
    expect(server.pref).toMatchObject({ status: "eats", role: "protein" });
    expect(await allOps(h)).toEqual([]);
  });

  it("is not saved past a queue that cannot be read: the older one could land over it", async () => {
    await carbQueued();
    const read = vi.spyOn(idb, "allOps").mockRejectedValueOnce(new Error("blocked"));
    const before = server.pref?.role;
    const result = await save("protein").catch((error: unknown) => error);
    read.mockRestore();
    expect(result instanceof Error || !(result as { saved: { role: boolean } }).saved.role).toBe(true);
    expect(server.pref?.role).toBe(before);
    await save("protein");
    await sync();
    expect(server.pref).toMatchObject({ role: "protein" });
  });

  it("changed back and forth: the last one wins", async () => {
    await carbQueued();
    await save("protein");
    await save("carb", "protein");
    await sync();
    expect(server.pref).toMatchObject({ role: "carb" });
    expect(await allOps(h)).toEqual([]);
  });

  it("is not held up by an older role the server keeps refusing", async () => {
    await carbQueued();
    const [old] = await allOps(h);
    const refusing: PushFn = async (batch) => {
      const ok = batch.filter((change) => change.op_id !== old.op_id);
      return { results: [...(await push(ok)).results, ...batch.filter((change) => change.op_id === old.op_id)
        .map((change) => ({ op_id: change.op_id, status: "error", message: "bad row" }))] } as never;
    };
    // Refused until it is parked: nothing sends it again on its own.
    for (let i = 0; i < 4; i += 1) {
      clock += 60 * 60_000;
      await drainOutbox(h, refusing, () => clock);
    }
    expect(await queued()).toEqual([["user_food_prefs", "carb"]]);
    await save("protein");
    for (let i = 0; i < 4; i += 1) {
      clock += 60 * 60_000;
      await drainOutbox(h, refusing, () => clock);
    }
    expect(server.pref).toMatchObject({ role: "protein" });
    expect(await allOps(h)).toEqual([]);
  });

  it("never takes another queued change of the food with it, nor sends one before it is due", async () => {
    await carbQueued();
    const other = { op_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", entity: "user_food_prefs" as const,
      entity_id: REF_ID, kind: "update" as const, base_rev: 1, payload: { food_ref_id: REF_ID, no_cook: true },
      client_ts: new Date().toISOString() };
    await enqueue(h, other);
    await save("protein");
    await sync();
    expect(sent.map((change) => change.op_id)).toContain(other.op_id);
    expect(server.pref).toMatchObject({ role: "protein" });

    const [head, behind] = [{ ...other, seq: 1 }, { ...other, op_id: "behind", seq: 2, after: "barley" }] as never[];
    expect(headOfLine([head, behind], [behind])).toEqual([]);
  });
});

describe("a catalog food added while its mark is only queued", () => {
  it("is added, not refused, and its mark and role both reach the server", async () => {
    server.food = null;
    const food = await addCatalogFood(42, 900, "avoid");
    expect(food).toMatchObject({ name: "Barley", status: "avoid" });
    expect((await queued()).filter(([entity]) => entity !== "user_foods"))
      .toEqual([["food_membership", "avoid"], ["user_food_prefs", food.role]]);
    await sync();
    expect(server.pref).toMatchObject({ status: "avoid", role: food.role });
  });
});
