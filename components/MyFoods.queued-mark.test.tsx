// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { FOOD_PREF_REFS_KEY } from "@/lib/foods/pref-ref-store";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood, tap } from "@/tests/helpers/coloc/components/_helpers-a";

const oats = makeFood();
const net = vi.hoisted(() => ({ online: false }));
const save = vi.hoisted(() => vi.fn());
const seeded = vi.hoisted(() => ({ foods: {} as Record<string, Food> }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  rpc: async (name: string, args: Record<string, unknown>) => {
    if (!net.online || name !== "set_food_membership") throw new TypeError("offline");
    return { data: { rev: args.p_rev, status: args.p_status, updated: 1, truncated: false }, error: null };
  },
}) }));
vi.mock("@/lib/foods/prefs-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/foods/prefs-client")>()), saveFoodEdits: save,
}));
vi.mock("@/lib/foods/eligible-client", async (orig) => {
  const actual = await orig<typeof import("@/lib/foods/eligible-client")>();
  const { foodRulesKey } = await import("@/lib/foods/rule-marks");
  const { foodRulesEpoch } = await import("@/lib/foods/rules-epoch");
  return { ...actual, loadEligibleLocalFoodIds: async (_a: unknown, f: Record<string, Food>) =>
    new actual.StampedEligibleSet(Object.keys(f), new Map(), foodRulesKey({ dietPrefs: { flags: [] } }), foodRulesEpoch()) };
});
vi.mock("@/lib/store", async (orig) => {
  const actual = await orig<typeof import("@/lib/store")>();
  const store = () => ({ ...actual.defaultStore(), foods: seeded.foods });
  const put = (f: Food) => { seeded.foods = { ...seeded.foods, [f.id]: f }; return store(); };
  return {
    ...actual, loadStore: store, upsertFood: put,
    setFoodStatus: (id: string, status: Food["status"]) => put({ ...seeded.foods[id], status }),
  };
});
vi.mock("@/components/AddFoodSheet", () => ({ default: ({ onAdd }: { onAdd: (f: Food) => void }) =>
  <button onClick={() => onAdd({ ...oats, id: "barley", name: "Barley" })}>Place Barley</button> }));

const { default: EatsFoods, AvoidFoods } = await import("./MyFoods");
beforeEach(async () => {
  const { userId } = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [userId]: { oats: { userRefId: "ref-oats" } } }));
  net.online = false; seeded.foods = { oats };
  save.mockReset().mockResolvedValue({ syncing: true, membership: null, saved: {} });
});
afterEach(cleanup);

it.each([false, true])("move to Avoid online=%s reports sync wording accurately", async (online) => {
  net.online = online; render(<EatsFoods />); tap("Edit Oats");
  await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Add to Avoid" })); });
  const expected = online ? "Oats moved to Avoid." : "Oats moved to Avoid. It will sync.";
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain(expected));
  if (online) expect(screen.getByRole("status").textContent).not.toContain("sync");
  else expect([screen.queryByRole("alert"), seeded.foods.oats.status]).toEqual([null, "avoid"]);
});

it.each([["Favorites", EatsFoods], ["Avoid", AvoidFoods]])("queued add to %s says on this phone and will sync", async (list, View) => {
  seeded.foods = {}; render(<View />);
  fireEvent.click((await screen.findAllByRole("button", { name: /^Add/ }))[0]);
  fireEvent.click(await screen.findByRole("button", { name: "Place Barley" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain(`Barley added to ${list} on this phone. It will sync.`));
});
