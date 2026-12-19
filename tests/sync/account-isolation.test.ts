// @vitest-environment jsdom
// Phase 9 §0.2 / §0.8: nothing of account A leaks to B on a shared phone; A's unsent work sends as A.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { USER_A as A, USER_B as B, jsonRes } from "./_fixtures";

const control = vi.hoisted(() => ({ gate: null as Promise<void> | null, readDone: null as (() => void) | null }));
vi.mock("@/lib/sync/idb", async (orig) => {
  const real = await orig<typeof import("@/lib/sync/idb")>();
  return { ...real, getRow: async (...args: Parameters<typeof real.getRow>) => {
    const row = await real.getRow(...args); control.readDone?.(); if (control.gate) await control.gate; return row;
  } };
});
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({ select: () => {
  const e = {
    eq: () => e, order: () => e, gt: () => e,
    limit: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }),
  };
  return e;
} }) }) }));

const { accountDbName, allOps, allRows, getMeta, getRow, putRow } = await import("@/lib/sync/idb");
const { addCups } = await import("@/lib/water-client");
const { commitLogEntry } = await import("@/lib/log-commit-client");
const { LOG_QUEUED_EVENT, PENDING_LOG_KEY } = await import("@/lib/log/pending");
const { __setDepartureDeps, beginDeparture } = await import("@/lib/device/departure");
const { newPage } = await import("@/tests/helpers/new-page");
const { savePlanDay } = await import("@/lib/plan-day-client");
const { syncOnce } = await import("@/lib/sync/client");
const { readCache, writeCache } = await import("@/lib/coach-client");
const { getDay, loadStore } = await import("@/lib/store");

const DATE = "2026-09-22";
const sampleCommit = () => ({ entry_id: crypto.randomUUID(), eaten_at: "2026-09-22T12:00:00.000Z", tz: "UTC", local_date: DATE,
  slot: "meal-2" as const, method: "search" as const,
  items: [{
    id: crypto.randomUUID(), seq: 1, food_ref_id: "cccccccc-3333-4333-8333-333333333333",
    qty: 1, unit: "g", grams: 100, confidence: 0.4,
  }],
});
const sampleEntry = (r: ReturnType<typeof sampleCommit>) => ({ id: r.entry_id, foodId: "rice", name: "Rice",
  portionLabel: "100 g", qty: 1, grams: 100, macros: { kcal: 130, protein: 2.7, carbs: 28, fat: 0.3 }, at: r.eaten_at });
const acceptedBody = (r: ReturnType<typeof sampleCommit>) => ({ status: "ok", entry_id: r.entry_id, rev: 1,
  items: [], totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } });
const switchTo = (next: string) => { __setDepartureDeps({ reload: () => {} }); return beginDeparture().then(() => newPage(next)); };

beforeEach(async () => {
  control.gate = null; control.readDone = null;
  await newPage(null); localStorage.clear(); globalThis.indexedDB = new IDBFactory();
});

