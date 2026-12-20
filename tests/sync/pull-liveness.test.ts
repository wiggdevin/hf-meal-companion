// @vitest-environment jsdom
// W026 (A080, A082), W096 (plan replay), W047a (SYNCED_EVENT), and E2E-2 (sync follow-up passes).
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeAccount, type AccountHandle } from "@/lib/device/account";
import { getDay } from "@/lib/store";
import {
  lastError, lastSyncAt, pullChanges, pushOutbox, resetSyncPasses, SYNCED_EVENT, syncedAnnouncements, syncOnce, targetsReadAt,
} from "@/lib/sync/client";
import { allOps, appendOp, getMeta, getRow, putRow, setCursor } from "@/lib/sync/idb";
import { enqueue, MAX_OPS_PER_PUSH } from "@/lib/sync/outbox";
import { PLAN_REPLAY_KEY, PLAN_REPLAY_VERSION } from "@/lib/sync/plan-replay";
import { SETTINGS_RECOVERY_KEY } from "@/lib/sync/settings-recovery";
import type { ChangeRow, OpResult, SyncOp } from "@/lib/sync/types";
import { EMPTY_FOODS, appliedOp, jsonRes, planChange, waterChange, waterOp } from "./_fixtures";
import { feedFetch, freshSync, syncFetch } from "./_harness";

const foodSpies = vi.hoisted(() => ({ loadAccountFoodSnapshot: vi.fn() }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: foodSpies.loadAccountFoodSnapshot }));

let h: AccountHandle;
const reset = async () => { h = await freshSync({ store: true }); resetSyncPasses(); };
const WATER = waterOp("2026-10-11", 4);
const waterAt = (d: string, c: number, base_rev: number) => waterOp(d, c, { base_rev, client_ts: "2026-12-08T08:00:00.000Z" });
const settle = () => new Promise((r) => setTimeout(r, 150));

beforeEach(async () => { await reset(); foodSpies.loadAccountFoodSnapshot.mockReset().mockResolvedValue(EMPTY_FOODS); });
afterEach(() => { vi.restoreAllMocks(); });

