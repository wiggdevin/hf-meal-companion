/** Fast logging (2026-11-21): re-log batch planning, execution, replays, account checks, and Undo guards. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoggedFood } from "@/lib/types";
import { EGG, RICE, entry, item } from "./relog-fixtures";

const s = vi.hoisted(() => ({
  days: {} as Record<string, { extras: LoggedFood[] }>, account: { userId: "u1", epoch: 1 }, live: true,
  storage: new Map<string, string>(), tombstones: new Set<string>(), rows: new Map<string, { deleted_at: string | null } | Error>(),
  server: new Map<string, { rev: number; date: string | null } | "gone" | "unreadable">(),
}));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => s.account, currentAccountOrNull: () => s.account,
  isCurrent: (h: { userId: string; epoch: number }) => s.live && h.userId === s.account.userId && h.epoch === s.account.epoch,
}));
vi.mock("@/lib/device/account-storage", () => ({
  readAccountItem: (h: { userId: string }, k: string) => s.storage.get(`${h.userId}:${k}`) ?? null,
  writeAccountItem: (h: { userId: string }, k: string, v: string) => (s.storage.set(`${h.userId}:${k}`, v), true),
}));
vi.mock("@/lib/sync/idb", () => ({ allOps: async () => [], getRow: async (_h: unknown, _e: string, id: string) => {
  const row = s.rows.get(id); if (row instanceof Error) throw row;
  return row ?? (Object.values(s.days).some((day) => day.extras.some((e) => e.id === id)) ? { deleted_at: null } : undefined);
} }));
vi.mock("@/lib/store", () => ({ getDay: (d: string) => s.days[d], loadStore: () => ({ days: s.days }) }));
vi.mock("@/lib/log-commit-client", () => ({ commitLogEntry: vi.fn(),
  committedEntry: (d: string, fb: LoggedFood) => s.days[d]?.extras.find((e) => e.id === fb.id) ?? fb }));
vi.mock("@/lib/log/delete-entry", () => ({
  forgetLoggedEntry: vi.fn(), isDeleted: async (_h: unknown, id: string) => s.tombstones.has(id),
  readServerEntry: async (_h: unknown, id: string) => {
    const hit = s.server.get(id);
    if (hit) return hit;
    for (const [date, day] of Object.entries(s.days)) {
      const c = day.extras.find((e) => e.id === id);
      if (c) return typeof c.rev === "number" ? { rev: c.rev, date } : "unreadable";
    }
    return "gone";
  },
}));
import {
  ALREADY, CHANGED, OTHER_ACCOUNT, TOMBSTONED, UNDO_FAILED, batchMessage, canRetry, canUndo, failedReasons,
  planRelog, runRelog, undoRelog, type RelogBatch,
} from "@/lib/log/relog-batch";

type Req = { entry_id: string; eaten_at: string; tz: string; local_date: string; slot: string; items: { id: string }[] };
type Opts = { optimistic: { date: string; entry: LoggedFood }; account: unknown };
const eggs = entry("eggs", "2026-11-20T08:00:00Z", [item(EGG, 150)]);
const bowl = entry("bowl", "2026-11-20T13:00:00Z", [item(EGG, 50), item(RICE, 200, 2)], { name: "Rice bowl" });
const toast = entry("toast", "2026-11-20T09:00:00Z", [item(RICE, 40)], { name: "Toast" });
const AT = new Date("2026-11-21T12:00:00Z"), KEY = "same-as-yesterday:2026-11-21:meal-1", DAY = "2026-11-21";
const committer = (ans: (r: Req) => Record<string, unknown> | Error) => vi.fn(async (req: Req, opts: Opts) => {
  const out = ans(req);
  if (out instanceof Error) throw out;
  if (["ok", "queued", "accepted", "conflict"].includes(String(out.status))) {
    (s.days[opts.optimistic.date] ??= { extras: [] }).extras.push({ ...opts.optimistic.entry, rev: out.status === "ok" ? 3 : undefined });
  }
  return out;
});
const forgetting = () => vi.fn(async (d: string, id: string) => { s.days[d].extras = s.days[d].extras.filter((e) => e.id !== id); });
const plan = (es: LoggedFood[], o: Partial<Parameters<typeof planRelog>[1]> = {}) => planRelog(es, { at: AT, tz: "UTC", ...o });
const go = async (es: LoggedFood[], ans: (r: Req) => Record<string, unknown> | Error = () => ({ status: "ok" }),
  o: Partial<Parameters<typeof planRelog>[1]> = {}) => {
  const commit = committer(ans);
  return { commit, done: await runRelog(await plan(es, o), { commit: commit as never }) };
};
const idsOf = (b: RelogBatch) => b.receipts.map((r) => [r.entryId, ...r.itemIds]);
const st = (b: RelogBatch) => b.receipts.map((r) => r.state);
beforeEach(() => {
  s.days = {}; s.account = { userId: "u1", epoch: 1 }; s.live = true;
  s.storage.clear(); s.tombstones.clear(); s.server.clear(); s.rows.clear();
});

describe("planRelog & runRelog", () => {
  it("freezes metadata, derives zone date, keeps durable ids, and sends batch payload", async () => {
    const z = await plan([eggs, bowl], { tz: "Pacific/Auckland", slot: "meal-2" });
    const a = await plan([eggs, bowl], { durableKey: KEY });
    const b = await plan([eggs, bowl], { at: new Date(AT.getTime() + 60_000), durableKey: KEY });
    expect([z, z.receipts.map((r) => r.date), st(z), z.receipts[1].itemIds.length, b.opId, idsOf(b)]).toEqual([
      expect.objectContaining({ at: AT.toISOString(), tz: "Pacific/Auckland", slot: "meal-2", account: { userId: "u1", epoch: 1 } }),
      ["2026-11-22", "2026-11-22"], ["pending", "pending"], 2, a.opId, idsOf(a)]);
    s.account = { userId: "u2", epoch: 2 };
    expect([(await plan([eggs], { durableKey: KEY })).receipts[0].entryId !== a.receipts[0].entryId,
      (await plan([eggs])).receipts[0].entryId !== a.receipts[0].entryId]).toEqual([true, true]);
    s.account = { userId: "u1", epoch: 1 };
    const batch = await plan([eggs, bowl], { slot: "meal-4" }), commit = committer(() => ({ status: "ok" }));
    const done = await runRelog(batch, { commit: commit as never });
    expect([commit.mock.calls.map(([r]) => [r.eaten_at, r.tz, r.slot, r.entry_id]), commit.mock.calls[0][1].account,
      done.receipts.map((r) => [r.state, r.rev]), batchMessage(done)]).toEqual([
      batch.receipts.map((r) => [AT.toISOString(), "UTC", "meal-4", r.entryId]), batch.account,
      [["done", 3], ["done", 3]], "Logged Eggs, Rice bowl."]);
  });

  it("logs again under new ids once the durable entry was deleted, on this phone or another", async () => {
    const first = (await go([eggs, toast], () => ({ status: "queued" }), { durableKey: KEY })).done;
    const [eggsId, toastId] = first.receipts.map((r) => r.entryId);
    s.days[DAY].extras = s.days[DAY].extras.filter((e) => e.id !== eggsId);
    const again = await go([eggs, toast], () => ({ status: "queued" }), { durableKey: KEY });
    expect([st(again.done), again.commit.mock.calls.length, again.done.receipts[1].entryId]).toEqual([["done", "replayed"], 1, toastId]);
    expect(again.done.receipts[0].entryId).not.toBe(eggsId);
    expect(s.days[DAY].extras.map((e) => e.id).sort()).toEqual([toastId, again.done.receipts[0].entryId].sort());
    s.days = {}; s.account = { userId: "u2", epoch: 2 };
    const other = await plan([eggs], { durableKey: KEY });
    expect(other.receipts[0].generation).toBe(0);
  });
  it.each([
    ["a live row", { deleted_at: null }, true, true], ["a row that cannot be read", new Error("blocked"), true, true],
    ["no row, never logged here", undefined, false, true], ["a deleted row, logged on another phone", { deleted_at: "x" }, false, false],
  ])("with no card and %s, keeps or changes the id", async (_name, row, loggedHere, same) => {
    const first = loggedHere ? (await go([eggs], () => ({ status: "queued" }), { durableKey: KEY })).done : await plan([eggs], { durableKey: KEY });
    const id = first.receipts[0].entryId;
    s.days = {}; if (row) s.rows.set(id, row);
    expect((await plan([eggs], { durableKey: KEY })).receipts[0].entryId === id).toBe(same);
  });
  it("continues past refusals/throws, lists reasons, and retries only failed entries", async () => {
    let refuse = true;
    const { commit, done: first } = await go([eggs, bowl, toast], (r) =>
      refuse && r.items.length === 2 ? { status: "refused", reason: "x", message: "No." } : { status: "ok" });
    refuse = false; commit.mockClear();
    const second = await runRelog(first, { commit: commit as never });
    expect([st(first), first.receipts[1].message, batchMessage(first), canRetry(first) && canUndo(first),
      commit.mock.calls.length, commit.mock.calls[0][0], commit.mock.calls[0][0].items.map((i) => i.id),
      st(second), canRetry(second)]).toEqual([["done", "failed", "done"], "The server would not take that one. Try again.",
      "Logged Eggs, Toast. Rice bowl did not log.", true, 1,
      expect.objectContaining({ entry_id: first.receipts[1].entryId, eaten_at: AT.toISOString() }),
      first.receipts[1].itemIds, ["done", "done", "done"], false]);
    const mixed = (await go([bowl, eggs], (r) =>
      r.items.length === 2 ? { status: "refused", reason: "x", message: "No." } : new Error("network"))).done;
    const thrown = (await go([bowl, eggs], (r) => (r.items.length === 2 ? new Error("network") : { status: "ok" }))).done;
    expect([failedReasons(mixed), st(thrown)]).toEqual([[
      { name: "Rice bowl", message: "The server would not take that one. Try again." },
      { name: "Eggs", message: "That did not log. Try again." }], ["failed", "done"]]);
  });

  it("replays local, moved-day, server-replayed, and owned_elsewhere entries without Undo", async () => {
    const first = (await go([eggs], undefined, { durableKey: KEY })).done;
    const again = await go([eggs], undefined, { durableKey: KEY });
    expect([again.commit.mock.calls.length, again.done.receipts[0].state, again.done.receipts[0].rev, canUndo(again.done),
      batchMessage(again.done), s.days[DAY].extras.length]).toEqual([0, "replayed", undefined, false, ALREADY, 1]);
    s.days["2026-11-19"] = { extras: [{ ...s.days[DAY].extras.pop()!, rev: 5 }] };
    const moved = await go([eggs], undefined, { durableKey: KEY });
    const srv = (await go([eggs], () => ({ status: "ok", replayed: true }))).done;
    const owned = await runRelog(await plan([eggs]), { commit: vi.fn(async (r: Req, o: Opts) => {
      s.days[r.local_date] = { extras: [{ ...o.optimistic.entry }] };
      return { status: "owned_elsewhere" };
    }) as never });
    expect([moved.commit.mock.calls.length, first.receipts[0].state, moved.done.receipts[0],
      srv.receipts[0].state, canUndo(srv), owned.receipts[0].state, canUndo(owned)])
      .toEqual([0, "done", expect.objectContaining({ state: "replayed", date: "2026-11-19" }), "replayed", false, "replayed", false]);
  });

  it("stops on account change and aggregates warnings and nutritionUnchecked", async () => {
    let n = 0, i = 0;
    const mid = await go([eggs, bowl, toast], () => (++n === 1 ? (s.live = false) : null, { status: "ok" }));
    const never = committer(() => ({ status: "ok" }));
    const blocked = await runRelog(await plan([eggs]), { commit: never as never });
    s.live = true;
    const flag = { status: "ok", flagged: [{ path: "items.0", message: "blocked:gluten" }] };
    const answers = [flag, { status: "ok", nutrition_unchecked: true }, flag, { status: "ok" }];
    const agg = (await go([eggs, bowl, toast, eggs], () => answers[i++])).done;
    expect([mid.commit.mock.calls.length, st(mid.done), mid.done.note, never.mock.calls.length, blocked.note,
      batchMessage(blocked), agg.warnings.length, agg.warnings[0], agg.nutritionUnchecked]).toEqual([
      1, ["done", "pending", "pending"], OTHER_ACCOUNT, 0, OTHER_ACCOUNT, OTHER_ACCOUNT,
      1, expect.stringMatching(/off-plan/), true]);
  });
});

describe("undoRelog", () => {
  it("pins deletes, retries failed Undo, skips hand-deleted cards, and advances durable generations", async () => {
    const batch = (await go([eggs, bowl])).done, forget = forgetting();
    const undone = await undoRelog(batch, { forget: forget as never });
    const b2 = (await go([eggs, bowl])).done, f2 = forgetting().mockRejectedValueOnce(new Error("idb"));
    const u1 = await undoRelog(b2, { forget: f2 as never }), u2 = await undoRelog(u1, { forget: f2 as never });
    const b3 = (await go([eggs])).done, f3 = forgetting();
    s.days[DAY].extras = [];
    const u3 = await undoRelog(b3, { forget: f3 as never });
    expect([forget.mock.calls, canUndo(undone), batchMessage(undone), u1.note, canUndo(u1), u2.note, canUndo(u2),
      s.days[DAY].extras.length, canUndo(u3), f3.mock.calls.length]).toEqual([
      batch.receipts.map((r) => [r.date, r.entryId, batch.account, { expectRev: r.rev }]),
      false, "Undone.", UNDO_FAILED, true, undefined, false, 0, false, 0]);

    const { commit, done: first } = await go([eggs, toast], undefined, { durableKey: KEY });
    expect(batchMessage(await undoRelog(first, { forget: forgetting() as never }))).toBe("Undone.");
    const next = await plan([eggs, toast], { durableKey: KEY });
    commit.mockClear();
    expect([next.opId !== first.opId, first.receipts.some((r) => next.receipts.map((x) => x.entryId).includes(r.entryId)),
      canUndo(await runRelog(next, { commit: commit as never })), commit.mock.calls.length]).toEqual([true, false, true, 2]);
    s.account = { userId: "u2", epoch: 2 };
    expect((await plan([eggs], { durableKey: KEY })).receipts[0].generation).toBe(0);

    s.account = { userId: "u1", epoch: 1 }; s.storage.clear(); s.days = {};
    const fTomb = (await go([eggs, toast], undefined, { durableKey: KEY })).done, toastId = fTomb.receipts[1].entryId;
    s.days[DAY].extras = s.days[DAY].extras.filter((e) => e.id !== toastId);
    const replay = await runRelog(await plan([eggs, toast], { durableKey: KEY }),
      { commit: vi.fn(async () => ({ status: "discarded" })) as never });
    const after = await plan([eggs, toast], { durableKey: KEY });
    s.storage.clear();
    const a = await plan([eggs], { durableKey: KEY });
    s.tombstones.add(a.receipts[0].entryId);
    const b = await plan([eggs], { durableKey: KEY });
    expect([st(replay), replay.receipts[1].message, after.receipts[0].entryId, after.receipts[1].entryId !== toastId,
      b.receipts[0].entryId !== a.receipts[0].entryId, b.receipts[0].generation]).toEqual([
      ["replayed", "skipped"], TOMBSTONED, fTomb.receipts[0].entryId, true, true, 1]);
  });

  it.each([
    ["local rev moved", () => { s.days[DAY].extras[1] = { ...s.days[DAY].extras[1], rev: 4 }; }, CHANGED, "ok"],
    ["queued content changed", () => { const c = s.days[DAY].extras[0];
      s.days[DAY].extras[0] = { ...c, items: c.items?.map((i) => ({ ...i, grams: 300 })) }; }, CHANGED, "queued"],
    ["account changed", () => { s.live = false; }, OTHER_ACCOUNT, "ok"],
    ["server rev moved", (b: RelogBatch) => { s.server.set(b.receipts[0].entryId, { rev: 7, date: DAY }); }, CHANGED, "ok"],
    ["server day moved", (b: RelogBatch) => { s.server.set(b.receipts[0].entryId, { rev: 3, date: "2026-11-18" }); }, CHANGED, "ok"],
    ["local day moved", () => { s.days["2026-11-18"] = { extras: [s.days[DAY].extras.pop()!] }; }, CHANGED, "ok"],
    ["server unreadable", (b: RelogBatch) => { s.server.set(b.receipts[0].entryId, "unreadable"); }, UNDO_FAILED, "ok"],
  ])("refuses Undo when %s", async (_l, mutate, note, status) => {
    const batch = (await go(status === "queued" ? [eggs] : [eggs, bowl], () => ({ status }))).done;
    mutate(batch);
    const forget = forgetting(), out = await undoRelog(batch, { forget: forget as never });
    expect([forget.mock.calls.length, out.note, canUndo(out)]).toEqual([0, note, true]);
  });
});
