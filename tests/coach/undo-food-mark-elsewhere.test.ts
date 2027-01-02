// @vitest-environment jsdom
/** The coach takes a food off a list on one phone, and another phone takes that back. Each phone has its own storage, and the lists are on one server. The first phone made the foods, so they have other ids there. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { UNDO_PHONE_ONLY_REASON } from "@/lib/coach/undo-client";
import { NOT_HERE_YET_REASON, NOT_READ_REASON } from "@/lib/coach/undo-newest";
import { accountHandle, type AccountHandle } from "@/lib/device/account";
import { __resetFoodMembershipState, readFoodMembership } from "@/lib/foods/prefs-client";
import { toUndoView } from "@/lib/server/coach-undo";
import { __resetStoreCache, getFoods, loadStore, saveStore } from "@/lib/store";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { FoodListsServer } from "./fixtures/food-lists-server";
import { STAMP } from "./fixtures/rules-stamp";

const holder = vi.hoisted(() => ({ server: null as unknown }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => (holder.server as FoodListsServer).client }));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<object>()), syncOnce: (h: AccountHandle) => (holder.server as FoodListsServer).sync(h), flushOutboxNow: async () => true }));

const NOW = new Date("2026-10-20T12:00:00Z"), MILK = "Milk, whole", EGG = "Egg, whole, raw", EGGS = "Eggs";
const REFS: Record<string, string> = Object.fromEntries([MILK, EGG, EGGS].map((name, i) => [name, `3f1b1a2c-0000-4000-8000-00000000001${i}`]));
let server: FoodListsServer, phones: Record<"a" | "b", { idb: IDBFactory; items: Map<string, string> }>, kept: Parameters<typeof toUndoView>[0] | null;
const records = (async (_url: string, init: RequestInit = {}) => {
  if (init.method === "POST") {
    const said = JSON.parse(String(init.body)) as { actionId: string; kind: string; token: Record<string, unknown>; undone?: true };
    kept ??= { id: "u1", action_id: said.actionId, kind: said.kind, inverse: said.token, thread_id: null, message_id: null, record_mode: "legacy", source_check: null, expected_rev: null,
      created_at: NOW.toISOString(), expires_at: "2099-01-01T00:00:00Z", undone_at: null } as unknown as NonNullable<typeof kept>;
    if (said.undone) kept.undone_at ??= NOW.toISOString();
    return Response.json({ undo: toUndoView(kept, NOW) });
  }
  const view = kept && toUndoView(kept, NOW);
  return Response.json({ undos: view ? [{ ...view, ...(view.phoneUndoable ? { token: kept!.inverse } : {}) }] : [], next: null });
}) as unknown as typeof fetch;
const ctx = { owner: TEST_USER, now: NOW, fetchImpl: records };

const on = async (name: "a" | "b") => {
  await closeAllAccountDbs(); const { idb, items } = phones[name]; globalThis.indexedDB = idb;
  vi.stubGlobal("localStorage", { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k), clear: () => items.clear(),
    key: (i: number) => [...items.keys()][i] ?? null, get length() { return items.size; } });
  __resetStoreCache(); resetApplyState(); __resetFoodMembershipState();
};
const sync = () => server.sync(accountHandle());
/** Foods on the account's lists, made on phone "a". */
const start = async (...foods: [name: string, status: "eats" | "avoid" | null, note?: string][]) => {
  for (const [name, status, note] of foods) server.add(REFS[name], name, status, note ?? null);
  await on("b"); await sync(); await on("a"); const store = loadStore();
  saveStore({ ...store, foods: Object.fromEntries(foods.map(([name]) => [name, { id: name, name, role: "protein", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "neutral", updatedAt: NOW.toISOString() }])) as never });
  await sync();
};
const onServer = () => Object.fromEntries([...server.marks].map(([name, { status, note }]) => [name, [status, note]]));
const here = () => Object.fromEntries(Object.values(getFoods()).map(({ name, status, note }) => [name, [status, note ?? null]]));
let n = 0;
const remove = async (name: string, kind: "remove_from_avoid" | "remove_from_eats" = "remove_from_avoid") => {
  const a = { kind, actionId: `m${n += 1}`, flagged: [], name, foodRefId: REFS[name], alsoFoodRefIds: [], catalogFoodRevisionId: 7, kcalPer100g: 60, proteinPer100g: 3, carbsPer100g: 5, fatPer100g: 3, verdict: "allowed" } as unknown as CoachAction;
  const done = await applyCoachAction(a, { ...ctx, rules: STAMP, tz: "UTC", confirmed: true }); if (done.status !== "applied" || !done.token) throw new Error(JSON.stringify(done));
  await vi.waitFor(() => expect(kept).not.toBeNull()); return a;
};
const undo = (a: CoachAction) => undoCoachAction(a.actionId, null, ctx);

