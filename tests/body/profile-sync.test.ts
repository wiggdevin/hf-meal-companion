import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { allOps, getRow, putRow } from "@/lib/sync/idb";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { BodyProfile } from "@/lib/tdee";
import { listenForSyncStatusRefresh, loadSyncStatus, SyncCard, type SyncStatusState } from "@/components/SyncStatus";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";

const flags = vi.hoisted(() => ({ failRead: false }));
vi.mock("@/lib/sync/idb", async (orig) => {
  const actual = await orig<typeof import("@/lib/sync/idb")>();
  return {
    ...actual,
    getRow: vi.fn(async (...args: Parameters<typeof actual.getRow>) => {
      if (flags.failRead) throw new Error("read failed");
      return actual.getRow(...args);
    }),
  };
});

const { pendingCount } = await import("@/lib/sync/outbox");
const {
  BODY_PROFILE_CHANGED_EVENT, loadBodyProfile, profileFromRow, saveBodyProfile, subscribeBodyProfile,
} = await import("@/lib/body-profile-client");
const { EMPTY_BODY_PROFILE } = await import("@/lib/tdee");

const PULLED_ROW = {
  rev: 3, first_opened_at: "2026-09-01T00:00:00.000Z", training_kcal: 2400, rest_kcal: 2100,
  water_goal_cups_training: 8, water_goal_cups_rest: 7, height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: 25,
};
const EXPECTED: BodyProfile = { heightCm: 165, birthYear: 1996, sex: "female", bodyFatPct: 25 };
let h: AccountHandle;
const put = (row: Record<string, unknown>) => putRow(h, "user_settings", "settings", row);
const get = () => getRow(h, "user_settings", "settings");
const consumer = () => {
  const seen: BodyProfile[] = [];
  const errors: unknown[] = [];
  const sub = subscribeBodyProfile((p) => seen.push(p), (e) => errors.push(e));
  return { seen, errors, stop: sub.stop, retry: sub.retry };
};

