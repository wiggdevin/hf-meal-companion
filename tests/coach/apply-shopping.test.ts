// @vitest-environment jsdom
/**
 * `add_to_shopping_list`'s apply and Undo (owner ask 2026-10-02). The write itself —
 * `addToCurrentShoppingList` finding or creating this week's list — is tested against the real
 * client in tests/shopping/ui-client.test.ts; this covers the binding: the access gate, the date
 * it hands the write, and Undo deleting every line it created.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { withWebLocks } from "./fixtures/web-locks";

const access = vi.hoisted(() => ({ enabled: vi.fn(async (_account?: unknown) => true) }));
vi.mock("@/lib/recipe-access-client", () => ({
  recipeAccessForCurrentAccount: (account?: unknown) => access.enabled(account),
}));

type Line = { id: string; name: string; revision?: number };
/** `created` left out: this call made every line it answers (a first run). */
type AddAnswer = { lines: Line[]; failed: string[]; uncertain: string[]; created?: Map<string, string> };
const client = vi.hoisted(() => ({
  add: vi.fn(async (_names: string[], _today: string, _tz: string, _ids?: string[], _account?: unknown) =>
    ({ lines: [] as Line[], failed: [] as string[], uncertain: [] as string[] }) as AddAnswer),
  del: vi.fn(async (_line: unknown, _account?: unknown) => undefined),
  list: vi.fn(async (_periodId: string, _account?: unknown) => ({ period: null, lines: [] as unknown[] })),
}));
vi.mock("@/lib/shopping-client", async () => {
  const real = await vi.importActual<typeof import("@/lib/shopping-client")>("@/lib/shopping-client");
  return { shoppingAnswerStatus: real.shoppingAnswerStatus, shoppingRefused: real.shoppingRefused,
    ShoppingRequestFailed: real.ShoppingRequestFailed,
  addToCurrentShoppingList: async (names: string[], today: string, tz: string, ids?: string[], account?: unknown) => {
    const answer = await client.add(names, today, tz, ids, account);
    return { created: new Map(answer.lines.map((line) => [line.id, line.name])), ...answer };
  },
  deleteShoppingLine: (line: unknown, account?: unknown) => client.del(line, account),
  getShoppingPeriod: (periodId: string, account?: unknown) => client.list(periodId, account),
  };
});

import { ShoppingRequestFailed } from "@/lib/shopping-client";
import { applyAddToShoppingList, SHOPPING_SWITCH_PARTIAL_REASON, SHOPPING_UNAVAILABLE_REASON,
  undoAddToShoppingList } from "@/lib/coach/apply-shopping";

const action = { kind: "add_to_shopping_list" as const, names: ["eggs", "oat milk"],
  actionId: "a1", flagged: [] as string[] };

const LINES = [
  { id: "l1", periodId: "p1", origin: "manual" as const, name: "eggs", identity: null,
    category: "manual" as const, needGrams: null, confirmedStockGrams: null, buyGrams: null,
    packageGrams: null, purchaseConversionStatus: "unknown" as const, sources: [], pinned: false,
    checked: false, note: null, revision: 1 },
  { id: "l2", periodId: "p1", origin: "manual" as const, name: "oat milk", identity: null,
    category: "manual" as const, needGrams: null, confirmedStockGrams: null, buyGrams: null,
    packageGrams: null, purchaseConversionStatus: "unknown" as const, sources: [], pinned: false,
    checked: false, note: null, revision: 1 },
];

