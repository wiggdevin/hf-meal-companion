// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({ accountFetch: vi.fn() }));
vi.mock("@/lib/device/account", async (orig) => {
  const real = await orig<typeof import("@/lib/device/account")>();
  spies.accountFetch.mockImplementation(real.accountFetch);
  return { ...real, accountFetch: spies.accountFetch };
});
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { deleteShoppingPeriod, renameShoppingPeriod } from "@/lib/shopping/list-client";
import { ShoppingRequestFailed, ShoppingStaleRevision } from "@/lib/shopping-client";
import { errOf, sentCall, stubJson } from "./_s3_ui";

const [PERIOD, REQ] = ["00000000-0000-4000-8000-0000000000f1", "00000000-0000-4000-8000-0000000000e1"];
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); spies.accountFetch.mockClear(); });
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("renameShoppingPeriod & deleteShoppingPeriod", () => {
  it("PATCHes trimmed/blank/null titles with handle & encoded id, DELETEs on commit budget, and maps errors", async () => {
    const s1 = stubJson(200, { period: { id: PERIOD, title: "Weekly shop", revision: 4 } });
    expect(await renameShoppingPeriod(PERIOD, "  Weekly shop ", 3, REQ)).toMatchObject({ id: PERIOD, title: "Weekly shop", revision: 4 });
    const r1 = sentCall(s1);
    expect([r1.url, r1.init.method, r1.init.cache, new Headers(r1.init.headers).get("content-type"),
      r1.body, spies.accountFetch.mock.calls[0][3]]).toEqual([`/api/shopping/periods/${PERIOD}`, "PATCH", "no-store",
      "application/json", { expectedRevision: 3, requestId: REQ, patch: { title: "Weekly shop" } }, { budget: "commit" }]);
    stubJson(200, { period: { id: PERIOD, title: "x", revision: 2 } }); const h = accountHandle();
    await renameShoppingPeriod(PERIOD, "x", 1, REQ, h); expect(spies.accountFetch.mock.calls[1][0]).toBe(h);
    for (const [t, rev] of [["   ", 1], [null, 2]] as const) {
      const s = stubJson(200, { period: { id: PERIOD, title: null } }); await renameShoppingPeriod(PERIOD, t, rev, REQ);
      expect(sentCall(s).body).toEqual({ expectedRevision: rev, requestId: REQ, patch: { title: null } });
    }
    const enc = stubJson(200, { period: { id: "a/b" } }); await renameShoppingPeriod("a/b", "x", 1, REQ);
    expect(sentCall(enc).url).toBe("/api/shopping/periods/a%2Fb"); spies.accountFetch.mockClear();
    const d = stubJson(200, { deleted: true }); await expect(deleteShoppingPeriod(PERIOD, 5, REQ)).resolves.toBeUndefined();
    const rd = sentCall(d);
    expect([rd.url, rd.init.method, rd.init.cache, rd.body, spies.accountFetch.mock.calls[0][3]])
      .toEqual([`/api/shopping/periods/${PERIOD}`, "DELETE", "no-store", { expectedRevision: 5, requestId: REQ }, { budget: "commit" }]);
    stubJson(409, { error: "stale_revision" });
    await expect(renameShoppingPeriod(PERIOD, "x", 1, REQ)).rejects.toBeInstanceOf(ShoppingStaleRevision);
    stubJson(404, { error: "not_found" });
    expect(await errOf(renameShoppingPeriod(PERIOD, "x", 1, REQ)))
      .toMatchObject({ status: 404, message: "This list is gone. Refresh your lists." });
    stubJson(400, { error: "bad_request" }); expect(await errOf(renameShoppingPeriod(PERIOD, "x", 1, REQ))).toMatchObject({ status: 400 });
    stubJson(409, { error: "stale_revision" });
    await expect(deleteShoppingPeriod(PERIOD, 1, REQ)).rejects.toBeInstanceOf(ShoppingStaleRevision);
    stubJson(404, { error: "not_found" }); const gone = await errOf(deleteShoppingPeriod(PERIOD, 1, REQ));
    expect([gone instanceof ShoppingRequestFailed, gone instanceof ShoppingStaleRevision,
      (gone as ShoppingRequestFailed).status]).toEqual([true, false, 404]);
    stubJson(503, { error: "shopping_unavailable" });
    expect(await errOf(deleteShoppingPeriod(PERIOD, 1, REQ)))
      .toMatchObject({ status: 503, message: "That didn't save (503). Try again." });
  });
});