beforeEach(async () => {
  await resetTestAccount(); kept = null; server = new FoodListsServer(); holder.server = server;
  phones = { a: { idb: new IDBFactory(), items: new Map() }, b: { idb: new IDBFactory(), items: new Map() } };
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("Undo on another phone of a food that the coach took off a list", () => {
  it.each([
    ["with the note that it had", MILK, "remove_from_avoid", [[MILK, "avoid", "hurt on 9/12"]]],
    ["with no note", MILK, "remove_from_eats", [[MILK, "eats"]]],
    ["when only another form of the name was on it", EGG, "remove_from_avoid", [[EGG, null], [EGGS, "avoid", "hurt on 9/12"]]],
    ["with the other form of the name", EGGS, "remove_from_avoid", [[EGGS, "avoid", "hurt"], [EGG, "avoid", "raw only"]]],
  ] as const)("puts it back, %s", async (_what, name, kind, foods) => {
    await start(...foods.map((food) => [...food] as [string, "eats" | "avoid" | null, string?])); const was = onServer(), had = here();
    const a = await remove(name, kind); await sync(); expect(Object.values(onServer()).every(([status]) => status === null)).toBe(true);
    await on("b"); expect(await undo(a)).toBeUndefined(); expect(here(), "at once").toEqual(had); await sync(); expect(onServer()).toMatchObject(was); expect(here()).toEqual(had);
    await vi.waitFor(() => expect(kept!.undone_at).not.toBeNull()); expect(await undo(a), "a second tap").toEqual({ already: true });
    await on("a"); await sync(); expect(here()).toEqual(had);
  });
  it("leaves a newer choice alone", async () => {
    await start([MILK, "avoid", "hurt"]); const a = await remove(MILK); await sync(); server.mark({ p_name_norm: "milk", p_status: "eats", p_note: null, p_rev: 0, p_op_id: "own" });
    await on("b"); await expect(undo(a)).rejects.toThrow("Milk, whole has changed since, so Undo left it alone."); expect(onServer().milk[0]).toBe("eats"); expect(kept!.undone_at).toBeNull();
  });
  it("waits for a change that is still on its way, and for a connection", async () => {
    await start([EGG, null], [EGGS, "avoid"]); const a = await remove(EGG); await on("b"); await expect(undo(a)).rejects.toThrow(NOT_HERE_YET_REASON);
    server.online = false; await expect(undo(a)).rejects.toThrow(NOT_READ_REASON); expect(readFoodMembership(TEST_USER, EGGS)?.status).toBe("avoid"); expect(kept!.undone_at).toBeNull();
    server.online = true; await on("a"); await sync(); await on("b"); expect(await undo(a)).toBeUndefined(); expect(here()[EGGS][0]).toBe("avoid");
  });
  it("stays on the first phone for a card that does not say what it wrote", async () => {
    await start([MILK, "avoid", "hurt"]); const a = await remove(MILK); await sync(); delete (kept!.inverse as { markRev?: number }).markRev;
    await on("b"); await expect(undo(a)).rejects.toThrow(UNDO_PHONE_ONLY_REASON); expect(onServer().milk[0]).toBeNull();
  });
});
