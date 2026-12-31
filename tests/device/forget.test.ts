// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ rpc }) }));

import { readCache, writeCache } from "@/lib/coach-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { __resetBoot, applySessionAccount } from "@/lib/device/boot";
import { __resetDeparture, __setDepartureDeps, beginDeparture, retryDeparture } from "@/lib/device/departure";
import { eraseAccountStorage, eraseDeletedAccountHere } from "@/lib/device/erase";
import { DEVICE_ACCOUNTS_KEY, hasPendingWork, pendingWork, touchAccount } from "@/lib/device/forget";
import { signOutHere, signOutNotice } from "@/lib/device/sign-out";
import { PENDING_WEIGH_INS_KEY } from "@/lib/health/weigh-in-client";
import { resolveFoodRef } from "@/lib/log-client";
import { deferredKey } from "@/lib/log/deferred-store";
import { PENDING_LOG_KEY } from "@/lib/log/pending";
import { addExtra, loadStore } from "@/lib/store";
import { accountDbName, allOps, appendOp, closeAllAccountDbs, deleteOp, putMeta } from "@/lib/sync/idb";
import { PENDING_TARGET_REVISIONS_KEY } from "@/lib/targets/client";
import { TRAINING_SESSIONS_KEY } from "@/lib/training/storage-key";
import { newPage } from "@/tests/helpers/new-page";
import { A, DATE, dbNames, op, resetBrowserStorage } from "./_harness";

const ids = ["1", "2", "3", "4", "5"].map((n) => `${n.repeat(8)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`);
const REF = "dddddddd-4444-4444-8444-444444444444";
const KEPT = ["expenditure", "health_daily", "proposals", "draft:d1", "pending_scans",
  "coach-action:x1", "coach:t1", "food-refs", "store"];
const leaveTo = async (next: string | null) => {
  __setDepartureDeps({ reload: () => {} }); await beginDeparture(); return newPage(next);
};

describe("leaving an account keeps its data and offline resources", () => {
  beforeEach(async () => { await newPage(null); resetBrowserStorage(true); rpc.mockReset(); });

  it("keeps DB, store, drafts, scans, caches, coach marks, and shell cache across accounts", async () => {
    const del = vi.fn(async () => true);
    vi.stubGlobal("caches", { keys: async () => ["hf-shell-v3"], delete: del });
    try {
      const a = bindAccount(ids[0]); touchAccount(ids[0], 1);
      for (const k of KEPT) writeAccountItem(a, k, "keep");
      await appendOp(a, op("o1")); await leaveTo(null);
      expect(KEPT.map((k) => localStorage.getItem(`smc:u:${ids[0]}:${k}`))).toEqual(KEPT.map(() => "keep"));
      expect([await dbNames(), del.mock.calls.length]).toEqual([expect.arrayContaining([accountDbName(ids[0])]), 0]);
    } finally { vi.unstubAllGlobals(); }
    for (let i = 0; i < 5; i += 1) {
      const h = bindAccount(ids[i]); touchAccount(ids[i], i);
      await appendOp(h, op(`p${i}`)); await deleteOp(h, `p${i}`); await leaveTo(null);
    }
    const names = await dbNames();
    for (const id of ids) expect(names).toContain(accountDbName(id));
    expect(JSON.parse(localStorage.getItem(DEVICE_ACCOUNTS_KEY)!)).toHaveLength(5);
  });

  it("keeps coach actions, label-typed meals, and resolved food refs across A → B → A", async () => {
    const a = bindAccount(ids[0]); touchAccount(ids[0], 1);
    const thread = { messages: [], actions: [{ action: { kind: "log" } as never, status: "applied" as const,
      token: { kind: "log", entryId: "e1" } as never, messageId: null }] };
    writeCache(a, "t1", thread); addExtra(DATE, { id: "x1", name: "Label meal", kcal: 400 } as never);
    rpc.mockResolvedValue({ data: REF, error: null });
    expect([await resolveFoodRef(7, undefined, a), await allOps(a)]).toEqual([REF, []]);
    await leaveTo(ids[1]); expect(loadStore().days[DATE]).toBeUndefined();
    const back = await leaveTo(ids[0]);
    expect(readCache(back!, "t1").actions).toEqual(thread.actions);
    expect(loadStore().days[DATE]?.extras?.map((e) => e.id)).toEqual(["x1"]);
    rpc.mockResolvedValue({ data: null, error: new Error("offline") });
    const failure = vi.fn();
    expect(await resolveFoodRef(7, failure, back!)).toBe(REF);
    expect(failure).not.toHaveBeenCalled();
  });

  it("counts unsent workouts and food picks still waiting, but nothing already sent or refused", async () => {
    const a = bindAccount(ids[0]); touchAccount(ids[0], 1);
    const entry = (over: object) => ({ start: null, base: {}, queue: [], conflicts: [], blocked: null, refresh: false, ...over });
    await putMeta(a, TRAINING_SESSIONS_KEY, [entry({ start: { id: "w1" } }), entry({ queue: [{ opId: "1" }, { opId: "2" }] }), entry({}), null]);
    await putMeta(a, deferredKey("e1"), { entryId: "e1" });
    await putMeta(a, deferredKey("e2"), { entryId: "e2", refused: { status: "invalid" } });
    // A tick on the shopping list that the server has is kept until the list on this phone shows it.
    writeAccountItem(a, "shopping-ticks", JSON.stringify([{ id: "soap", checked: true }, { id: "rice", checked: true, sent: true }]));
    await closeAllAccountDbs(); unbindAccount();
    expect(await pendingWork(ids[0])).toMatchObject({ ops: 0, workouts: 2, logRecords: 1, ticks: 1 });
    expect(await signOutNotice(ids[0])).toMatch(/^4 changes are not synced yet/);
  });

  it("counts pendingWork, reports unknown when unreadable, and skips missing DBs", async () => {
    const empty = await pendingWork(ids[3]);
    expect(empty).toMatchObject({ ops: 0, logRecords: 0, drafts: 0 });
    expect([hasPendingWork(empty), (await dbNames()).includes(accountDbName(ids[3]))]).toEqual([false, false]);
    const a = bindAccount(ids[0]); touchAccount(ids[0], 1);
    await appendOp(a, op("o1")); await putMeta(a, PENDING_LOG_KEY, [{ entryId: "e1" }]);
    await putMeta(a, PENDING_WEIGH_INS_KEY, [{ userId: ids[0] }]);
    await putMeta(a, PENDING_TARGET_REVISIONS_KEY, [{ ownerId: ids[0] }]);
    writeAccountItem(a, "draft:d1", "x");
    writeAccountItem(a, "pending_scans", JSON.stringify([{ gtin: "1" }, { gtin: "2" }]));
    await closeAllAccountDbs(); unbindAccount();
    const work = await pendingWork(ids[0]);
    expect(work).toMatchObject({ ops: 1, logRecords: 1, weighIns: 1, targetRevisions: 1, drafts: 1, scans: 2 });
    expect(hasPendingWork(work)).toBe(true);
    const real = indexedDB.open.bind(indexedDB);
    const spy = vi.spyOn(indexedDB, "open").mockImplementation((n, v) =>
      n === accountDbName(ids[0]) ? (() => { throw new Error("blocked"); })() : real(n, v));
    try { expect([await pendingWork(ids[0]), hasPendingWork("unknown")]).toEqual(["unknown", true]); }
    finally { spy.mockRestore(); }
  });
});

