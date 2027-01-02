/** "Take milk off my Avoid list", and Undo: the mark comes back with the note that it had, whenever the change reached the server. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyFoodListMark, undoFoodListMark } from "@/lib/coach/apply-prefs";
import type { AccountHandle } from "@/lib/device/account";
import { getFoods, loadStore, saveStore } from "@/lib/store";
import { resetMembershipIdb } from "@/tests/foods/_world_helpers";
import { allOps } from "@/lib/sync/idb";
import { FoodListsServer } from "./fixtures/food-lists-server";

const holder = vi.hoisted(() => ({ server: null as unknown }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => (holder.server as FoodListsServer).client }));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<object>()), syncOnce: (h: AccountHandle) => (holder.server as FoodListsServer).sync(h) }));

const MILK = "3f1b1a2c-0000-4000-8000-000000000011";
let h: AccountHandle, server: FoodListsServer;
const act = (kind: "remove_from_avoid" | "remove_from_eats") => ({ kind, actionId: kind, flagged: [], name: "Milk, whole", foodRefId: MILK, alsoFoodRefIds: [], catalogFoodRevisionId: 7,
  kcalPer100g: 60, proteinPer100g: 3, carbsPer100g: 5, fatPer100g: 3, verdict: "allowed" }) as Parameters<typeof applyFoodListMark>[0];
const remove = async (kind: "remove_from_avoid" | "remove_from_eats" = "remove_from_avoid") => {
  const out = await applyFoodListMark(act(kind)); if (out.status !== "applied" || !out.token) throw new Error(JSON.stringify(out));
  return out.token as Parameters<typeof undoFoodListMark>[0];
};
const here = () => { const { status, note } = getFoods().own; return [status, note]; }, there = () => { const { status, note } = server.marks.get("milk")!; return [status, note]; };

beforeEach(async () => {
  h = await resetMembershipIdb(); server = new FoodListsServer(); holder.server = server;
  server.add(MILK, "Milk, whole", "avoid", "hurt on 9/12");
  const store = loadStore(); saveStore({ ...store, foods: { own: { id: "own", name: "Milk, whole", role: "protein", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid", note: "hurt on 9/12", updatedAt: "2026-10-01T00:00:00Z" } } as never });
  await server.sync(h);
});

describe("Undo of a food that the coach took off a list", () => {
  it("before the change is on the server", async () => {
    const token = await remove(); expect(here()[0]).toBe("neutral"); await undoFoodListMark(token); await server.sync(h);
    expect(here()).toEqual(["avoid", "hurt on 9/12"]); expect(there()).toEqual(["avoid", "hurt on 9/12"]);
  });
  it("after the change is on the server", async () => {
    const token = await remove(); await server.sync(h); expect(there()).toEqual([null, expect.stringMatching(/^removed from Avoid/)]);
    await undoFoodListMark(token); await server.sync(h);
    expect(here()).toEqual(["avoid", "hurt on 9/12"]); expect(there()).toEqual(["avoid", "hurt on 9/12"]);
  });
  it("without a connection says what is missing, and a second one finishes it", async () => {
    const token = await remove(); await server.sync(h); server.online = false;
    await expect(undoFoodListMark(token)).rejects.toThrow("Milk, whole is on your Avoid list again, but its note is not back yet. Check your connection, and try Undo again."); expect(here()[0]).toBe("avoid");
    server.online = true; await server.sync(h); await undoFoodListMark(token); expect(there()).toEqual(["avoid", "hurt on 9/12"]); await server.sync(h); expect(here()).toEqual(["avoid", "hurt on 9/12"]);
  });
  it.each([[1, "the removal"], [2, "the removal and the mark"]])("when %i of the two marks reaches the server while the note goes back (%s)", async (rounds) => {
    const token = await remove(), client = server.client as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> }, { rpc } = client; let first = true;
    client.rpc = async (name, args) => {
      if (name === "save_food_note" && first) {
        first = false;
        for (const { op_id, payload: p } of (await allOps(h)).slice(0, rounds)) server.mark({ p_name_norm: p.name_norm, p_status: p.status, p_note: p.note, p_rev: p.rev, p_op_id: op_id });
      }
      return rpc(name, args);
    };
    await undoFoodListMark(token); expect(there()).toEqual(["avoid", "hurt on 9/12"]); await server.sync(h); expect(here()).toEqual(["avoid", "hurt on 9/12"]);
  });
  it("keeps a note that they wrote since", async () => {
    const token = await remove(); await server.sync(h); await server.client.rpc("set_food_membership", { p_name_norm: "milk", p_status: "avoid", p_note: null, p_rev: 9, p_op_id: "own" });
    const rev = server.prefs.get(MILK)!.rev; await server.client.rpc("save_food_note", { p_food_ref_id: MILK, p_base_rev: rev, p_expected_note: server.prefs.get(MILK)!.note, p_note: "only raw milk" }); await server.sync(h);
    await undoFoodListMark(token); expect(there()).toEqual(["avoid", "only raw milk"]); await server.sync(h); expect(here()).toEqual(["avoid", "only raw milk"]);
  });
  it("leaves a newer choice alone", async () => {
    const token = await remove(); await server.sync(h); await server.client.rpc("set_food_membership", { p_name_norm: "milk", p_status: "eats", p_note: null, p_rev: 9, p_op_id: "own" }); await server.sync(h);
    await expect(undoFoodListMark(token)).rejects.toThrow("Milk, whole has changed since, so Undo left it alone."); expect(there()[0]).toBe("eats");
  });
  it("of a Favored food gives back an empty note", async () => {
    server.marks.clear(); server.prefs.clear(); server.add(MILK, "Milk, whole", "eats"); await server.sync(h);
    const token = await remove("remove_from_eats"); await server.sync(h); expect(there()).toEqual([null, expect.stringMatching(/^removed from Favored/)]);
    await undoFoodListMark(token); await server.sync(h); expect(here()).toEqual(["eats", undefined]); expect(there()).toEqual(["eats", null]);
  });
});
