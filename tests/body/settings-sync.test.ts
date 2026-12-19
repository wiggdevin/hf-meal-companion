import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allOps, getRow, putRow, setCursor } from "@/lib/sync/idb";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { mutateUserSettings, pendingCount, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { readSettingsBaseline } from "@/lib/sync/settings";
import { saveBodyProfile } from "@/lib/body-profile-client";
import { addCups, setGoal } from "@/lib/water-client";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";
import { jsonRes } from "./_fixtures";
import {
  applyThenDropFetch, casServer, enqueueLegacy, FRESH_SETTINGS, gatedServerFetch, seededServer,
  serverFetch, settingsChange, settingsPage, type CasServer, type ServerRow,
} from "./cas-server-fixture";

vi.mock("@/lib/sync/food-refs", () => ({
  loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }),
}));
const seam = vi.hoisted(() => ({ between: null as null | (() => Promise<void>) }));
vi.mock("@/lib/sync/idb", async (orig) => {
  const actual = await orig<typeof import("@/lib/sync/idb")>();
  return { ...actual, allOps: async (handle: AccountHandle) => {
    const list = await actual.allOps(handle);
    const once = seam.between;
    seam.between = null;
    if (once) await once();
    return list;
  } };
});

let h: AccountHandle;
const BASE_ROW = { rev: 4, water_goal_cups: 8, water_goal_cups_training: 8, water_goal_cups_rest: 7, training_kcal: 2400 };
const LEGACY_PAYLOAD = { ...BASE_ROW, water_goal_cups_training: 10, protein_g: 110 };
const ops = () => allOps(h);
const mirror = () => getRow(h, "user_settings", USER_SETTINGS_KEY);
const count = () => pendingCount(h);
const push = (fetchFn: typeof fetch) => pushOutbox(h, { fetchFn });
const pull = (fetchFn: typeof fetch, since?: number, extra = {}) => pullChanges(h, since, { fetchFn, ...extra });
const goal10 = () => setGoal(10, "training-10");
const height165 = () => saveBodyProfile({ height_cm: 165 });
const reset = async () => { seam.between = null; globalThis.indexedDB = new IDBFactory(); h = await resetTestAccount(); };
const expectClean = async (server: CasServer, row: ServerRow) => {
  expect(server.row()).toMatchObject(row);
  await expect(count()).resolves.toBe(0);
};
const expectOnlyOp = async (base_rev: number, payload?: ServerRow) => {
  const [op, ...rest] = await ops();
  expect(rest).toHaveLength(0);
  expect(op.base_rev).toBe(base_rev);
  if (payload) expect(op.payload).toMatchObject(payload);
  return op;
};
const withFakeDate = async (fn: (clock: ReturnType<typeof vi.useFakeTimers>) => Promise<void>) => {
  const clock = vi.useFakeTimers({ toFake: ["Date"] });
  try { await fn(clock); } finally { clock.useRealTimers(); }
};

beforeEach(reset);