describe("post-pull liveness, targetsReadAt & settings recovery (W026 A080, A082)", () => {
  const feed = (pages: boolean[], push = 200) => {
    let seq = 0;
    return (async (url: string) => url.startsWith("/api/sync/changes")
      ? jsonRes({ changes: [], next_cursor: ++seq, has_more: pages[Math.min(seq - 1, pages.length - 1)] })
      : new Response("{}", { status: push })) as unknown as typeof fetch;
  };
  it("still pushes outbox, stamps sync, and reports failed food projection", async () => {
    foodSpies.loadAccountFoodSnapshot.mockRejectedValue(new Error("permission denied for food_refs"));
    await enqueue(h, WATER, 1_000); const pushed: SyncOp[] = [];
    const fetchFn = syncFetch(
      () => jsonRes({ changes: [waterChange(1, "2026-10-10", 2, { op: "create", rev: 1 })], next_cursor: 1, has_more: false }),
      (ops) => { pushed.push(...ops); return ops.map((o) => appliedOp(o.op_id, 2, 2)); }, "2026-10-11T08:00:01.000Z");
    const { pull, push } = await syncOnce(h, { fetchFn });
    expect([pull.applied, pull.cursor, push.applied, push.failed]).toEqual([1, 1, 1, false]);
    expect(pull.projectionError).toMatch(/permission denied/);
    expect([pushed.map((o) => o.op_id), await allOps(h)]).toEqual([[WATER.op_id], []]);
    expect(await getRow(h, "water_log", "2026-10-10")).toMatchObject({ cups: 2 });
    await expect(lastSyncAt(h)).resolves.toEqual(expect.any(String));
    await expect(lastError(h)).resolves.toMatch(/permission denied/);
  });
  it("marks targetsReadAt only after a whole pull, healthy target read, and despite food/push failure", async () => {
    const paged = feed([true, false]);
    await syncOnce(h, { fetchFn: paged, maxPages: 1 });
    await expect(lastSyncAt(h)).resolves.toEqual(expect.any(String)); await expect(targetsReadAt(h)).resolves.toBeNull();
    const before = syncedAnnouncements();
    await syncOnce(h, { fetchFn: paged, maxPages: 1 });
    await expect(targetsReadAt(h)).resolves.toEqual(expect.any(String));
    expect(syncedAnnouncements()).toBe(before + 1);
    await syncOnce(h, { fetchFn: paged, maxPages: 1 }); expect(syncedAnnouncements()).toBe(before + 1);

    await reset();
    const mirror = await import("@/lib/sync/idb");
    const read = vi.spyOn(mirror, "allRows").mockRejectedValue(new Error("mirror unreadable"));
    expect((await syncOnce(h, { fetchFn: feed([false]) })).pull.projectionError).toMatch(/mirror unreadable/);
    await expect(targetsReadAt(h)).resolves.toBeNull(); read.mockRestore();
    await syncOnce(h, { fetchFn: feed([false]) }); await expect(targetsReadAt(h)).resolves.toEqual(expect.any(String));

    await reset(); foodSpies.loadAccountFoodSnapshot.mockRejectedValue(new Error("permission denied for food_refs"));
    await enqueue(h, WATER, 1_000); await syncOnce(h, { fetchFn: feed([false], 503) });
    await expect(lastSyncAt(h)).resolves.toBeNull(); await expect(targetsReadAt(h)).resolves.toEqual(expect.any(String));
  });
  it("resumes settings recovery replay across passes and releases the held op", async () => {
    const [SETTINGS, n] = [{ time_zone: "America/Los_Angeles", height_cm: 170 }, 6];
    await setCursor(h, n);
    await enqueue(h, { op_id: crypto.randomUUID(), entity: "user_settings", entity_id: "settings", kind: "update",
      base_rev: 3, client_ts: "2026-10-11T09:00:00.000Z", payload: { ...SETTINGS, time_zone: "Europe/Lisbon" } }, 1_000);
    const sinces: number[] = [];
    const change = (seq: number): ChangeRow => (seq === 2 || seq === n - 1)
      ? { seq, entity: "user_settings", entity_key: "settings", rev: seq, op: "update",
        at: "2026-10-11T08:00:00.000Z", current: { ...SETTINGS, height_cm: 160 + seq, rev: seq } }
      : waterChange(seq, `2026-09-${String(seq).padStart(2, "0")}`, 1, { op: "create", rev: 1, at: "2026-10-11T08:00:00.000Z" });
    const fetchFn = (async (url: string) => {
      const since = Number(new URL(url, "https://app.test").searchParams.get("since")); sinces.push(since);
      const seq = since + 1;
      return jsonRes({ changes: seq <= n ? [change(seq)] : [], next_cursor: Math.min(seq, n), has_more: seq < n });
    }) as unknown as typeof fetch;
    for (const hasMore of [true, true, false]) expect(await pullChanges(h, undefined, { fetchFn, maxPages: 2 })).toMatchObject({ hasMore });
    expect(sinces).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await getRow(h, "user_settings", "settings")).toMatchObject({ time_zone: "Europe/Lisbon" });
    await expect(getMeta(h, SETTINGS_RECOVERY_KEY)).resolves.toBeUndefined();
    const sent: SyncOp[] = [];
    await pushOutbox(h, { fetchFn: syncFetch(() => jsonRes({}), (ops) => {
      sent.push(...ops); return ops.map((o) => appliedOp(o.op_id, n, n + 1));
    }, "2026-10-11T09:00:01.000Z") });
    expect(sent.map((o) => [o.entity, o.base_rev])).toEqual([["user_settings", n - 1]]);
  });
});