let bound: AccountHandle;
beforeEach(() => {
  unbindAccount();
  bound = bindAccount(TEST_USER);
  access.enabled.mockReset().mockResolvedValue(true);
  client.add.mockReset().mockResolvedValue({ lines: LINES, failed: [], uncertain: [] });
  client.del.mockReset().mockResolvedValue(undefined);
  client.list.mockReset().mockResolvedValue({ period: null, lines: [] });
  localStorage.clear();
  withWebLocks();
});
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("applyAddToShoppingList", () => {
  it("fails with a clear reason, and writes nothing, when Shopping is not available", async () => {
    access.enabled.mockResolvedValue(false);
    const result = await applyAddToShoppingList(action, { tz: "America/Denver" });
    expect(result).toEqual({ status: "failed", reason: SHOPPING_UNAVAILABLE_REASON });
    expect(client.add).not.toHaveBeenCalled();
  });

  it("adds every named item to the list covering today, in the account's timezone", async () => {
    const now = new Date("2026-10-02T12:00:00Z");
    const result = await applyAddToShoppingList(action, { tz: "America/Denver", now });
    expect(client.add).toHaveBeenCalledWith(["eggs", "oat milk"], "2026-10-02", "America/Denver",
      [expect.any(String), expect.any(String)], bound);
    expect(result).toEqual({ status: "applied",
      token: { kind: "add_to_shopping_list", lines: LINES } });
  });
});

describe("applyAddToShoppingList: a partial add", () => {
  it("retries what failed once and keeps one Undo for everything", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [LINES[1]], failed: [], uncertain: [] });
    const result = await applyAddToShoppingList(action, { tz: "America/Denver" });
    expect(client.add).toHaveBeenLastCalledWith(["oat milk"], expect.any(String), "America/Denver",
      [expect.any(String)], bound);
    expect(result).toEqual({ status: "applied", token: { kind: "add_to_shopping_list", lines: LINES } });
  });

  it("takes the saved part back and fails when an item still does not save", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" }))
      .toEqual({ status: "failed", reason: "Those items did not save. Try again." });
    expect(client.del).toHaveBeenCalledWith(LINES[0], bound);
  });

  it("retries an item under its first request id, so a lost answer cannot add it twice (DeepSeek round 9)",
    async () => {
      client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
        .mockResolvedValueOnce({ lines: [LINES[1]], failed: [], uncertain: [] });
      await applyAddToShoppingList(action, { tz: "America/Denver" });
      const [first, retry] = client.add.mock.calls;
      expect(retry[3]).toEqual([first[3]![1]]);
    });

  it("takes the saved part back when the retry itself throws (DeepSeek round 9)", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockRejectedValueOnce(new Error("offline"));
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" }))
      .toEqual({ status: "failed", reason: "Those items did not save. Try again." });
    expect(client.del).toHaveBeenCalledWith(LINES[0], bound);
  });
});

