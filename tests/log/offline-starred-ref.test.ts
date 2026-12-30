// @vitest-environment jsdom
/** A starred catalog food that was only ever scanned keeps its food reference: the star names it, without a network. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { listFavorites, rememberStarredRef, toggleFavorite } from "@/lib/favorites-client";
import { resetFoodRefCache, resolveFoodRef } from "@/lib/log-client";
import { resetTestAccount } from "@/tests/helpers/account";

vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ rpc: async () => ({ data: null, error: { message: "TypeError: Failed to fetch" } }) }) }));

const REF = "33333333-3333-4333-8333-333333333333";
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); localStorage.clear(); resetFoodRefCache(); });

const star = async () => {
  const h = await resetTestAccount();
  await toggleFavorite("food", REF, undefined, { name: "Synthetic bar", catalogFoodId: 7, revisionId: 1 });
  return { h, row: (await listFavorites())[0] };
};

it("resolves the reference offline from the star", async () => {
  const { h, row } = await star();
  expect(await resolveFoodRef(7, undefined, h)).toBeNull();
  await rememberStarredRef(row, h);
  expect(await resolveFoodRef(7, undefined, h)).toBe(REF);
});

it("takes nothing from a row of another account", async () => {
  const { row } = await star();
  const other = await resetTestAccount("99999999-9999-4999-8999-999999999999");
  await rememberStarredRef(row, other);
  expect(await resolveFoodRef(7, undefined, other)).toBeNull();
});