it("eraseAccountStorage removes only the deleted account's session and local keys", () => {
  const [id, other] = ["11111111-2222-3333-4444-555555555555", "99999999-8888-7777-6666-555555555555"];
  sessionStorage.setItem(`smc:u:${id}:feedback-draft`, "my colitis flared after lunch");
  sessionStorage.setItem(`smc:u:${other}:feedback-draft`, "other account's draft");
  localStorage.setItem(`smc:u:${id}:prefs`, "{}"); eraseAccountStorage(id);
  expect([sessionStorage.getItem(`smc:u:${id}:feedback-draft`),
    sessionStorage.getItem(`smc:u:${other}:feedback-draft`), localStorage.getItem(`smc:u:${id}:prefs`)])
    .toEqual([null, "other account's draft", null]);
});

describe("sign-out meal reminders (JA-008)", () => {
  const [clear, reload] = [vi.fn(), vi.fn()];
  const offline = { getSession: async () => ({ data: { session: null } }),
    signOut: vi.fn(async () => ({ error: new Error("Failed to fetch") })) };
  const resetDeps = (bridge: typeof window.jadasNative = { isNativeIOS: true, clearMealReminders: clear }, bind = true) => {
    __resetDeparture(); __resetBoot(); unbindAccount();
    __setDepartureDeps({ reload, quietMs: 0, settleMs: 50 }); window.jadasNative = bridge; if (bind) bindAccount(A);
  };
  beforeEach(() => resetDeps());
  afterEach(() => { __resetDeparture(); __resetBoot(); unbindAccount(); delete window.jadasNative; vi.clearAllMocks(); });

  it("clears reminders before reload on offline sign-out and account deletion", async () => {
    await signOutHere(offline, A);
    expect([clear.mock.calls.length, clear.mock.lastCall![0]]).toEqual([1, { request: "sign-out", account: "" }]);
    expect(clear.mock.invocationCallOrder[0]).toBeLessThan(reload.mock.invocationCallOrder[0]!);
    resetDeps(); await eraseDeletedAccountHere(offline, A); expect(clear).toHaveBeenCalledTimes(2);
  });

  it("keeps reminders on wrong-account session or offline loss, and handles faults/retries/missing bridge", async () => {
    const signOut = vi.fn(async () => ({ error: null }));
    await signOutHere({ signOut, getSession: async () => ({ data: { session: { user: { id: "someone-else" } } } }) }, A);
    expect([signOut.mock.calls.length, clear.mock.calls.length, reload.mock.calls.length]).toEqual([0, 0, 1]);
    resetDeps({ isNativeIOS: true, clearMealReminders: clear }, false);
    expect([applySessionAccount(null), applySessionAccount(A), applySessionAccount(A), applySessionAccount(null)])
      .toEqual(["signed-out", "bound", "bound", "departing"]);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2)); expect(clear).not.toHaveBeenCalled();

    resetDeps(); clear.mockImplementationOnce(() => { throw new Error("bridge"); });
    expect([await signOutHere(offline, A), reload.mock.calls.length]).toEqual(["leaving", 3]);
    clear.mockClear(); resetDeps();
    const fail = vi.fn(async () => {}).mockRejectedValueOnce(new Error("session_not_removed"));
    expect([await beginDeparture({ signOut: fail }), clear.mock.calls.length]).toEqual(["blocked", 0]);
    await retryDeparture(); expect(clear).toHaveBeenCalledTimes(1);
    for (const bridge of [undefined, { isNativeIOS: true }]) { resetDeps(bridge); expect(await signOutHere(offline, A)).toBe("leaving"); }
    expect(reload).toHaveBeenCalledTimes(6);
  });
});