describe("applyAddToShoppingList: an account switch part-way (audit 2026-10-08 §4)", () => {
  it("runs the gate, both tries and the rollback as the one account captured at the start", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    await applyAddToShoppingList(action, { tz: "America/Denver" });
    expect(access.enabled).toHaveBeenCalledWith(bound);
    expect(client.add.mock.calls.map((call) => call[4])).toEqual([bound, bound]);
    expect(client.del.mock.calls.map((call) => call[1])).toEqual([bound]);
  });

  it("does not retry under the new account: the retry still carries the first account's handle", async () => {
    client.add.mockImplementationOnce(async () => {
      unbindAccount(); bindAccount("other-user");
      return { lines: [LINES[0]], failed: ["oat milk"], uncertain: [] };
    });
    await applyAddToShoppingList(action, { tz: "America/Denver" });
    expect(client.add.mock.calls[1]?.[4]).toEqual(bound);
  });

  it("rethrows AccountChanged and rolls nothing back under another account", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockRejectedValueOnce(new AccountChanged());
    await expect(applyAddToShoppingList(action, { tz: "America/Denver" }))
      .rejects.toBeInstanceOf(AccountChanged);
    expect(client.del).not.toHaveBeenCalled();
  });

  it("says when lines saved before the switch stay behind, with no Undo (W020)", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockRejectedValueOnce(new AccountChanged());
    const error = await applyAddToShoppingList(action, { tz: "America/Denver" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccountChanged);
    expect((error as Error).message).toBe(SHOPPING_SWITCH_PARTIAL_REASON);
    // No item names: the card may already be in front of the account that took over.
    expect((error as Error).message).not.toMatch(/eggs/);
  });

  it("reports a possible partial add when the switch lands inside the first try", async () => {
    // The try may have saved a line before it threw: its answer is lost, so the card says "may".
    client.add.mockRejectedValueOnce(new AccountChanged());
    const error = await applyAddToShoppingList(action, { tz: "America/Denver" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccountChanged);
    expect((error as Error).message).toBe(SHOPPING_SWITCH_PARTIAL_REASON);
    expect(client.del).not.toHaveBeenCalled();
  });

  it("keeps the plain AccountChanged when the switch lands during the access check", async () => {
    access.enabled.mockRejectedValueOnce(new AccountChanged());
    const error = await applyAddToShoppingList(action, { tz: "America/Denver" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccountChanged);
    expect((error as Error).message).toBe(new AccountChanged().message);
    expect(client.add).not.toHaveBeenCalled();
  });

  it("rejects when a request fails for another reason after the account switched", async () => {
    // A fetch that rejects after the switch skips accountFetch's own post-answer check: the saved
    // line belongs to the account that left, so nothing is rolled back under the new one.
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockImplementationOnce(async () => {
        unbindAccount(); bindAccount("other-user");
        throw new TypeError("Failed to fetch");
      });
    const error = await applyAddToShoppingList(action, { tz: "America/Denver" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccountChanged);
    expect((error as Error).message).toBe(SHOPPING_SWITCH_PARTIAL_REASON);
    expect(client.del).not.toHaveBeenCalled();
  });

  it("names nothing when the switch lands during the rollback", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    client.del.mockRejectedValueOnce(new AccountChanged());
    const error = await applyAddToShoppingList(action, { tz: "America/Denver" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AccountChanged);
    expect((error as Error).message).toBe(SHOPPING_SWITCH_PARTIAL_REASON);
  });
});

describe("applyAddToShoppingList: a rollback that cannot take every line back (W020)", () => {
  it("names the lines still on the list and says the card cannot undo them", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    client.del.mockRejectedValueOnce(new ShoppingRequestFailed("Too many requests", 429));
    const result = await applyAddToShoppingList(action, { tz: "America/Denver" });
    expect(result).toEqual({ status: "failed",
      reason: "Not every item saved. eggs is still on your list, and this card can't undo it. "
        + "Remove it in Shopping." });
  });

  it("names every line left behind", async () => {
    const three = { ...action, names: ["eggs", "oat milk", "rice"] };
    const rice = { ...LINES[1], id: "l3", name: "rice" };
    client.add.mockResolvedValueOnce({ lines: [LINES[0], rice], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    client.del.mockRejectedValue(new ShoppingRequestFailed("Too many requests", 429));
    const result = await applyAddToShoppingList(three, { tz: "America/Denver" });
    expect(result).toEqual({ status: "failed",
      reason: "Not every item saved. eggs and rice are still on your list, and this card can't undo them. "
        + "Remove them in Shopping." });
  });

  it("says an item may still be on the list when neither try read an answer for it", async () => {
    // The add committed both times but each answer was lost: it may be on the list, with no Undo.
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: ["oat milk"] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: ["oat milk"] });
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" })).toEqual({ status: "failed",
      reason: "I couldn't confirm that every item saved. oat milk may still be on your list, and this card can't undo it. "
        + "Check Shopping and remove it there." });
    expect(client.del).toHaveBeenCalledWith(LINES[0], bound);
  });

  it("keeps an unanswered first try as uncertain when the retry cannot run", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: ["oat milk"] })
      .mockRejectedValueOnce(new Error("offline"));
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" })).toEqual({ status: "failed",
      reason: "I couldn't confirm that every item saved. oat milk may still be on your list, and this card can't undo it. "
        + "Check Shopping and remove it there." });
  });

  it("keeps a lost answer uncertain when the retry is turned away, until a try saves the item", async () => {
    const maybe = { status: "failed", reason: "I couldn't confirm that every item saved. oat milk may still be on your list, "
      + "and this card can't undo it. Check Shopping and remove it there." };
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: ["oat milk"] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] }); // a 429
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" })).toEqual(maybe);
    // The next tap of the card is turned away altogether: the first answer is still unknown.
    client.add.mockResolvedValue({ lines: [], failed: ["eggs", "oat milk"], uncertain: [] });
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" })).toEqual(maybe);
    client.add.mockResolvedValue({ lines: LINES, failed: [], uncertain: [] });
    expect((await applyAddToShoppingList(action, { tz: "America/Denver" })).status).toBe("applied");
    client.add.mockResolvedValue({ lines: [], failed: ["eggs", "oat milk"], uncertain: [] });
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" }))
      .toEqual({ status: "failed", reason: "Those items did not save. Try again." });
  });

  it("leaves a saved line alone, and names it, where the browser has no Web Locks", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" })).toEqual({ status: "failed",
      reason: "I couldn't confirm that every item saved. eggs may still be on your list, and this card can't undo it. "
        + "Check Shopping and remove it there." });
    expect(client.del).not.toHaveBeenCalled();
  });

  it("says a line may still be on the list when its rollback delete read no answer", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    client.del.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" })).toEqual({ status: "failed",
      reason: "I couldn't confirm that every item saved. eggs may still be on your list, and this card can't undo it. "
        + "Check Shopping and remove it there." });
  });

  it("names kept and uncertain lines apart", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: ["oat milk"] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: ["oat milk"] });
    client.del.mockRejectedValueOnce(new ShoppingRequestFailed("Too many requests", 429));
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" })).toEqual({ status: "failed",
      reason: "I couldn't confirm that every item saved. eggs is still on your list, and oat milk may be too. "
        + "This card can't undo them. Check Shopping and remove them there." });
  });

  it("says nothing of a line that is gone already (404)", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    client.del.mockRejectedValueOnce(new ShoppingRequestFailed("Shopping item not found.", 404));
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" }))
      .toEqual({ status: "failed", reason: "Those items did not save. Try again." });
  });

  it("keeps the plain retry line when every saved line was taken back", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    expect(await applyAddToShoppingList(action, { tz: "America/Denver" }))
      .toEqual({ status: "failed", reason: "Those items did not save. Try again." });
  });
});