describe("one atomic settings row", () => {
  beforeEach(async () => { await putRow(h, "user_settings", USER_SETTINGS_KEY, BASE_ROW); });

  it("keeps the water goal and body profile when a save races setGoal", async () => {
    const { server, fetchFn } = await seededServer(h);
    await Promise.all([height165(), goal10()]);
    expect(await mirror()).toMatchObject({ height_cm: 165, water_goal_cups_training: 10 });
    await expectOnlyOp(4, { height_cm: 165, water_goal_cups_training: 10 });
    expect(await push(fetchFn)).toMatchObject({ applied: 1, conflicts: 0, failed: false });
    expect(server.row()).toMatchObject({ height_cm: 165, water_goal_cups_training: 10, training_kcal: 2400, rev: 5 });
  });

  it("keeps local goal and save on concurrent pull, and rolls back on late write failure", async () => {
    const row4 = { ...BASE_ROW, height_cm: 160 };
    await putRow(h, "user_settings", USER_SETTINGS_KEY, row4);
    await goal10();
    await Promise.all([saveBodyProfile({ body_fat_pct: 25 }), pull(settingsPage(row4), 0)]);
    expect(await mirror()).toMatchObject({ water_goal_cups_training: 10, body_fat_pct: 25, height_cm: 160 });
    expect((await ops()).at(-1)?.payload)
      .toMatchObject({ water_goal_cups_training: 10, body_fat_pct: 25, height_cm: 160, training_kcal: 2400 });

    await reset();
    await putRow(h, "user_settings", USER_SETTINGS_KEY, BASE_ROW);
    await pull(settingsPage(BASE_ROW), 0);
    await goal10();
    const [beforeRow, beforeOps, beforeBaseline] = await Promise.all([mirror(), ops(), readSettingsBaseline(h)]);
    await expect(mutateUserSettings(h, (current) => ({
      row: { ...current, height_cm: 165, rev: 5 },
      op: { op_id: crypto.randomUUID(), entity: "user_settings", entity_id: USER_SETTINGS_KEY, kind: "update",
        base_rev: 4, client_ts: (() => undefined) as unknown as string, payload: { ...current, height_cm: 165 } },
      result: null,
    }))).rejects.toThrow();
    expect([await mirror(), await ops(), await readSettingsBaseline(h)]).toEqual([beforeRow, beforeOps, beforeBaseline]);
    expect(beforeBaseline).toMatchObject({ rev: 4, generation: 2,
      intents: [{ key: "water_goal_cups_training", value: 10 },
        { key: "diet_prefs", value: { flags: [], water: { goal: "manual" } } }] });
    await expect(count()).resolves.toBe(1);
  });
});

