// @vitest-environment jsdom
/** Two quick edits on one item both save: the second goes after the first, with the revision the first one got. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import ShoppingRoot from "@/components/ShoppingRoot";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { localToday } from "@/lib/shopping/labels";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { ShoppingLine } from "@/lib/shopping/types";
import { bindReady, chk, clickBtn, fill, held, mkLine, mkPeriod, OTHER_USER, tap, USER } from "./_s3_ui";

const api = vi.hoisted(() => ({ listShoppingPeriods: vi.fn(), getShoppingPeriod: vi.fn(), listPantry: vi.fn(), patchShoppingLine: vi.fn(), deleteShoppingLine: vi.fn() }));
vi.mock("@/lib/shopping-client", async (orig) => ({ ...(await orig<typeof import("@/lib/shopping-client")>()), ...api }));
vi.mock("@/lib/shopping/price-book-client", () => ({ loadOverrides: async () => new Map(), writeOverride: vi.fn() }));
vi.mock("@/lib/shopping/stores-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/shopping/stores-client")>()), loadStores: async () => [], importStores: async () => null,
}));
vi.mock("@/components/RuleReviewCard", () => ({ default: () => null }));

const WEEK = mkPeriod("p1", localToday(), addDays(localToday(), 6), "Week");
const soap = mkLine({ id: "soap", name: "Soap" }), noted = { ...soap, note: "green", revision: 2 };
const serve = (line: ShoppingLine) => api.getShoppingPeriod.mockResolvedValue({ period: WEEK, lines: [line], readComplete: true });
const sent = () => api.patchShoppingLine.mock.calls.map(([line, patch]) => [line.revision, patch]);
/** Saves a note, which stays on its way, and ticks the item. */
const noteThenTick = async () => {
  const first = held<ShoppingLine>();
  api.patchShoppingLine.mockReturnValueOnce(first.promise).mockResolvedValue({ ...noted, checked: true, revision: 3 });
  render(<ShoppingRoot />); await screen.findByRole("heading", { name: "Your list" });
  clickBtn("Details for Soap"); fill("Note", "green"); clickBtn("Save note"); tap(chk("Soap, to buy"));
  await act(async () => {});
  return first;
};

beforeEach(() => {
  bindReady(USER); for (const m of Object.values(api)) m.mockReset();
  api.listShoppingPeriods.mockResolvedValue([WEEK]); api.listPantry.mockResolvedValue([]); serve(soap);
});
afterEach(cleanup);

it("sends the second edit after the first, with the revision the first one saved", async () => {
  const first = await noteThenTick();
  expect(sent()).toEqual([[1, { note: "green" }]]);
  serve({ ...noted, revision: 7 }); // A change from another device that this edit did not see is not taken over.
  await act(async () => { first.resolve(noted); });
  await waitFor(() => expect(sent()).toEqual([[1, { note: "green" }], [2, { checked: true }]]));
});

it.each([
  ["remove", () => clickBtn("Remove Soap"), () => api.deleteShoppingLine],
  ["tick", () => tap(chk("Soap, to buy")), () => api.patchShoppingLine],
])("sends a %s of the old name as it was seen, not with the revision of a rename before it", async (_what, act2, sender) => {
  const first = held<ShoppingLine>();
  api.patchShoppingLine.mockReturnValueOnce(first.promise).mockRejectedValue(new Error("stale"));
  api.deleteShoppingLine.mockRejectedValue(new Error("stale"));
  render(<ShoppingRoot />); await screen.findByRole("heading", { name: "Your list" });
  clickBtn("Details for Soap"); fill("Name", "Shampoo"); clickBtn("Save name"); act2();
  await act(async () => {});
  const calls = sender().mock.calls.length;
  await act(async () => { first.resolve({ ...soap, name: "Shampoo", revision: 2 }); });
  await waitFor(() => expect(sender().mock.calls.length).toBe(calls + 1));
  expect(sender().mock.calls.at(-1)![0]).toMatchObject({ name: "Soap", revision: 1 });
});

it("does not send the second edit for another account", async () => {
  const first = await noteThenTick();
  act(() => { unbindAccount(); markAccountReady(bindAccount(OTHER_USER)); });
  await act(async () => { first.resolve(noted); });
  expect(sent()).toEqual([[1, { note: "green" }]]);
});