/** JG-004: the request id comes from the account, the card and the item. The server answers a
 *  request id it has seen with that same row, at its current revision, also when it was removed. */
describe("applyAddToShoppingList: the same card applied again (JG-004)", () => {
  const ctx = { tz: "America/Denver" };
  const idsOf = (call: number) => client.add.mock.calls[call][3];

  it("sends the same id per item every time, and other ids for another card or account", async () => {
    await applyAddToShoppingList(action, ctx);
    localStorage.clear();
    await applyAddToShoppingList(action, ctx);
    await applyAddToShoppingList({ ...action, actionId: "a2" }, ctx);
    unbindAccount(); bindAccount("22222222-2222-4222-8222-222222222222");
    await applyAddToShoppingList(action, ctx);
    expect(new Set(idsOf(0)).size).toBe(2);
    expect(idsOf(1)).toEqual(idsOf(0));
    expect(new Set([0, 2, 3].flatMap((call) => idsOf(call)!)).size).toBe(6);
    // Nothing had changed on the list (revision 1), so no extra read was made.
    expect(client.list).not.toHaveBeenCalled();
  });

  it("says the items are no longer on the list, not who took them off (review 15)", async () => {
    client.add.mockResolvedValue({ lines: LINES.map((line) => ({ ...line, revision: 2 })), failed: [], uncertain: [] });
    expect(await applyAddToShoppingList(action, ctx)).toEqual({ status: "failed",
      reason: "eggs and oat milk are no longer on your list. Ask again to add them back." });
    expect(client.list).toHaveBeenCalledWith("p1", bound);
    expect(client.del).not.toHaveBeenCalled();
  });

  it("gives Undo only the lines still as this card wrote them, and says what was left (review 10)", async () => {
    const edited = { ...LINES[0], revision: 2, note: "the brown ones" };
    client.add.mockResolvedValue({ lines: [edited, LINES[1]], failed: [], uncertain: [], created: new Map() });
    client.list.mockResolvedValue({ period: null, lines: [edited, LINES[1]] });
    expect(await applyAddToShoppingList(action, ctx)).toEqual({ status: "applied",
      token: { kind: "add_to_shopping_list", lines: [LINES[1]] },
      notices: ["eggs changed on your list since, so Undo leaves it there."] });
  });

  it("gives no Undo when the one line left was changed since", async () => {
    const checked = { ...LINES[0], revision: 2, checked: true };
    client.add.mockResolvedValue({ lines: [checked, { ...LINES[1], revision: 3 }], failed: [], uncertain: [] });
    client.list.mockResolvedValue({ period: null, lines: [checked] });
    expect(await applyAddToShoppingList(action, ctx)).toEqual({ status: "applied",
      notices: ["oat milk is no longer on your list, so it was left off.",
        "This card was used before, and it was saved then. Nothing was changed now."] });
  });

  it("claims nothing, and deletes nothing, when the list cannot be read back", async () => {
    client.add.mockResolvedValue({ lines: [{ ...LINES[0], revision: 2 }, LINES[1]], failed: [], uncertain: [] });
    client.list.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await applyAddToShoppingList(action, ctx)).toEqual({ status: "failed",
      reason: "Could not check your list. Try again." });
    expect(client.del).not.toHaveBeenCalled();
  });

  it("does not read the list under an account that took over", async () => {
    client.add.mockImplementationOnce(async () => {
      unbindAccount(); bindAccount("other-user");
      return { lines: [{ ...LINES[0], revision: 2 }], failed: [], uncertain: [] };
    });
    await expect(applyAddToShoppingList(action, ctx)).rejects.toBeInstanceOf(AccountChanged);
    expect(client.list).not.toHaveBeenCalled();
  });

  it("uses a new id only for the line its own rollback took back", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: ["oat milk"] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: ["oat milk"] });
    expect((await applyAddToShoppingList(action, ctx)).status).toBe("failed");
    expect((await applyAddToShoppingList(action, ctx)).status).toBe("applied");
    const [eggs, milk] = idsOf(0)!;
    // Its old id now names a deleted line. The other one may have landed: its id finds that row.
    expect(idsOf(2)![0]).not.toBe(eggs);
    expect(idsOf(2)![1]).toBe(milk);
    // A later replay of the card asks for the lines that were kept, not the one taken back.
    expect((await applyAddToShoppingList(action, ctx)).status).toBe("applied");
    expect(idsOf(3)).toEqual(idsOf(2));
  });

  it.each([1, 2])("takes back no line an earlier run made, at revision %i (review 7)", async (revision) => {
    client.add.mockResolvedValueOnce({ lines: [{ ...LINES[0], revision }], failed: ["oat milk"], uncertain: [],
      created: new Map() }).mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    const result = await applyAddToShoppingList(action, ctx);
    expect(client.del).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "failed", reason: "I couldn't confirm that every item saved. eggs may still be on your list, "
      + "and this card can't undo it. Check Shopping and remove it there." });
  });

  it("keeps the id of a line somebody else took off, so a Retry does not bring it back (review 8)", async () => {
    client.add.mockResolvedValueOnce({ lines: [LINES[0]], failed: ["oat milk"], uncertain: [] })
      .mockResolvedValueOnce({ lines: [], failed: ["oat milk"], uncertain: [] });
    client.del.mockRejectedValueOnce(new ShoppingRequestFailed("Shopping item not found.", 404));
    expect((await applyAddToShoppingList(action, ctx)).status).toBe("failed");
    await applyAddToShoppingList(action, ctx);
    expect(idsOf(2)).toEqual(idsOf(0));
  });
});

describe("undoAddToShoppingList", () => {
  it("deletes every line the action created", async () => {
    await undoAddToShoppingList({ kind: "add_to_shopping_list", lines: LINES });
    expect(client.del).toHaveBeenCalledTimes(2);
    expect(client.del).toHaveBeenCalledWith(LINES[0], bound);
    expect(client.del).toHaveBeenCalledWith(LINES[1], bound);
  });

  it("does nothing, and throws nothing, when the action created no lines", async () => {
    await expect(undoAddToShoppingList({ kind: "add_to_shopping_list", lines: [] }))
      .resolves.toBeUndefined();
    expect(client.del).not.toHaveBeenCalled();
  });
});