describe("settings coalescing and CAS settlement", () => {
  it.each([
    ["goal then profile", async () => { await goal10(); await height165(); }],
    ["profile then goal", async () => { await height165(); await goal10(); }],
  ])("coalesces %s into one op anchored at the baseline rev", async (_label, edit) => {
    const { server, fetchFn } = await seededServer(h);
    await edit();
    await expectOnlyOp(4, { water_goal_cups_training: 10, height_cm: 165, training_kcal: 2400, water_goal_cups_rest: 7 });
    expect(await push(fetchFn)).toMatchObject({ applied: 1, conflicts: 0, failed: false });
    await expectClean(server, { height_cm: 165, water_goal_cups_training: 10, water_goal_cups_rest: 7, training_kcal: 2400, rev: 5 });
  });

  it("keeps edits in the mirror on empty response, and keeps a pending goal across a pull", async () => {
    const { server, fetchFn } = await seededServer(h);
    await goal10();
    await pull(fetchFn, 0);
    expect(await mirror()).toMatchObject({ water_goal_cups_training: 10, rev: 5 });
    await height165();
    const pending = await expectOnlyOp(4);
    expect(await push(serverFetch(server, { results: () => [] })))
      .toMatchObject({ applied: 0, failed: true, retryAfterMs: expect.any(Number) });
    await expect(count()).resolves.toBe(1);
    expect(await mirror()).toEqual({ ...server.row(), ...pending.payload, rev: 5 });
    expect(await mirror()).toMatchObject({ height_cm: 165, water_goal_cups_training: 10, rev: 5 });
  });

  it("preserves external changes across single and double conflict rebases and mid-queue pulls", async () => {
    const { server, fetchFn } = await seededServer(h);
    await goal10();
    server.moveTo({ ...FRESH_SETTINGS, rev: 5, training_kcal: 2500, changed_at: "2026-09-12T17:00:00.000Z" });
    expect(await push(fetchFn)).toMatchObject({ applied: 0, conflicts: 1 });
    expect(server.row()).toMatchObject({ training_kcal: 2500 });
    await expectOnlyOp(5, { water_goal_cups_training: 10 });
    expect((await mirror())?.rev).toBe(6);
    await height165();
    await expectOnlyOp(5, { water_goal_cups_training: 10, height_cm: 165 });
    expect(await push(fetchFn)).toMatchObject({ applied: 1, conflicts: 0 });
    await expectClean(server, { training_kcal: 2500, water_goal_cups_training: 10, height_cm: 165, rev: 6 });

    await reset();
    const s2 = await seededServer(h);
    s2.server.moveTo({ ...FRESH_SETTINGS, rev: 5, training_kcal: 2500 });
    await pull(s2.fetchFn, 0);
    await goal10();
    await height165();
    await expectOnlyOp(5);
    s2.server.moveTo({ ...FRESH_SETTINGS, rev: 6, protein_g: 120, training_kcal: 2500 });
    expect((await push(s2.fetchFn)).conflicts).toBe(1);
    await expectOnlyOp(6, { training_kcal: 2500, protein_g: 120, water_goal_cups_training: 10 });
    expect(await mirror()).toMatchObject({ training_kcal: 2500, protein_g: 120, water_goal_cups_training: 10, rev: 7 });
    s2.server.moveTo({ ...(s2.server.row() ?? {}), rev: 7, water_goal_cups_rest: 9 });
    expect((await push(s2.fetchFn)).conflicts).toBe(1);
    await expectOnlyOp(7);
    expect((await push(s2.fetchFn)).applied).toBe(1);
    await expectClean(s2.server, {
      training_kcal: 2500, protein_g: 120, water_goal_cups_rest: 9, height_cm: 165, water_goal_cups_training: 10, rev: 8,
    });

    await reset();
    const s3 = await seededServer(h);
    await goal10();
    s3.server.moveTo({ ...FRESH_SETTINGS, rev: 5, training_kcal: 2500 });
    await pull(s3.fetchFn, 0);
    await expectOnlyOp(5, { training_kcal: 2500, water_goal_cups_training: 10 });
    expect(await mirror()).toMatchObject({ training_kcal: 2500, water_goal_cups_training: 10, rev: 6 });
    expect((await push(s3.fetchFn)).applied).toBe(1);
    await expectClean(s3.server, { training_kcal: 2500, water_goal_cups_training: 10, rev: 6 });
  });

  it("drops a duplicate's stale value, leaves water ops alone, and collapses legacy chains", async () => {
    await withFakeDate(async () => {
      const { server, fetchFn } = await seededServer(h);
      await goal10();
      expect(await push(applyThenDropFetch(server))).toMatchObject({ failed: true });
      server.moveTo({ ...FRESH_SETTINGS, water_goal_cups_training: 12, rev: 6 });
      await pull(fetchFn, 0);
      expect(await mirror()).toMatchObject({ water_goal_cups_training: 10 });
      vi.setSystemTime(new Date(Date.now() + 5_000));
      const dupFetch = serverFetch(server, { results: (list) => list.map((op) => ({ op_id: op.op_id, status: "duplicate" as const })) });
      expect((await push(dupFetch)).dropped).toBe(1);
      await expect(count()).resolves.toBe(0);
      expect(await mirror()).toMatchObject({ water_goal_cups_training: 12, rev: 6 });
    });

    await addCups("2026-09-19", 1);
    await addCups("2026-09-19", 1);
    expect((await ops()).filter((op) => op.entity === "water_log").map((op) => op.base_rev)).toEqual([null, 1]);

    await reset();
    const { server, fetchFn } = await seededServer(h);
    await enqueueLegacy(h, { ...FRESH_SETTINGS, height_cm: 165 });
    await enqueueLegacy(h, { ...FRESH_SETTINGS, height_cm: 165, water_goal_cups_training: 10 },
      { base_rev: 5, ts: "2026-09-12T17:01:00.000Z" });
    await setGoal(9, "rest");
    await expectOnlyOp(4, { height_cm: 165, water_goal_cups_training: 10, water_goal_cups_rest: 9, training_kcal: 2400 });
    expect((await push(fetchFn)).applied).toBe(1);
    await expectClean(server, { height_cm: 165, water_goal_cups_training: 10, water_goal_cups_rest: 9, rev: 5 });
  });
});

