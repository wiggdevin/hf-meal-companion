/** JA-015 (W13-F5 A3): queued-mark foods save cleanly; their role waits behind the mark on-device. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { saveFoodEdits, setFoodMembership } from "@/lib/foods/prefs-client";
import * as idb from "@/lib/sync/idb";
import { allOps, type OwnedOp } from "@/lib/sync/idb";
import { enqueue, retryParked, type PushFn } from "@/lib/sync/outbox";
import { headOfLine } from "@/lib/sync/row-queue";
import { TEST_USER } from "@/tests/helpers/account";
import { drainRepeated, errorPush, resetMembershipIdb } from "./_world_helpers";

type Row = Record<string, unknown>;
type Change = { entity: string; base_rev: number | null; payload: Row };
const REF_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BARLEY = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", user_id: TEST_USER, name: "Barley",
  kind: "custom", per_100g: {}, note: null, rev: 1 };
const server = { pref: null as Row | null, food: null as Row | null, offline: true };
const markServer = (status: unknown, asked: number) => {
  const rev = Math.max(asked, Number(server.pref?.rev ?? 0) + 1);
  server.pref = status === null ? null : { food_ref_id: REF_ID, user_id: TEST_USER, role: null,
    no_cook: false, note: null, ...server.pref, status, rev };
  return rev;
};
const apply = ({ entity, base_rev, payload }: Change): Row => {
  if (entity === "food_membership") return { status: "applied", rev: markServer(payload.status, payload.rev as number), seq: 1 };
  const row = entity === "user_foods" ? server.food : server.pref;
  if (!row) return { status: "gone" };
  if (base_rev !== row.rev) return { status: "conflict", current_rev: row.rev, server: { ...row } };
  Object.assign(row, payload, { rev: Number(row.rev) + 1 }); return { status: "applied", rev: row.rev, seq: 1 };
};
const client = {
  from(table: string) {
    let written: Row | null = null;
    const data = () => written ?? (table === "user_foods" ? server.food : table === "food_refs" ? { id: REF_ID } : server.pref);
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
    return { data: { rev: markServer(args.p_status, args.p_rev as number), status: args.p_status, updated: 1,
      truncated: false }, error: null };
  },
};
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => client }));
vi.mock("@/lib/catalog-client", () => ({ getFoodDetail: async () => ({ kind: "ok", detail: {
  description: "Barley", per100g: { protein: { amount: 10, unit: "g" }, carbohydrate: { amount: 70, unit: "g" },
    fat_total: { amount: 2, unit: "g" }, energy_kcal: { amount: 340, unit: "kcal" } } } }) }));
const { addCatalogFood } = await import("@/components/add-food/catalog-food");

let h: AccountHandle; let clock = 0; const HOUR = 60 * 60_000; const sent: OwnedOp[] = [];
const push: PushFn = async (batch) => {
  sent.push(...batch); return { results: batch.map((op) => ({ op_id: op.op_id, ...apply(op as Change) })) } as never;
};
const drain = (fn: PushFn, times = 1) => drainRepeated(h, fn, times, () => (clock += HOUR));
const sync = async () => { for (let i = 0; i < 6 && (await allOps(h)).length > 0; i += 1) await drain(push); };
const queued = async () => (await allOps(h)).map(({ entity, payload }) =>
  [entity, entity === "food_membership" ? payload.status : payload.role]);
const roles = async () => (await queued()).filter(([e]) => e === "user_food_prefs");
const barley = (over: Partial<Food> = {}): Food => ({ id: "barley", name: "Barley", role: "carb", unit: "g",
  perUnit: { protein: 0.1, carbs: 0.7, fat: 0.02 }, status: "eats", updatedAt: "2026-10-01T00:00:00.000Z", ...over });
const add = (food = barley()) => saveFoodEdits(food, "", food.role, food.perUnit, { supabase: client as never, ensureMembership: true });
const mark = (status: "eats" | null) => setFoodMembership("Barley", status, { supabase: client as never });
const reset = async (pref: Row | null = null, offline = true) => {
  h = await resetMembershipIdb(); Object.assign(server, { pref, offline, food: { ...BARLEY } }); sent.length = 0;
};
beforeEach(async () => { await reset(); clock = Date.now(); });

describe("queued mark role ordering", () => {
  it("saves syncing, dedupes, waits on refused mark, overrides server role, handles unmark/online/catalog", async () => {
    const res = await add(); expect(res.syncing).toBe(true); expect(res.saved.role).toBe(true);
    expect(await queued()).toEqual([["food_membership", "eats"], ["user_food_prefs", "carb"]]);
    await add(); expect(await roles()).toEqual([["user_food_prefs", "carb"]]);
    await drain(push); expect(sent.map((c) => c.entity)).toEqual(["food_membership"]);
    await sync(); expect(server.pref).toMatchObject({ status: "eats", role: "carb" });
    expect(await allOps(h)).toEqual([]); expect(sent.some((c) => "after" in c)).toBe(false);
    await reset(); await add(); await drain(errorPush(), 4);
    expect(await queued()).toEqual([["food_membership", "eats"], ["user_food_prefs", "carb"]]); expect(server.pref).toBeNull();
    await retryParked(h, () => clock); await sync();
    expect(server.pref).toMatchObject({ status: "eats", role: "carb" }); expect(await allOps(h)).toEqual([]);
    await reset({ food_ref_id: REF_ID, user_id: TEST_USER, status: "avoid", role: "fat", no_cook: false, note: null, rev: 4 });
    await add(); await sync(); expect(server.pref).toMatchObject({ status: "eats", role: "carb" });
    await reset(); await mark("eats"); server.offline = false;
    expect((await add(barley({ status: "avoid" }))).syncing).toBe(true);
    await sync(); expect(server.pref).toMatchObject({ status: "avoid", role: "carb" });
    await reset(); await add(); await mark(null); await sync(); expect(server.pref).toBeNull(); expect(await allOps(h)).toEqual([]);
    await reset(null, false); expect((await add()).syncing).toBe(false);
    expect(server.pref).toMatchObject({ status: "eats", role: "carb" });
    expect((await add()).syncing).toBe(false); expect(await roles()).toEqual([]);
    await reset(); server.food = null; const food = await addCatalogFood(42, 900, "avoid");
    expect(food).toMatchObject({ name: "Barley", status: "avoid" });
    expect((await queued()).filter(([e]) => e !== "user_foods")).toEqual([["food_membership", "avoid"], ["user_food_prefs", food.role]]);
    await sync(); expect(server.pref).toMatchObject({ status: "avoid", role: food.role });
  });

  it("refuses unreadable queue, lets newer/toggled role win, passes refused older role, keeps unrelated ops", async () => {
    const save = (role: Food["role"], from: Food["role"] = "carb") =>
      saveFoodEdits(barley({ role: from }), "", role, barley().perUnit, { supabase: client as never });
    const carbQueued = async () => {
      await add(); await drain(push); expect(await queued()).toEqual([["user_food_prefs", "carb"]]); server.offline = false;
    };
    await carbQueued(); const read = vi.spyOn(idb, "allOps").mockRejectedValueOnce(new Error("blocked"));
    const before = server.pref?.role; const err = await save("protein").catch((e: unknown) => e); read.mockRestore();
    expect(err instanceof Error || !(err as { saved: { role: boolean } }).saved.role).toBe(true);
    expect(server.pref?.role).toBe(before); await save("protein"); await sync();
    expect(server.pref).toMatchObject({ status: "eats", role: "protein" }); expect(await allOps(h)).toEqual([]);
    await reset(); await carbQueued(); await save("protein"); await save("carb", "protein"); await sync();
    expect(server.pref).toMatchObject({ role: "carb" }); expect(await allOps(h)).toEqual([]);
    await reset(); await carbQueued(); const [old] = await allOps(h);
    const refusing: PushFn = async (batch) => ({ results: [
      ...(await push(batch.filter((c) => c.op_id !== old.op_id))).results,
      ...batch.filter((c) => c.op_id === old.op_id).map((c) => ({ op_id: c.op_id, status: "error", message: "bad row" })),
    ] }) as never;
    await drain(refusing, 4); expect(await queued()).toEqual([["user_food_prefs", "carb"]]);
    await save("protein"); await drain(refusing, 4);
    expect(server.pref).toMatchObject({ role: "protein" }); expect(await allOps(h)).toEqual([]);
    await reset(); await carbQueued();
    const other = { op_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", entity: "user_food_prefs" as const,
      entity_id: REF_ID, kind: "update" as const, base_rev: 1, payload: { food_ref_id: REF_ID, no_cook: true },
      client_ts: new Date().toISOString() };
    await enqueue(h, other); await save("protein"); await sync();
    expect(sent.map((c) => c.op_id)).toContain(other.op_id); expect(server.pref).toMatchObject({ role: "protein" });
    const [head, behind] = [{ ...other, seq: 1 }, { ...other, op_id: "behind", seq: 2, after: "barley" }] as never[];
    expect(headOfLine([head, behind], [behind])).toEqual([]);
  });
});
