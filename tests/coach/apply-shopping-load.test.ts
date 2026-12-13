// @vitest-environment jsdom
/** The list add is loaded at the tap (the home page's first load has no room for it). The load is a
 *  wait like any other: an account that takes over during it must not receive the first one's items. */
import { beforeEach, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";

import { applyBindingFor } from "@/lib/coach/actions/apply";

const add = vi.fn(async () => ({ status: "applied", token: {} }));
/** Registered per test: a mocked module that loaded once is not loaded again. */
const onLoad = (during: () => void) => vi.doMock("@/lib/coach/apply-shopping", () => {
  during();
  return { applyAddToShoppingList: add, undoAddToShoppingList: vi.fn() };
});

const tap = () => applyBindingFor("add_to_shopping_list")!.apply(
  { kind: "add_to_shopping_list", actionId: "a1", names: ["eggs"], flagged: [] } as never, { tz: "UTC" });

beforeEach(async () => { add.mockClear(); await resetTestAccount(); });

it("adds for the account that tapped", async () => {
  onLoad(() => {});
  await tap();
  expect(add).toHaveBeenCalledOnce();
});

it("writes nothing when the account changes while the module loads", async () => {
  onLoad(() => { unbindAccount(); bindAccount("22222222-2222-4222-8222-222222222222"); });
  await expect(tap()).rejects.toBeInstanceOf(AccountChanged);
  expect(add).not.toHaveBeenCalled();
});

it("says so, and writes nothing, when the module cannot be loaded", async () => {
  onLoad(() => { throw new Error("chunk"); });
  await expect(tap()).rejects.toThrow("Shopping did not load. Connect and try again.");
  expect(add).not.toHaveBeenCalled();
});
