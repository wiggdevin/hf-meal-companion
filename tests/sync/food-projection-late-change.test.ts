// JA-015 (W13-F6): food projection writes server foods over current store, preserving concurrent local edits.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { defaultStore, loadStore, saveStore } from "@/lib/store";
import { pullChanges } from "@/lib/sync/client";
import { enqueue } from "@/lib/sync/outbox";
import { EMPTY_FOODS, jsonRes } from "./_fixtures";
import { freshSync } from "./_harness";

const [TOFU, REF] = ["00000000-0000-4000-8000-000000000021", "00000000-0000-4000-8000-000000000022"];
const SNAP = { foods: [{ id: TOFU, name: "Tofu", per_100g: {}, deleted_at: null }],
  prefs: [{ food_ref_id: REF, status: "eats", role: "protein" }], refs: [{ id: REF, user_food_id: TOFU }] };
const wait = vi.hoisted(() => ({ meanwhile: async (): Promise<void> => undefined, snapshot: vi.fn() }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: wait.snapshot }));
vi.mock("@/lib/foods/prefs-client", async (orig) => {
  const actual = await orig<typeof import("@/lib/foods/prefs-client")>();
  return { ...actual, restoreQueuedMemberships: async (h: AccountHandle) => {
    const r = await actual.restoreQueuedMemberships(h); await wait.meanwhile(); return r;
  } };
});

let h: AccountHandle;
const pass = () => pullChanges(h, undefined, { fetchFn: (async () =>
  jsonRes({ changes: [], next_cursor: 0, has_more: false })) as unknown as typeof fetch });
const tofu = () => loadStore().foods[TOFU];
const tap = (c: Partial<Food>) => {
  const s = loadStore(); saveStore({ ...s, foods: { ...s.foods, [TOFU]: { ...s.foods[TOFU], ...c } } });
};
const setPref = (pref: Record<string, unknown>) =>
  wait.snapshot.mockResolvedValue({ ...SNAP, prefs: [{ ...SNAP.prefs[0], ...pref }] });
const queueMark = (status: "eats" | "avoid", n = 1) => enqueue(h, {
  op_id: `1111111${n}-1111-4111-8111-111111111111`, entity: "food_membership",
  entity_id: "22222222-2222-4222-8222-222222222222", kind: "update", base_rev: null,
  payload: { id: "22222222-2222-4222-8222-222222222222", name_norm: "tofu", status, note: null, rev: n },
  client_ts: "2026-10-20T12:00:00.000Z",
});
const queueRole = (op_id: string, base_rev: number | null, after?: string) => enqueue(h, {
  op_id, entity: "user_food_prefs", entity_id: REF, kind: "update", base_rev, payload: { role: "carb" },
  client_ts: "2026-10-20T12:00:00.000Z", ...(after ? { after } : {}),
});

beforeEach(async () => {
  h = await freshSync({ store: true }); wait.meanwhile = async () => undefined;
  wait.snapshot.mockReset().mockResolvedValue(SNAP); await pass(); expect(tofu().status).toBe("eats");
});

describe("food projection preserves concurrent edits (JA-015)", () => {
  it.each<[string, () => Promise<void>, () => void]>([
    ["keeps an unqueued Avoid tap",
      async () => { wait.meanwhile = async () => tap({ status: "avoid" }); }, () => expect(tofu().status).toBe("avoid")],
    ["keeps Avoid over older queued Favored",
      async () => { await queueMark("eats"); wait.meanwhile = async () => tap({ status: "avoid" }); },
      () => expect(tofu().status).toBe("avoid")],
    ["takes an Avoid queued meanwhile",
      async () => { wait.meanwhile = async () => { await queueMark("avoid"); }; }, () => expect(tofu().status).toBe("avoid")],
    ["keeps a setting saved meanwhile", async () => {
      wait.meanwhile = async () => {
        const s = loadStore();
        saveStore({ ...s, settings: { ...s.settings, slotTimes: { ...s.settings.slotTimes, "meal-1": "20:00" } } });
      };
    }, () => expect(loadStore().settings.slotTimes["meal-1"]).toBe("20:00")],
    ["keeps a food taken off the list off it",
      async () => { wait.meanwhile = async () => saveStore({ ...loadStore(), foods: {} }); }, () => expect(tofu()).toBeUndefined()],
    ["keeps server Avoid over local role change",
      async () => { setPref({ status: "avoid" }); wait.meanwhile = async () => tap({ role: "carb" }); },
      () => expect(tofu()).toMatchObject({ status: "avoid", role: "carb" })],
    ["never lets neutral copy hide server Avoid", async () => {
      const c = { ...tofu(), status: "neutral" as const }; saveStore(defaultStore());
      setPref({ status: "avoid", note: "hurt" });
      wait.meanwhile = async () => saveStore({ ...loadStore(), foods: { [TOFU]: c } });
    }, () => expect(tofu()).toMatchObject({ status: "avoid", note: "hurt" })],
  ])("%s", async (_l, arrange, check) => { await arrange(); await pass(); check(); });
  it("handles remote removal, queued role vs remote Avoid, and queued Avoid vs queued role", async () => {
    wait.meanwhile = async () => saveStore(structuredClone(loadStore())); setPref({ status: "avoid" }); await pass();
    expect(tofu().status).toBe("avoid"); wait.snapshot.mockResolvedValue(EMPTY_FOODS); await pass(); expect(tofu()).toBeUndefined();
    await pass(); wait.snapshot.mockResolvedValue(SNAP); await pass();
    wait.snapshot.mockResolvedValue(EMPTY_FOODS); wait.meanwhile = async () => tap({ role: "carb" });
    const before = loadStore(); await pass(); expect(tofu()).toBeUndefined();
    saveStore(before); wait.meanwhile = async () => tap({ status: "avoid" }); await pass(); expect(tofu().status).toBe("avoid");

    wait.meanwhile = async () => undefined; wait.snapshot.mockResolvedValue(SNAP); await pass();
    setPref({ status: "avoid", note: "hurt" }); tap({ role: "carb" });
    await queueRole("33333333-3333-4333-8333-333333333334", 1); await pass();
    expect(tofu()).toMatchObject({ status: "avoid", note: "hurt", role: "carb" });

    h = await freshSync({ store: true }); wait.snapshot.mockResolvedValue(SNAP); await pass();
    await queueRole("33333333-3333-4333-8333-333333333333", null, "tofu"); await queueMark("avoid"); await pass();
    expect(tofu().status).toBe("avoid");
  });
});
