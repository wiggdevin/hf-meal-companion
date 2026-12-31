// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { withWebLocks } from "./fixtures/web-locks";

const access = vi.hoisted(() => ({ enabled: vi.fn(async (_account?: unknown) => true) }));
vi.mock("@/lib/recipe-access-client", () => ({
  recipeAccessForCurrentAccount: (account?: unknown) => access.enabled(account),
}));
type Line = { id: string; name: string; revision?: number };
type AddAnswer = { lines: Line[]; failed: string[]; uncertain: string[]; created?: Map<string, string> };
const client = vi.hoisted(() => ({
  add: vi.fn(async (_names: string[], _today: string, _tz: string, _ids?: string[], _account?: unknown) =>
    ({ lines: [] as Line[], failed: [] as string[], uncertain: [] as string[] }) as AddAnswer),
  del: vi.fn(async (_line: unknown, _account?: unknown) => undefined),
  list: vi.fn(async (_periodId: string, _account?: unknown) => ({ period: null, lines: [] as unknown[] })),
}));
vi.mock("@/lib/shopping-client", async () => {
  const real = await vi.importActual<typeof import("@/lib/shopping-client")>("@/lib/shopping-client");
  return {
    shoppingAnswerStatus: real.shoppingAnswerStatus, shoppingRefused: real.shoppingRefused,
    ShoppingRequestFailed: real.ShoppingRequestFailed, ShoppingStaleRevision: real.ShoppingStaleRevision, shoppingGone: real.shoppingGone,
    addToCurrentShoppingList: async (names: string[], today: string, tz: string, ids?: string[], account?: unknown) => {
      const answer = await client.add(names, today, tz, ids, account);
      return { created: new Map(answer.lines.map((line) => [line.id, line.name])), ...answer };
    },
    deleteShoppingLine: (line: unknown, account?: unknown) => client.del(line, account),
    getShoppingPeriod: (periodId: string, account?: unknown) => client.list(periodId, account),
  };
});

import { ShoppingRequestFailed, ShoppingStaleRevision } from "@/lib/shopping-client";
import {
  applyAddToShoppingList, SHOPPING_SWITCH_PARTIAL_REASON, SHOPPING_UNAVAILABLE_REASON, undoAddToShoppingList,
} from "@/lib/coach/apply-shopping";

const CTX = { tz: "America/Denver" };
const action = { kind: "add_to_shopping_list" as const, names: ["eggs", "oat milk"], actionId: "a1", flagged: [] as string[] };
const mkLine = (id: string, name: string) => ({
  id, periodId: "p1", origin: "manual" as const, name, identity: null, category: "manual" as const,
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown" as const, sources: [], pinned: false, checked: false, note: null, revision: 1,
});
const LINES = [mkLine("l1", "eggs"), mkLine("l2", "oat milk")];
const RETRY_FAIL = { status: "failed", reason: "Those items did not save. Try again." };
const UNCERTAIN_MSG = (name: string) =>
  `I couldn't confirm that every item saved. ${name} may still be on your list, and this card can't undo it. `
  + "Check Shopping and remove it there.";
const partial = (lines: Line[] = [LINES[0]], failed = ["oat milk"], uncertain: string[] = [], created?: Map<string, string>) =>
  client.add.mockResolvedValueOnce({ lines, failed, uncertain, ...(created ? { created } : {}) });
const partialThenEmpty = (uncertain: string[] = [], lines: Line[] = [LINES[0]]) => {
  partial(lines, ["oat milk"], uncertain); partial([], ["oat milk"], uncertain);
};
const apply = (a = action, ctx = CTX) => applyAddToShoppingList(a, ctx);
const idsOf = (call: number) => client.add.mock.calls[call][3];