describe("plan day replay (W096) & SYNCED_EVENT (W047 a)", () => {
  it("replays newest plan_days once, resumes across passes, skips newer/queued days, ignores fresh phones", async () => {
    const [dayA, dayB] = ["2026-10-01", "2026-10-02"];
    const log = [planChange(1, dayA, 1, "first"), planChange(2, dayA, 2, "second"), planChange(3, dayB, 1, "other day")];
    await setCursor(h, 3); const server = feedFetch(log);
    await pullChanges(h, undefined, { fetchFn: server.fetchFn });
    expect([getDay(dayA)?.notes, getDay(dayB)?.notes, server.reads]).toEqual([{ "meal-1": "second" }, { "meal-1": "other day" }, [3, 0]]);
    expect(await getMeta(h, PLAN_REPLAY_KEY)).toEqual({ version: PLAN_REPLAY_VERSION, done: true });
    await pullChanges(h, undefined, { fetchFn: server.fetchFn }); expect(server.reads).toEqual([3, 0, 3]);
    await reset(); await setCursor(h, 3); const paged = feedFetch(log, 1);
    await pullChanges(h, undefined, { fetchFn: paged.fetchFn, maxPages: 2 });
    expect(await getMeta(h, PLAN_REPLAY_KEY)).toMatchObject({ done: false, cursor: 1, through: 3 });
    await pullChanges(h, undefined, { fetchFn: paged.fetchFn, maxPages: 10 });
    expect(paged.reads).toEqual([3, 0, 3, 1, 2]); expect(await getMeta(h, PLAN_REPLAY_KEY)).toMatchObject({ done: true });
    await reset(); await setCursor(h, 3);
    await putRow(h, "plan_days", dayA, { ...planChange(9, dayA, 5, "newer").current });
    await appendOp(h, { op_id: "op-b", entity: "plan_days", entity_id: dayB, kind: "update",
      base_rev: 1, payload: { slot_notes: { "meal-1": "mine" } }, client_ts: "2026-10-02T08:00:00Z" });
    await pullChanges(h, undefined, { fetchFn: feedFetch(log).fetchFn });
    expect([getDay(dayA)?.notes, getDay(dayB)?.notes, await getMeta(h, "pull_holds")]).toEqual([undefined, undefined, undefined]);
    await reset(); const empty = feedFetch(log); await pullChanges(h, undefined, { fetchFn: empty.fetchFn });
    expect([empty.reads, await getMeta(h, PLAN_REPLAY_KEY)]).toEqual([[0], { version: PLAN_REPLAY_VERSION, done: true }]);
  });
  it("announces first pass, pulls, food changes, pushes, error flips, and partial-page failures only", async () => {
    const snap = (status: "eats" | "avoid", rev: number) => ({
      foods: [{ id: "f1", name: "Greek yogurt", per_100g: { protein: 10, carbohydrate: 4, fat_total: 0.4 }, rev: 1 }],
      prefs: [{ food_ref_id: "r1", status, rev }], refs: [{ id: "r1", user_food_id: "f1" }],
    });
    let [events, seq, reachable] = [0, 0, true]; let feed: ChangeRow[] = []; let failAfter: number | null = null; let reqs: string[] = [];
    const count = () => { events += 1; }; window.addEventListener(SYNCED_EVENT, count);
    foodSpies.loadAccountFoodSnapshot.mockResolvedValue(snap("eats", 1));
    const inner = syncFetch(() => {
      let hasMore = false;
      if (failAfter !== null) { if (failAfter === 0) throw new TypeError("Failed to fetch"); failAfter -= 1; hasMore = true; }
      const changes = feed; feed = [];
      return jsonRes({ changes, next_cursor: changes.at(-1)?.seq ?? seq, has_more: hasMore });
    }, (ops) => ops.map((o) => appliedOp(o.op_id, 2, ++seq)), "2026-10-17T08:00:01.000Z");
    const fetchFn = (async (url: string, init?: RequestInit) => {
      reqs.push(`${init?.method ?? "GET"} ${url.split("?")[0]}`);
      if (!reachable) throw new TypeError("Failed to fetch"); return inner(url, init);
    }) as unknown as typeof fetch;
    const pass = async () => {
      reqs = []; const b = events;
      await syncOnce(h, { fetchFn }).catch(() => undefined);
      return { events: events - b, reqs };
    };
    const pushW = (d: string, c: number) => waterChange(++seq, d, c, { op: "create", rev: 1, current: { local_date: d, cups: c, rev: 1 } });
    try {
      expect(await pass()).toEqual({ events: 1, reqs: ["GET /api/sync/changes"] });
      expect(await pass()).toEqual({ events: 0, reqs: ["GET /api/sync/changes"] });
      feed = [pushW("2026-10-16", 2)]; expect([(await pass()).events, (await pass()).events]).toEqual([1, 0]);
      foodSpies.loadAccountFoodSnapshot.mockResolvedValue(snap("avoid", 2));
      expect([(await pass()).events, (await pass()).events]).toEqual([1, 0]);
      await enqueue(h, waterOp("2026-10-17", 4, { client_ts: "2026-10-17T08:00:00.000Z" }), 1_000);
      expect(await pass()).toEqual({ events: 1, reqs: ["GET /api/sync/changes", "POST /api/sync/ops"] });
      expect((await pass()).events).toBe(0);
      for (const ok of [false, true]) { reachable = ok; expect([(await pass()).events, (await pass()).events]).toEqual([1, 0]); }
      reachable = false; await pass(); reachable = true; failAfter = 1; feed = [pushW("2026-10-15", 3)];
      expect((await pass()).events).toBe(1);
    } finally { window.removeEventListener(SYNCED_EVENT, count); }
  });
});

