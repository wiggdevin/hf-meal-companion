import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import { allOps, closeAccountDb, getRow, getCursor } from "@/lib/sync/idb";
import { defaultStore, loadStore, saveStore } from "@/lib/store";
import { enqueue, drainOutbox } from "@/lib/sync/outbox";
import { finishDelete } from "@/lib/log/delete-entry";
import { markDeleted, readPending } from "@/lib/log/pending";
import { pullChanges } from "@/lib/sync/client";
import type { AccountHandle } from "@/lib/device/account";

let query: () => Promise<{data: unknown; error: null}>;
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    from: () => ({select: () => ({eq: () => ({maybeSingle: () => query()})})})
  })
}));
vi.mock("@/lib/sync/food-refs", () => ({
  loadAccountFoodSnapshot: async () => ({foods: [], prefs: [], refs: []})
}));
let h: AccountHandle;
const id = "3f1b1a2c-0000-4000-8000-0000000000e1";
const date = "2026-12-08";
const at = date + "T12:00:00Z";
const row = {id, local_date: date, eaten_at: at, slot: "meal-1", title: "Test", rev: 2, deleted_at: null,
  items: [{id: crypto.randomUUID(), seq:1, food_ref_id: crypto.randomUUID(), grams:100, qty:100, unit:"g", snapshot:{}}]};
const op = {op_id: crypto.randomUUID(), entity: "log_entries" as const, entity_id: id, kind: "delete" as const,
  base_rev: 1, payload: {}, client_ts: at};
beforeEach(async () => {
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  saveStore(defaultStore());
  query = async () => ({ data: row, error: null });
});
it("retains exact pending revision, legacy records, and exact queued revision over DB reopen with retries", async () => {
  await markDeleted(h, id, {confirmed: true, expectRev: 1});
  const ordinaryId = crypto.randomUUID();
  await markDeleted(h, ordinaryId, {confirmed: true});
  await closeAccountDb(h.userId);
  expect(await readPending(h)).toMatchObject([{entryId:id, expectRev:1}, {entryId:ordinaryId}]);
  expect((await readPending(h))[1]).not.toHaveProperty("expectRev");
  query = async () => ({data:{...row, rev:1}, error:null});
  await finishDelete(h,id);
  expect(await allOps(h)).toMatchObject([{base_rev:1, exact_rev:true}]);
  await closeAccountDb(h.userId);
  const first = (await allOps(h))[0];
  await drainOutbox(h, async () => {throw new Error("offline")}, () => first.next_attempt_at + 1);
  await closeAccountDb(h.userId);
  const next = (await allOps(h))[0];
  expect(next).toMatchObject({op_id:first.op_id, seq:first.seq, base_rev:1, exact_rev:true, attempts:1});
  await drainOutbox(h, async ops => {
    expect(ops[0]).not.toHaveProperty("exact_rev");
    expect(ops[0]).toMatchObject({base_rev:1});
    return {server_time:at,results:[{op_id:next.op_id,status:"conflict",current_rev:2,current:row,entity:"log_entries"}]};
  }, () => next.next_attempt_at + 1);
  expect(await allOps(h)).toEqual([]);
  expect(await getRow(h,"log_entries",id)).toMatchObject({rev:2});
  expect(loadStore().days[date].extras?.[0]).toMatchObject({id,rev:2});
});
it("a conflict read must not reinstate a row after a newer delete has been pulled", async () => {
  await markDeleted(h,id,{confirmed:true,expectRev:1});
  let release!: (v: {data:unknown;error:null})=>void;
  let entered!: ()=>void;
  const asked = new Promise<void>(resolve => {entered = resolve});
  query = () => new Promise(resolve => {release=resolve;entered()});
  const finishing = finishDelete(h,id);
  await asked; // server read captured the live rev 2, but delivery is delayed
  const fetchFn = async () => Response.json({changes:[{seq:3,entity:"log_entries",entity_key:id,rev:3,op:"delete",at,current:null}],next_cursor:3,has_more:false});
  await pullChanges(h,0,{fetchFn:fetchFn as typeof fetch});
  expect(await getCursor(h)).toBe(3);
  expect(await getRow(h,"log_entries",id)).toBeUndefined();
  release({data:row,error:null}); // stale read finally arrives
  await finishing;
  expect({mirrorRev:(await getRow(h,"log_entries",id))?.rev, card:loadStore().days[date]?.extras?.find(c=>c.id===id)?.rev}).toEqual({mirrorRev:undefined,card:undefined});
});
it("drop of refused exact op preserves a newer ordinary pending delete", async () => {
  await enqueue(h,{...op,exact_rev:true});
  let entered!: ()=>void;
  let release!: ()=>void;
  const asked = new Promise<void>(resolve => {entered=resolve});
  const wait = new Promise<void>(resolve => {release=resolve});
  const draining = drainOutbox(h,async ops => {
    entered(); await wait;
    return {server_time:at,results:[{op_id:ops[0].op_id,status:"conflict",current_rev:2,current:row,entity:"log_entries"}]};
  }, () => Date.now() + 1000);
  await asked;
  // Concurrent explicit delete has removed the old queued op and written a new ordinary pending record.
  const {deleteOp} = await import("@/lib/sync/idb");
  await deleteOp(h,op.op_id);
  await markDeleted(h,id,{confirmed:true});
  release();
  await draining;
  expect(await readPending(h)).toMatchObject([{entryId:id,state:"deleted"}]);
  expect(loadStore().days[date]?.extras?.find(c=>c.id===id)).toBeUndefined();
});
it("account switch during conflict read cannot touch the other account", async () => {
  await markDeleted(h,id,{confirmed:true,expectRev:1});
  let release!: (v: {data:unknown;error:null})=>void;
  let entered!: ()=>void;
  const asked = new Promise<void>(resolve => {entered = resolve});
  query = () => new Promise(resolve => {release=resolve;entered()});
  const finishing = finishDelete(h,id);
  await asked;
  const {bindAccount} = await import("@/lib/device/account");
  const other = bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  release({data:row,error:null});
  expect(await finishing).toBe(false);
  expect(await getRow(other,"log_entries",id)).toBeUndefined();
  expect(await allOps(other)).toEqual([]);
  expect(loadStore().days[date]).toBeUndefined();
});
it("dropping exact head leaves next seq for next drain, same op id dedupes", async () => {
  // Repeat same op, then queue distinct later op on same row.
  const first = await enqueue(h,{...op,exact_rev:true});
  const repeated = await enqueue(h,{...op,exact_rev:true});
  const later = await enqueue(h,{...op,op_id:crypto.randomUUID(),base_rev:2});
  expect(repeated.seq).toBe(first.seq);
  expect((await allOps(h)).map(o=>o.seq)).toEqual([first.seq,later.seq]);
  await drainOutbox(h,async ops => {
    expect(ops.map(o=>o.op_id)).toEqual([first.op_id]);
    return {server_time:at,results:[{op_id:first.op_id,status:"conflict",current_rev:2,current:row,entity:"log_entries"}]};
  }, () => Date.now()+1000);
  expect((await allOps(h)).map(o=>o.op_id)).toEqual([later.op_id]);
  await drainOutbox(h,async ops => {
    expect(ops.map(o=>o.op_id)).toEqual([later.op_id]);
    return {server_time:at,results:[{op_id:later.op_id,status:"conflict",current_rev:3,current:{...row,rev:3},entity:"log_entries"}]};
  }, () => Date.now()+1000);
  expect((await allOps(h))[0]).toMatchObject({op_id:later.op_id,base_rev:3,seq:later.seq});
  expect((await allOps(h))[0]).not.toHaveProperty("exact_rev");
});
