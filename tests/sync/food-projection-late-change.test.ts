/**
 * JA-015 (W13-F6): the food projection writes the server's foods over the store as it stands THEN,
 * never over the copy it read before it waited. What a person changed meanwhile survives.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { defaultStore, loadStore, saveStore } from "@/lib/store";
import { pullChanges } from "@/lib/sync/client";
import { enqueue } from "@/lib/sync/outbox";
import { resetTestAccount } from "@/tests/helpers/account";

const TOFU = "00000000-0000-4000-8000-000000000021";
const REF = "00000000-0000-4000-8000-000000000022";

const wait = vi.hoisted(() => ({ meanwhile: async (): Promise<void> => undefined, snapshot: vi.fn() }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: wait.snapshot }));
vi.mock("@/lib/foods/prefs-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/foods/prefs-client")>();
  return { ...actual, restoreQueuedMemberships: async (h: AccountHandle) => {
    const restored = await actual.restoreQueuedMemberships(h);
    await wait.meanwhile();
    return restored;
  } };
});

let h: AccountHandle;
const pass = () => pullChanges(h, undefined, { fetchFn: (async () =>
  Response.json({ changes: [], next_cursor: 0, has_more: false })) as unknown as typeof fetch });
const tofu = () => loadStore().foods[TOFU];
const tap = (change: Partial<Food>) => {
  const store = loadStore();
  saveStore({ ...store, foods: { ...store.foods, [TOFU]: { ...store.foods[TOFU], ...change } } });
};
const queueMark = (status: "eats" | "avoid", n = 1) => enqueue(h, {
  op_id: `1111111${n}-1111-4111-8111-111111111111`, entity: "food_membership",
  entity_id: "22222222-2222-4222-8222-222222222222", kind: "update", base_rev: null,
  payload: { id: "22222222-2222-4222-8222-222222222222", name_norm: "tofu", status, note: null, rev: n },
  client_ts: "2026-10-20T12:00:00.000Z" });

beforeEach(async () => {
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  wait.meanwhile = async () => undefined;
  wait.snapshot.mockReset().mockResolvedValue({
    foods: [{ id: TOFU, name: "Tofu", per_100g: {}, deleted_at: null }],
    prefs: [{ food_ref_id: REF, status: "eats", role: "protein" }],
    refs: [{ id: REF, user_food_id: TOFU }],
  });
  saveStore(defaultStore());
  await pass();
  expect(tofu().status).toBe("eats");
});

describe("a change made while the food projection waits", () => {
  it("keeps a food put on Avoid, its mark not queued yet", async () => {
    wait.meanwhile = async () => tap({ status: "avoid" });
    await pass();
    expect(tofu().status).toBe("avoid");
  });

  it("keeps a food put on Avoid over the older Favored mark still queued", async () => {
    await queueMark("eats");
    wait.meanwhile = async () => tap({ status: "avoid" });
    await pass();
    expect(tofu().status).toBe("avoid");
  });

  it("takes an Avoid that was only queued meanwhile", async () => {
    wait.meanwhile = async () => { await queueMark("avoid"); };
    await pass();
    expect(tofu().status).toBe("avoid");
  });

  it("keeps a setting saved meanwhile", async () => {
    wait.meanwhile = async () => {
      const store = loadStore();
      saveStore({ ...store, settings: { ...store.settings, slotTimes: { ...store.settings.slotTimes, "meal-1": "20:00" } } });
    };
    await pass();
    expect(loadStore().settings.slotTimes["meal-1"]).toBe("20:00");
  });

  it("keeps a food taken off the list off it", async () => {
    wait.meanwhile = async () => { const store = loadStore(); saveStore({ ...store, foods: {} }); };
    await pass();
    expect(tofu()).toBeUndefined();
  });

  it("still drops a food the server no longer has, and takes another device's Avoid, when nothing changed here", async () => {
    wait.meanwhile = async () => { saveStore(structuredClone(loadStore())); };
    const rows = await wait.snapshot();
    wait.snapshot.mockResolvedValue({ ...rows, prefs: [{ ...rows.prefs[0], status: "avoid" }] });
    await pass();
    expect(tofu().status).toBe("avoid");
    wait.snapshot.mockResolvedValue({ foods: [], prefs: [], refs: [] });
    await pass();
    expect(tofu()).toBeUndefined();
  });

  it("another device's Avoid holds over a role changed here meanwhile", async () => {
    const rows = await wait.snapshot();
    wait.snapshot.mockResolvedValue({ ...rows, prefs: [{ ...rows.prefs[0], status: "avoid" }] });
    wait.meanwhile = async () => tap({ role: "carb" });
    await pass();
    expect(tofu()).toMatchObject({ status: "avoid", role: "carb" });
  });

  it("a food another device removed stays removed when only its role changed here; a mark set here brings it back", async () => {
    wait.snapshot.mockResolvedValue({ foods: [], prefs: [], refs: [] });
    wait.meanwhile = async () => tap({ role: "carb" });
    const before = loadStore();
    await pass();
    expect(tofu()).toBeUndefined();
    saveStore(before);
    wait.meanwhile = async () => tap({ status: "avoid" });
    await pass();
    expect(tofu().status).toBe("avoid");
  });

  it("a copy added here meanwhile with no mark never hides another device's Avoid", async () => {
    const copy = { ...tofu(), status: "neutral" as const };
    saveStore(defaultStore());
    const rows = await wait.snapshot();
    wait.snapshot.mockResolvedValue({ ...rows, prefs: [{ ...rows.prefs[0], status: "avoid", note: "hurt" }] });
    wait.meanwhile = async () => saveStore({ ...loadStore(), foods: { [TOFU]: copy } });
    await pass();
    expect(tofu()).toMatchObject({ status: "avoid", note: "hurt" });
  });
});

it("another device's Avoid and its note show while a role changed here is still queued", async () => {
  const rows = await wait.snapshot();
  wait.snapshot.mockResolvedValue({ ...rows, prefs: [{ ...rows.prefs[0], status: "avoid", note: "hurt" }] });
  tap({ role: "carb" });
  await enqueue(h, { op_id: "33333333-3333-4333-8333-333333333334", entity: "user_food_prefs", entity_id: REF,
    kind: "update", base_rev: 1, payload: { role: "carb" }, client_ts: "2026-10-20T12:00:00.000Z" });
  await pass();
  expect(tofu()).toMatchObject({ status: "avoid", note: "hurt", role: "carb" });
});

it("a queued Avoid holds over the food's queued role", async () => {
  await enqueue(h, { op_id: "33333333-3333-4333-8333-333333333333", entity: "user_food_prefs", entity_id: REF,
    kind: "update", base_rev: null, payload: { role: "carb" }, client_ts: "2026-10-20T12:00:00.000Z", after: "tofu" });
  await queueMark("avoid");
  await pass();
  expect(tofu().status).toBe("avoid");
});