let bound: AccountHandle;
beforeEach(() => {
  unbindAccount(); bound = bindAccount(TEST_USER);
  access.enabled.mockReset().mockResolvedValue(true);
  client.add.mockReset().mockResolvedValue({ lines: LINES, failed: [], uncertain: [] });
  client.del.mockReset().mockResolvedValue(undefined);
  client.list.mockReset().mockResolvedValue({ period: null, lines: [] });
  localStorage.clear(); withWebLocks();
});
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("applyAddToShoppingList", () => {
  it("gates on Shopping access and adds items for today in the account's zone", async () => {
    access.enabled.mockResolvedValueOnce(false);
    expect(await apply()).toEqual({ status: "failed", reason: SHOPPING_UNAVAILABLE_REASON });
    expect(client.add).not.toHaveBeenCalled();
    access.enabled.mockResolvedValueOnce(true);
    const res = await apply(action, { ...CTX, now: new Date("2026-10-02T12:00:00Z") } as typeof CTX);
    expect(client.add).toHaveBeenCalledWith(["eggs", "oat milk"], "2026-10-02", "America/Denver",
      [expect.any(String), expect.any(String)], bound);
    expect(res).toEqual({ status: "applied", token: { kind: "add_to_shopping_list", lines: LINES } });
  });

  it("retries failed items under their first request id, and rolls back on failure", async () => {
    partial(); partial([LINES[1]], []);
    expect(await apply()).toEqual({ status: "applied", token: { kind: "add_to_shopping_list", lines: LINES } });
    const [first, retry] = client.add.mock.calls;
    expect(retry).toEqual([["oat milk"], expect.any(String), "America/Denver", [first[3]![1]], bound]);
    for (const setup of [() => partial([], ["oat milk"]), () => client.add.mockRejectedValueOnce(new Error("offline"))]) {
      client.del.mockClear(); partial(); setup();
      expect(await apply()).toEqual(RETRY_FAIL);
      expect(client.del).toHaveBeenCalledWith(LINES[0], bound);
    }
  });
});

describe("account switches part-way (audit 2026-10-08 §4)", () => {
  it("captures one account handle across gate, retry, and rollback", async () => {
    partialThenEmpty(); await apply();
    expect(access.enabled).toHaveBeenCalledWith(bound);
    expect(client.add.mock.calls.map((c) => c[4])).toEqual([bound, bound]);
    expect(client.del.mock.calls.map((c) => c[1])).toEqual([bound]);
    client.add.mockClear();
    client.add.mockImplementationOnce(async () => {
      unbindAccount(); bindAccount("other-user"); return { lines: [LINES[0]], failed: ["oat milk"], uncertain: [] };
    });
    await apply();
    expect(client.add.mock.calls[1]?.[4]).toEqual(bound);
  });

  it.each([
    ["retry", () => { partial(); client.add.mockRejectedValueOnce(new AccountChanged()); }, SHOPPING_SWITCH_PARTIAL_REASON],
    ["first try", () => client.add.mockRejectedValueOnce(new AccountChanged()), SHOPPING_SWITCH_PARTIAL_REASON],
    ["access check", () => access.enabled.mockRejectedValueOnce(new AccountChanged()), new AccountChanged().message],
    ["fetch error after switch", () => {
      partial();
      client.add.mockImplementationOnce(async () => {
        unbindAccount(); bindAccount("other-user"); throw new TypeError("Failed to fetch");
      });
    }, SHOPPING_SWITCH_PARTIAL_REASON],
    ["rollback", () => { partialThenEmpty(); client.del.mockRejectedValueOnce(new AccountChanged()); }, SHOPPING_SWITCH_PARTIAL_REASON],
  ])("rethrows AccountChanged on %s", async (label, setup, message) => {
    setup();
    const err = await apply().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AccountChanged);
    expect((err as Error).message).toBe(message);
    expect((err as Error).message).not.toMatch(/eggs/);
    if (label === "access check") expect(client.add).not.toHaveBeenCalled();
    else if (label !== "rollback") expect(client.del).not.toHaveBeenCalled();
  });
});