describe("settings send generations and freeze", () => {
  it("settles a delayed applied for its own generation without re-asserting acknowledged fields", async () => {
    const { server, fetchFn } = await seededServer(h);
    await height165();
    const gate = gatedServerFetch(server);
    const inFlight = push(gate.fetchFn);
    await gate.reached;
    await goal10();
    server.moveTo({ ...(server.row() ?? {}), rev: 6, height_cm: 170 });
    gate.release();
    expect(await inFlight).toMatchObject({ applied: 1, failed: false });
    await expectOnlyOp(5, { height_cm: 165, water_goal_cups_training: 10 });
    expect(await push(fetchFn)).toMatchObject({ conflicts: 1, applied: 0 });
    expect(await push(fetchFn)).toMatchObject({ applied: 1, conflicts: 0 });
    await expectClean(server, { height_cm: 170, water_goal_cups_training: 10, rev: 7 });
  });

  it("reads a duplicate for generation 1 while keeping generation 2, and respects retry backoff", () =>
    withFakeDate(async (clock) => {
      const random = vi.spyOn(Math, "random").mockReturnValue(1);
      try {
        clock.setSystemTime(new Date("2026-09-12T18:00:00.000Z"));
        const { server, fetchFn } = await seededServer(h);
        await height165();
        expect(await push(applyThenDropFetch(server))).toMatchObject({ applied: 0, pushed: 0, failed: true, retryAfterMs: 1_000 });
        expect(server.row()).toMatchObject({ height_cm: 165, rev: 5 });
        expect((await ops())[0]).toMatchObject({ attempts: 1, next_attempt_at: Date.now() + 1_000 });
        expect(await push(fetchFn)).toMatchObject({ pushed: 0, dropped: 0, failed: false });
        await expect(count()).resolves.toBe(1);
        await goal10();
        server.moveTo({ ...(server.row() ?? {}), rev: 6, protein_g: 120 });
        await pull(fetchFn, 0);
        clock.advanceTimersByTime(1_000);
        expect(await push(fetchFn)).toMatchObject({ pushed: 1, dropped: 1, applied: 0 });
        await expectOnlyOp(6, { water_goal_cups_training: 10, protein_g: 120 });
        expect(await push(fetchFn)).toMatchObject({ applied: 1 });
        await expectClean(server, { height_cm: 165, water_goal_cups_training: 10, protein_g: 120, rev: 7 });
        expect(await mirror()).toMatchObject({ ...server.row() });
      } finally { random.mockRestore(); }
    }));

  it("coalesces in-flight edits into one successor and freezes at selection", async () => {
    const { server, fetchFn } = await seededServer(h);
    await height165();
    const gate = gatedServerFetch(server);
    const inFlight = push(gate.fetchFn);
    await gate.reached;
    await goal10();
    await saveBodyProfile({ body_fat_pct: 25 });
    await setGoal(9, "rest");
    const [sent, successor, ...extra] = await ops();
    expect(extra).toHaveLength(0);
    expect(sent.payload).toMatchObject({ height_cm: 165, water_goal_cups_training: 8, water_goal_cups_rest: 7 });
    expect(sent.payload).not.toHaveProperty("body_fat_pct");
    expect(successor.payload).toMatchObject({ height_cm: 165, body_fat_pct: 25, water_goal_cups_training: 10, water_goal_cups_rest: 9 });
    expect(successor.op_id).not.toBe(sent.op_id);
    gate.release();
    expect(await inFlight).toMatchObject({ applied: 1, failed: false });
    expect((await ops()).map((o) => o.op_id)).toEqual([successor.op_id]);
    expect(await push(fetchFn)).toMatchObject({ applied: 1, conflicts: 0 });
    await expectClean(server, { height_cm: 165, body_fat_pct: 25, water_goal_cups_training: 10, water_goal_cups_rest: 9, rev: 6 });

    await reset();
    const s2 = await seededServer(h);
    await height165();
    seam.between = async () => { await goal10(); };
    expect(await push(s2.fetchFn)).toMatchObject({ pushed: 1, applied: 1, failed: false });
    await expectClean(s2.server, { height_cm: 165, water_goal_cups_training: 10, training_kcal: 2400, rev: 5 });
    expect(await mirror()).toMatchObject({ ...(s2.server.row() ?? {}) });
  });
});