describe("follow-up passes for due ops (E2E-2)", () => {
  let pushes: SyncOp[][] = []; let seq = 0; let hold: Promise<void> | null = null;
  let answer: (op: SyncOp) => "applied" | "error" | "gone" | "rejected" = () => "applied";
  const fetchFn = syncFetch(() => jsonRes({ changes: [], next_cursor: seq, has_more: false }), async (ops) => {
    pushes.push(ops); if (pushes.length === 1 && hold) await hold;
    return ops.map((o): OpResult => {
      const status = answer(o);
      if (status === "error") return { op_id: o.op_id, status, message: "refused" };
      if (status === "rejected") return { op_id: o.op_id, status, user_id: h.userId, name_norm: String(o.payload.name_norm),
        current_status: "avoid", current_rev: 1_000 } as unknown as OpResult;
      return { op_id: o.op_id, status, rev: (o.base_rev ?? 0) + 1, seq: ++seq };
    });
  }, "2026-12-08T08:00:01.000Z");
  beforeEach(() => { pushes = []; answer = () => "applied"; hold = null; seq = 0; });

  it("sends a queued Undo and an op queued mid-push with no further trigger", async () => {
    const [tick, undo] = [waterAt("2026-12-08", 1, 1), waterAt("2026-12-08", 0, 2)];
    await enqueue(h, tick); await enqueue(h, undo); await syncOnce(h, { fetchFn });
    expect(pushes[0].map((o) => o.op_id)).toEqual([tick.op_id]);
    await vi.waitFor(() => expect(pushes).toHaveLength(2));
    expect(pushes[1].map((o) => o.op_id)).toEqual([undo.op_id]);
    await settle(); expect([pushes.length, await allOps(h)]).toEqual([2, []]);

    pushes = []; let release!: () => void; hold = new Promise<void>((r) => { release = r; });
    await enqueue(h, waterAt("2026-12-08", 1, 1)); const pass = syncOnce(h, { fetchFn });
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    const later = waterAt("2026-12-08", 0, 2); await enqueue(h, later); release(); await pass;
    await vi.waitFor(() => expect(pushes).toHaveLength(2));
    expect([pushes[1].map((o) => o.op_id), await allOps(h)]).toEqual([[later.op_id], []]);
  });
  it("does not loop on error, stops after one gone follow-up, and backs off on 503", async () => {
    answer = (o) => (o.entity_id === "2026-12-07" ? "error" : "applied");
    await enqueue(h, waterAt("2026-12-07", 3, 1)); await enqueue(h, waterAt("2026-12-08", 1, 1));
    await syncOnce(h, { fetchFn }); await settle();
    expect(pushes).toHaveLength(1); expect((await allOps(h))[0].next_attempt_at).toBeGreaterThan(Date.now());
    await reset(); pushes = []; answer = (o) => (o.entity_id === "2026-12-07" ? "gone" : "applied");
    await enqueue(h, waterAt("2026-12-07", 3, 1)); await enqueue(h, waterAt("2026-12-08", 1, 1));
    await syncOnce(h, { fetchFn }); await settle();
    expect([pushes.length, pushes[1].map((o) => o.entity_id)]).toEqual([2, ["2026-12-07"]]);
    await reset(); pushes = [];
    const refusing = (async (url: string) => url.startsWith("/api/sync/changes")
      ? jsonRes({ changes: [], next_cursor: 0, has_more: false }) : (pushes.push([]), jsonRes({}, 503))) as unknown as typeof fetch;
    await enqueue(h, waterAt("2026-12-08", 1, 1)); await enqueue(h, waterAt("2026-12-08", 0, 2));
    await syncOnce(h, { fetchFn: refusing }); await settle(); expect(pushes).toHaveLength(1);
  });
  it("counts terminal rejections as progress and starts no follow-up once the account is leaving", async () => {
    answer = () => "rejected";
    for (let i = 0; i < MAX_OPS_PER_PUSH + 1; i += 1) {
      await appendOp(h, { op_id: crypto.randomUUID(), entity: "food_membership", entity_id: `food-${i}`, kind: "update",
        base_rev: null, payload: { name_norm: `food ${i}`, status: "eats", rev: 1 }, client_ts: "2026-12-08T08:00:00.000Z" },
      Date.now());
    }
    await syncOnce(h, { fetchFn }); expect(pushes[0]).toHaveLength(MAX_OPS_PER_PUSH);
    await vi.waitFor(() => expect(pushes).toHaveLength(2)); expect(pushes[1]).toHaveLength(1);
    await settle(); expect([pushes.length, await allOps(h)]).toEqual([2, []]);
    await reset(); pushes = []; answer = () => "applied";
    let release!: () => void; hold = new Promise<void>((r) => { release = r; });
    await enqueue(h, waterAt("2026-12-08", 1, 1)); await enqueue(h, waterAt("2026-12-08", 0, 2));
    const pass = syncOnce(h, { fetchFn }); await vi.waitFor(() => expect(pushes).toHaveLength(1));
    closeAccount(); release(); await pass.catch(() => undefined); await settle(); expect(pushes).toHaveLength(1);
  });
});