beforeEach(async () => {
  flags.failRead = false;
  globalThis.indexedDB = new IDBFactory();
  h = await resetTestAccount();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("profile row reading, validation, and shared subscription", () => {
  it("maps valid columns, reads absent/null rows as empty, and enforces strict ranges", async () => {
    await expect(loadBodyProfile()).resolves.toEqual(EMPTY_BODY_PROFILE);
    for (const row of [{ rev: 1, water_goal_cups: 8 },
      { rev: 2, height_cm: null, birth_year: null, sex: null, body_fat_pct: null }]) {
      await put(row);
      await expect(loadBodyProfile()).resolves.toEqual(EMPTY_BODY_PROFILE);
    }
    await put(PULLED_ROW);
    await expect(loadBodyProfile()).resolves.toEqual(EXPECTED);

    const year = new Date().getFullYear();
    expect(profileFromRow({ height_cm: 50, birth_year: 1900, sex: "female", body_fat_pct: 3 }))
      .toEqual({ heightCm: 50, birthYear: 1900, sex: "female", bodyFatPct: 3 });
    expect(profileFromRow({ height_cm: 260, birth_year: year, sex: "male", body_fat_pct: 70 }))
      .toEqual({ heightCm: 260, birthYear: year, sex: "male", bodyFatPct: 70 });
    for (const bad of [{ height_cm: 49 }, { height_cm: 261 }, { height_cm: true }, { height_cm: "165" },
      { birth_year: 1899 }, { birth_year: year + 1 }, { birth_year: 1996.5 },
      { sex: "other" }, { sex: true }, { body_fat_pct: 2 }, { body_fat_pct: 71 }, { body_fat_pct: false }]) {
      expect(() => profileFromRow(bad)).toThrow();
    }

    await put({ ...PULLED_ROW, height_cm: 300 });
    await expect(loadBodyProfile()).rejects.toThrow(/height_cm/);
    const { seen, errors, stop } = consumer();
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(seen).toHaveLength(0);
    stop();
  });

  it("updates subscribers on save and SYNCED_EVENT, and merges concurrent saves", async () => {
    const page = new EventTarget();
    vi.stubGlobal("window", page);
    const heard: string[] = [];
    page.addEventListener(BODY_PROFILE_CHANGED_EVENT, () => heard.push("changed"));
    const a = consumer();
    const b = consumer();
    await vi.waitFor(() => { expect(a.seen).toHaveLength(1); expect(b.seen).toHaveLength(1); });
    expect(a.seen[0]).toEqual(EMPTY_BODY_PROFILE);

    await Promise.all([saveBodyProfile({ height_cm: 165 }), saveBodyProfile({ birth_year: 1996 })]);
    await vi.waitFor(() => expect(b.seen.at(-1)?.heightCm).toBe(165));
    expect(a.seen.at(-1)?.heightCm).toBe(165);
    expect(heard).toEqual(["changed", "changed"]);
    expect(await get()).toMatchObject({ height_cm: 165, birth_year: 1996 });
    expect(await pendingCount(h)).toBe(1);
    expect((await allOps(h))[0].payload).toMatchObject({ height_cm: 165, birth_year: 1996 });
    expect((await loadBodyProfile()).heightCm).toBe(165);

    const beforeSync = a.seen.length;
    await put({ ...PULLED_ROW, rev: 4, height_cm: 170 });
    page.dispatchEvent(new Event(SYNCED_EVENT));
    await vi.waitFor(() => expect(a.seen).toHaveLength(beforeSync + 1));
    expect(a.seen.at(-1)).toEqual({ ...EXPECTED, heightCm: 170 });
    expect(a.errors.every((e) => e === null)).toBe(true);
    a.stop();
    b.stop();
  });

  it.each([
    ["rejected getRow", () => { flags.failRead = true; return () => { flags.failRead = false; }; }],
    ["unavailable indexedDB", () => {
      const prev = globalThis.indexedDB;
      globalThis.indexedDB = undefined as unknown as IDBFactory;
      return () => { globalThis.indexedDB = prev; };
    }],
  ])("surfaces %s as a retryable error and recovers on retry", async (_label, breakRead) => {
    const restore = breakRead();
    const { seen, errors, retry, stop } = consumer();
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(seen).toHaveLength(0);
    expect(errors[0]).toBeInstanceOf(Error);
    restore();
    await put({ ...PULLED_ROW, height_cm: 170 });
    retry();
    await vi.waitFor(() => expect(seen.at(-1)?.heightCm).toBe(170));
    expect(errors.at(-1)).toBeNull();
    stop();
  });
});

describe("honest offline sync status", () => {
  it("reads cached session offline and preserves mirror and pending generation across reload", async () => {
    await saveBodyProfile({ height_cm: 165, birth_year: 1996 });
    const offlineClient = {
      auth: {
        getUser: async () => { throw new TypeError("offline"); },
        getSession: async () => ({ data: { session: { user: { id: h.userId, email: "synthetic@example.test" } } } }),
      },
    };
    await expect(loadSyncStatus(offlineClient)).resolves.toMatchObject({ email: "synthetic@example.test", pending: 1 });
    const other = { auth: { getSession: async () => ({ data: { session: { user: { id: "someone-else", email: "other@example.test" } } } }) } };
    await expect(loadSyncStatus(other)).resolves.toMatchObject({ email: null, pending: 1 });

    const before = (await allOps(h))[0];
    expect(before).toBeDefined();
    h = await resetTestAccount();
    expect(await get()).toMatchObject({ height_cm: 165, birth_year: 1996 });
    expect((await allOps(h))[0]).toMatchObject({
      op_id: before.op_id, generation: before.generation, base_rev: before.base_rev, payload: before.payload,
    });
  });

  it("refreshes on BODY_PROFILE_CHANGED_EVENT and renders retrying/no-session labels", () => {
    const target = new EventTarget();
    const refresh = vi.fn();
    const stop = listenForSyncStatusRefresh(target, refresh);
    target.dispatchEvent(new Event(BODY_PROFILE_CHANGED_EVENT));
    expect(refresh).toHaveBeenCalledOnce();
    stop();

    const retrying: SyncStatusState = {
      email: "synthetic@example.test", pending: 1, lastSync: null,
      error: "some changes could not be sent", syncing: true, loaded: true,
    };
    const html = renderToStaticMarkup(createElement(SyncCard, { state: retrying, onSync: () => {} }));
    expect(html).toContain("Retrying…");
    expect(html).not.toContain("height_cm");
    const signedOut: SyncStatusState = { ...retrying, email: null, error: null, syncing: false };
    expect(renderToStaticMarkup(createElement(SyncCard, { state: signedOut, onSync: () => {} })))
      .toContain("1 change waiting to send");
  });
});