describe("a T6-era phone upgrading with a queued settings op", () => {
  it.each([
    ["update", "update" as const, 4, { height_cm: 170, training_kcal: 2400, rev: 5 }],
    ["create", "create" as const, null, { height_cm: 170, water_goal_cups_training: 8, rev: 5 }],
  ])("parks a baseline-less %s and sends only the differing fields", async (_n, kind, base_rev, blocked) => {
    const server = casServer(FRESH_SETTINGS);
    const fetchFn = serverFetch(server);
    await setCursor(h, 1);
    await enqueueLegacy(h, LEGACY_PAYLOAD, { kind, base_rev });
    server.moveTo({ ...FRESH_SETTINGS, rev: 5, height_cm: 170 });
    expect(await push(fetchFn)).toMatchObject({ pushed: 0, failed: true });
    expect(server.row()).toMatchObject(blocked);
    expect(await pull(fetchFn)).toMatchObject({ applied: 1 });
    expect(await push(fetchFn)).toMatchObject({ applied: 1, failed: false });
    await expectClean(server, { height_cm: 170, water_goal_cups_training: 10, training_kcal: 2400, rev: 6 });
  });

  it("holds until final recovery page, collapses reverted chains, and creates when server has no row", async () => {
    const server = casServer(FRESH_SETTINGS);
    const fetchFn = serverFetch(server);
    await setCursor(h, 1);
    await enqueueLegacy(h, { ...FRESH_SETTINGS, water_goal_cups_training: 10 });
    const pagedFetch = (async (url: string) =>
      Number(new URL(String(url), "https://app.test").searchParams.get("since") ?? 0) === 0
        ? jsonRes({ changes: [settingsChange(FRESH_SETTINGS, 4)], next_cursor: 1, has_more: true })
        : jsonRes({ changes: [], next_cursor: 2, has_more: false })) as unknown as typeof fetch;
    expect(await pull(pagedFetch, undefined, { maxPages: 1 })).toMatchObject({ pages: 1, hasMore: true });
    expect(await push(fetchFn)).toMatchObject({ pushed: 0, failed: true });
    await expect(count()).resolves.toBe(1);
    expect(await pull(pagedFetch, undefined, { maxPages: 2 })).toMatchObject({ pages: 1, hasMore: false });
    expect(await push(fetchFn)).toMatchObject({ applied: 1, failed: false });
    await expectClean(server, { water_goal_cups_training: 10, rev: 5 });

    await reset();
    const auth = { ...FRESH_SETTINGS, height_cm: 160 };
    const s2 = casServer(auth);
    const f2 = serverFetch(s2);
    await setCursor(h, 1);
    await enqueueLegacy(h, { ...auth, height_cm: 165 });
    await enqueueLegacy(h, { ...auth, height_cm: 160, water_goal_cups_training: 10 },
      { base_rev: 5, ts: "2026-09-12T17:01:00.000Z" });
    expect(await push(f2)).toMatchObject({ pushed: 0, failed: true });
    expect(await pull(f2)).toMatchObject({ applied: 1 });
    await expect(count()).resolves.toBe(1);
    s2.moveTo({ ...auth, rev: 5, height_cm: 170 });
    expect(await push(f2)).toMatchObject({ conflicts: 1, applied: 0 });
    expect(await push(f2)).toMatchObject({ conflicts: 0, applied: 1 });
    await expectClean(s2, { height_cm: 170, water_goal_cups_training: 10, rev: 6 });

    await reset();
    const s3 = casServer(null);
    const f3 = serverFetch(s3);
    await setCursor(h, 1);
    await enqueueLegacy(h, LEGACY_PAYLOAD, { kind: "create", base_rev: null });
    expect(await push(f3)).toMatchObject({ pushed: 0, failed: true });
    expect(s3.row()).toBeNull();
    await pull(f3);
    expect(await mirror()).toMatchObject({ water_goal_cups_training: 10, rev: 1 });
    expect(await push(f3)).toMatchObject({ applied: 1, failed: false });
    await expectClean(s3, { water_goal_cups_training: 10, training_kcal: 2400, rev: 1 });
  });
});