describe("rollback failures and uncertainty (W020)", () => {
  it("names lines still on the list and distinguishes kept from uncertain lines", async () => {
    partialThenEmpty(); client.del.mockRejectedValueOnce(new ShoppingRequestFailed("Too many requests", 429));
    expect(await apply()).toEqual({ status: "failed",
      reason: "Not every item saved. eggs is still on your list, and this card can't undo it. Remove it in Shopping." });
    localStorage.clear();
    partialThenEmpty([], [LINES[0], mkLine("l3", "rice")]);
    client.del.mockRejectedValue(new ShoppingRequestFailed("Too many requests", 429));
    expect(await apply({ ...action, names: ["eggs", "oat milk", "rice"] })).toEqual({ status: "failed",
      reason: "Not every item saved. eggs and rice are still on your list, and this card can't undo them. Remove them in Shopping." });
    localStorage.clear();
    partialThenEmpty(["oat milk"]);
    client.del.mockReset().mockRejectedValueOnce(new ShoppingRequestFailed("Too many requests", 429));
    expect(await apply()).toEqual({ status: "failed",
      reason: "I couldn't confirm that every item saved. eggs is still on your list, and oat milk may be too. "
        + "This card can't undo them. Check Shopping and remove them there." });
  });

  it.each([
    ["neither try answers", () => partialThenEmpty(["oat milk"]), UNCERTAIN_MSG("oat milk"), true],
    ["retry cannot run after unanswered first try", () => {
      partial([LINES[0]], ["oat milk"], ["oat milk"]); client.add.mockRejectedValueOnce(new Error("offline"));
    }, UNCERTAIN_MSG("oat milk"), true],
    ["no Web Locks", () => { vi.stubGlobal("navigator", { onLine: true }); partialThenEmpty(); }, UNCERTAIN_MSG("eggs"), false],
    ["rollback delete unanswered", () => {
      partialThenEmpty(); client.del.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    }, UNCERTAIN_MSG("eggs"), true],
  ])("reports uncertainty when %s", async (_l, setup, reason, shouldDel) => {
    setup(); expect(await apply()).toEqual({ status: "failed", reason });
    if (shouldDel) expect(client.del).toHaveBeenCalledWith(LINES[0], bound);
    else expect(client.del).not.toHaveBeenCalled();
  });

  it("keeps uncertainty until saved, and uses plain retry line for 404 or clean rollback", async () => {
    const maybe = { status: "failed", reason: UNCERTAIN_MSG("oat milk") };
    partial([LINES[0]], ["oat milk"], ["oat milk"]); partial([], ["oat milk"]);
    expect(await apply()).toEqual(maybe);
    client.add.mockResolvedValue({ lines: [], failed: ["eggs", "oat milk"], uncertain: [] });
    expect(await apply()).toEqual(maybe);
    client.add.mockResolvedValue({ lines: LINES, failed: [], uncertain: [] });
    expect((await apply()).status).toBe("applied");
    client.add.mockResolvedValue({ lines: [], failed: ["eggs", "oat milk"], uncertain: [] });
    expect(await apply()).toEqual(RETRY_FAIL);

    client.add.mockReset();
    for (const setup of [() => client.del.mockRejectedValueOnce(new ShoppingRequestFailed("Shopping item not found.", 404)), () => {}]) {
      partialThenEmpty(); setup(); expect(await apply()).toEqual(RETRY_FAIL);
    }
  });
});

