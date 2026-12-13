// @vitest-environment jsdom
/**
 * W13-F5 A3: a mark that is only queued yet is kept and says it will sync; it is never shown as a
 * failure, and one the server has answered does not say it.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { FOOD_PREF_REFS_KEY } from "@/lib/foods/pref-ref-store";
import { resetTestAccount } from "@/tests/helpers/account";

const oats = { id: "oats", name: "Oats", role: "carb", unit: "g", perUnit: { protein: 0.1, carbs: 0.6, fat: 0.07 },
  status: "eats", updatedAt: "2026-09-20T00:00:00.000Z" } as Food;
const net = vi.hoisted(() => ({ online: false }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({
  rpc: async (name: string, args: Record<string, unknown>) => {
    if (!net.online || name !== "set_food_membership") throw new TypeError("offline");
    return { data: { rev: args.p_rev, status: args.p_status, updated: 1, truncated: false }, error: null };
  } }) }));
const save = vi.hoisted(() => vi.fn());
vi.mock("@/lib/foods/prefs-client", async (original) => ({
  ...(await original<typeof import("@/lib/foods/prefs-client")>()), saveFoodEdits: save }));
// Every read clears every food, so the page's own rules notice is not on screen.
vi.mock("@/lib/foods/eligible-client", async (original) => {
  const actual = await original<typeof import("@/lib/foods/eligible-client")>();
  const { foodRulesKey } = await import("@/lib/foods/rule-marks");
  const { foodRulesEpoch } = await import("@/lib/foods/rules-epoch");
  return { ...actual, loadEligibleLocalFoodIds: async (_account: unknown, foods: Record<string, Food>) =>
    new actual.StampedEligibleSet(Object.keys(foods), new Map(), foodRulesKey({ dietPrefs: { flags: [] } }), foodRulesEpoch()) };
});
const seeded = vi.hoisted(() => ({ foods: {} as Record<string, Food> }));
vi.mock("@/lib/store", async (original) => {
  const actual = await original<typeof import("@/lib/store")>();
  const store = () => ({ ...actual.defaultStore(), foods: seeded.foods });
  const put = (food: Food) => { seeded.foods = { ...seeded.foods, [food.id]: food }; return store(); };
  return { ...actual, loadStore: store, upsertFood: put,
    setFoodStatus: (id: string, status: Food["status"]) => put({ ...seeded.foods[id], status }) };
});
// The add sheet's own flow has its specs; here it hands over one food.
vi.mock("@/components/AddFoodSheet", () => ({ default: ({ onAdd }: { onAdd: (food: Food) => void }) =>
  <button onClick={() => onAdd({ ...oats, id: "barley", name: "Barley" })}>Place Barley</button> }));
const { default: EatsFoods, AvoidFoods } = await import("./MyFoods");

beforeEach(async () => {
  const { userId } = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  // The phone knows this food's refs from an earlier mark.
  localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [userId]: { oats: { userRefId: "ref-oats" } } }));
  net.online = false;
  seeded.foods = { oats };
  save.mockReset().mockResolvedValue({ syncing: true, membership: null, saved: {} });
});
afterEach(cleanup);

async function moveToAvoid() {
  render(<EatsFoods />);
  fireEvent.click(screen.getByRole("button", { name: "Edit Oats" }));
  await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Add to Avoid" })); });
}

it("a move with no connection is kept and says it will sync", async () => {
  await moveToAvoid();
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Oats moved to Avoid. It will sync."));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(seeded.foods.oats.status).toBe("avoid");
});

it("a move the server answered does not say it", async () => {
  net.online = true;
  await moveToAvoid();
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Oats moved to Avoid."));
  expect(screen.getByRole("status").textContent).not.toContain("sync");
});

it.each([["Favorites", EatsFoods], ["Avoid", AvoidFoods]])(
  "a food added to %s whose mark is only queued says it is on this phone and will sync", async (list, View) => {
    seeded.foods = {};
    render(<View />);
    fireEvent.click((await screen.findAllByRole("button", { name: /^Add/ }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Place Barley" }));
    await waitFor(() => expect(screen.getByRole("status").textContent)
      .toContain(`Barley added to ${list} on this phone. It will sync.`));
  });