describe("account isolation across switches (Phase 9 §0.2, §0.8)", () => {
  it("writes nothing when the account changes between its read and its write", async () => {
    const a = bindAccount(A); await putRow(a, "water_log", DATE, { local_date: DATE, cups: 2, rev: 1, user_id: A });
    let release!: () => void; control.gate = new Promise<void>((r) => { release = r; });
    const read = new Promise<void>((r) => { control.readDone = r; });
    const pending = addCups(DATE, 1); await read; bindAccount(B); release();
    await expect(pending).rejects.toBeInstanceOf(AccountChanged);
    control.gate = null; expect(await allOps(bindAccount(B))).toEqual([]); unbindAccount();
    const a2 = bindAccount(A); expect([await getRow(a2, "water_log", DATE), await allOps(a2)]).toMatchObject([{ cups: 2, rev: 1 }, []]);
  });
  it("isolates in-flight, delayed, and 409-refused log commits across switches", async () => {
    const fetch1 = vi.fn(async (_u: string, init: RequestInit) => {
      expect(new Headers(init.headers).get("x-smc-account")).toBe(A);
      return jsonRes({});
    });
    bindAccount(A); let switched: Promise<unknown> = Promise.resolve();
    const onLog = () => { window.removeEventListener(LOG_QUEUED_EVENT, onLog); switched = switchTo(B); };
    window.addEventListener(LOG_QUEUED_EVENT, onLog);
    const r1 = sampleCommit();
    await commitLogEntry(r1, { fetchImpl: fetch1 as never, optimistic: { date: DATE, entry: sampleEntry(r1) as never } });
    await switched; expect((await indexedDB.databases()).map((d) => d.name)).toContain(accountDbName(A));
    const b1 = accountHandle();
    expect([b1.userId, await allRows(b1, "log_entries"), await allOps(b1), getDay(DATE)?.extras ?? []]).toEqual([B, [], [], []]);
    await newPage(A); expect(getDay(DATE)?.extras?.map((e) => e.id)).toEqual([r1.entry_id]);

    let answer!: (r: Response) => void; const fetch2 = vi.fn(() => new Promise<Response>((r) => { answer = r; }));
    const a2 = accountHandle(); const r2 = sampleCommit(); const pending = commitLogEntry(r2, { fetchImpl: fetch2 as never });
    await vi.waitFor(() => expect(fetch2).toHaveBeenCalled());
    const [beforeA, opsBefore] = [await allRows(a2, "log_entries"), (await allOps(a2)).map((o) => o.op_id)];
    const b2 = bindAccount(B); answer(jsonRes(acceptedBody(r2)));
    await expect(pending).resolves.toEqual({ status: "owned_elsewhere" });
    expect([await allRows(b2, "log_entries"), await allOps(b2)]).toEqual([[], []]); unbindAccount();
    const a2b = bindAccount(A);
    expect([await allRows(a2b, "log_entries"), (await allOps(a2b)).map((o) => o.op_id)]).toEqual([beforeA, opsBefore]);

    const r3 = sampleCommit();
    const fetch3 = vi.fn(async () => jsonRes({ error: "account_mismatch", message: "another account" }, 409));
    expect(await commitLogEntry(r3, { fetchImpl: fetch3 as never, optimistic: { date: DATE, entry: sampleEntry(r3) as never } }))
      .toEqual({ status: "owned_elsewhere" });
    expect(getDay(DATE)?.extras?.map((e) => e.id)).toContain(r3.entry_id);
    expect((await allOps(a2b)).filter((o) => o.entity_id === r3.entry_id)).toHaveLength(1);
    expect(await getRow(a2b, "log_entries", r3.entry_id)).toBeTruthy();
    expect((await getMeta<{ entryId: string }[]>(a2b, PENDING_LOG_KEY))?.map((r) => r.entryId)).toContain(r3.entry_id);
  });
  it("A's offline plan_days op and coach transcript never reach B; A's op sends as A later", async () => {
    const pushed: { user: string; ops: { user_id?: string }[] }[] = [];
    const srv = (user: string) => vi.fn(async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get("x-smc-account")).toBe(user);
      if (String(url).startsWith("/api/sync/changes")) return jsonRes({ changes: [], next_cursor: 0, has_more: false });
      const { ops } = JSON.parse(String(init.body)) as { ops: { op_id: string; user_id?: string }[] };
      pushed.push({ user, ops });
      return jsonRes({
        results: ops.map((o) => ({ op_id: o.op_id, status: "applied", rev: 1, seq: 1 })),
        server_time: new Date().toISOString(),
      });
    }) as unknown as typeof fetch;
    const a = bindAccount(A); await savePlanDay(DATE, { floorDay: true });
    writeCache(a, "thread-1", { messages: [{ role: "user", text: "A only" } as never], actions: [] });
    await switchTo(B); const b = accountHandle(); await syncOnce(b, { fetchFn: srv(B) });
    expect([pushed.filter((p) => p.user === B).flatMap((p) => p.ops), await allRows(b, "plan_days"),
      readCache(b, "thread-1").messages, Object.keys(loadStore().days)]).toEqual([[], [], [], []]);
    await switchTo(A); await syncOnce(accountHandle(), { fetchFn: srv(A) });
    const sent = pushed.filter((p) => p.user === A).flatMap((p) => p.ops);
    expect([sent.length, sent[0].user_id]).toEqual([1, A]);
  });
});