describe("reapplying the same card (JG-004) and undo", () => {
  it("keeps stable ids per account/card, rolls back only new lines, and retains removed-by-other ids", async () => {
    await apply(); localStorage.clear(); await apply(); await apply({ ...action, actionId: "a2" });
    unbindAccount(); bindAccount("22222222-2222-4222-8222-222222222222"); await apply();
    expect(new Set(idsOf(0)).size).toBe(2);
    expect(idsOf(1)).toEqual(idsOf(0));
    expect(new Set([0, 2, 3].flatMap((c) => idsOf(c)!)).size).toBe(6);
    expect(client.list).not.toHaveBeenCalled();

    client.add.mockReset();
    partialThenEmpty(["oat milk"]);
    expect((await apply()).status).toBe("failed");
    expect((await apply()).status).toBe("applied");
    expect(idsOf(2)![0]).not.toBe(idsOf(0)![0]);
    expect(idsOf(2)![1]).toBe(idsOf(0)![1]);
    expect((await apply()).status).toBe("applied");
    expect(idsOf(3)).toEqual(idsOf(2));

    client.add.mockReset();
    partialThenEmpty(); client.del.mockRejectedValueOnce(new ShoppingRequestFailed("Shopping item not found.", 404));
    expect((await apply()).status).toBe("failed");
    await apply();
    expect(idsOf(2)).toEqual(idsOf(0));
  });

  it("handles removed, edited, unreadable, switched, and pre-existing lines", async () => {
    client.add.mockResolvedValue({ lines: LINES.map((l) => ({ ...l, revision: 2 })), failed: [], uncertain: [] });
    expect(await apply()).toEqual({ status: "failed",
      reason: "eggs and oat milk are no longer on your list. Ask again to add them back." });
    expect(client.list).toHaveBeenCalledWith("p1", bound);
    expect(client.del).not.toHaveBeenCalled();

    const edited = { ...LINES[0], revision: 2, note: "the brown ones" };
    client.add.mockResolvedValue({ lines: [edited, LINES[1]], failed: [], uncertain: [], created: new Map() });
    client.list.mockResolvedValue({ period: null, lines: [edited, LINES[1]] });
    expect(await apply()).toEqual({ status: "applied", token: { kind: "add_to_shopping_list", lines: [LINES[1]] },
      notices: ["eggs changed on your list since, so Undo leaves it there."] });

    const checked = { ...LINES[0], revision: 2, checked: true };
    client.add.mockResolvedValue({ lines: [checked, { ...LINES[1], revision: 3 }], failed: [], uncertain: [] });
    client.list.mockResolvedValue({ period: null, lines: [checked] });
    expect(await apply()).toEqual({ status: "applied", notices: [
      "oat milk is no longer on your list, so it was left off.",
      "This card was used before, and it was saved then. Nothing was changed now.",
    ] });

    client.add.mockResolvedValue({ lines: [{ ...LINES[0], revision: 2 }, LINES[1]], failed: [], uncertain: [] });
    client.list.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await apply()).toEqual({ status: "failed", reason: "Could not check your list. Try again." });
    expect(client.del).not.toHaveBeenCalled();

    client.list.mockClear();
    client.add.mockImplementationOnce(async () => {
      unbindAccount(); bindAccount("other-user"); return { lines: [{ ...LINES[0], revision: 2 }], failed: [], uncertain: [] };
    });
    await expect(apply()).rejects.toBeInstanceOf(AccountChanged);
    expect(client.list).not.toHaveBeenCalled();

    for (const revision of [1, 2]) {
      client.del.mockClear(); partial([{ ...LINES[0], revision }], ["oat milk"], [], new Map()); partial([], ["oat milk"]);
      expect(await apply()).toEqual({ status: "failed", reason: UNCERTAIN_MSG("eggs") });
      expect(client.del).not.toHaveBeenCalled();
    }
  });

  it("undo counts a line that is gone as undone, and names one that changed", async () => {
    const token = { kind: "add_to_shopping_list" as const, lines: LINES };
    client.del.mockRejectedValueOnce(new ShoppingRequestFailed("gone", 404)); await expect(undoAddToShoppingList(token)).resolves.toBeUndefined();
    client.del.mockRejectedValueOnce(new ShoppingStaleRevision()); await expect(undoAddToShoppingList(token)).rejects.toThrow(`${LINES[0].name} changed on your list since, so Undo left it there.`);
  });
  it("undo deletes every created line and is a no-op for empty lines", async () => {
    await undoAddToShoppingList({ kind: "add_to_shopping_list", lines: LINES });
    expect(client.del).toHaveBeenCalledTimes(2);
    expect(client.del).toHaveBeenCalledWith(LINES[0], bound);
    expect(client.del).toHaveBeenCalledWith(LINES[1], bound);
    client.del.mockClear();
    await expect(undoAddToShoppingList({ kind: "add_to_shopping_list", lines: [] })).resolves.toBeUndefined();
    expect(client.del).not.toHaveBeenCalled();
  });
});
