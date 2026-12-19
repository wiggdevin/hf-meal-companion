// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import {
  deleteQuote, loadOverrides, loadPriceBook, saveQuote, writeOverride,
} from "@/lib/shopping/price-book-client";
import { TEST_USER } from "@/tests/helpers/account";

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

const h = () => accountHandle()!;
const stub = (status: number, body: unknown) => {
  const send = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", send);
  return send;
};
const QUOTE = {
  id: "q1", key: "name:oats", storeId: null, storeName: null, basis: "package", amount: 4.5,
  quantity: 1000, unit: "g", gramsPerUnit: 1000, currency: "USD", source: "manual",
  observedAt: "2026-12-10T10:00:00Z", createdAt: "2026-12-10T10:00:00Z",
};
const SAVE_INPUT = {
  requestId: "00000000-0000-4000-8000-0000000000e1", key: "name:oats", name: "Oats",
  storeId: null, storeName: null, basis: "package" as const, amount: 4.5,
  quantity: 1000, unit: "g" as const, currency: "USD",
};

describe("price-book-client", () => {
  it("loads quotes with flag-off, failure, and invalid-row handling", async () => {
    stub(404, { error: "price_book_unavailable" });
    expect(await loadPriceBook(h())).toEqual({ status: "off", quotes: [] });
    stub(500, { error: "internal" });
    expect((await loadPriceBook(h())).status).toBe("failed");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect((await loadPriceBook(h())).status).toBe("failed");
    stub(200, { quotes: [QUOTE, { ...QUOTE, id: "q2", amount: "free" }] });
    const book = await loadPriceBook(h());
    expect([book.status, book.quotes.map((row) => row.id)]).toEqual(["ready", ["q1"]]);
  });

  it("DELETEs and POSTs quotes with idempotent 404, deleted retry, and error handling", async () => {
    const delSend = stub(200, { deleted: true });
    await deleteQuote(h(), "q1");
    expect([delSend.mock.calls[0][0], (delSend.mock.calls[0][1] as RequestInit).method])
      .toEqual(["/api/shopping/prices/q1", "DELETE"]);
    stub(404, { error: "not_found" });
    await expect(deleteQuote(h(), "q1")).resolves.toBeUndefined();
    stub(503, { error: "shopping_unavailable" });
    await expect(deleteQuote(h(), "q1")).rejects.toThrow("Not deleted. Try again.");

    const postSend = stub(201, { quote: QUOTE });
    expect(await saveQuote(h(), SAVE_INPUT)).toEqual({ quote: expect.objectContaining({ id: "q1" }), deleted: false });
    const [url, init] = postSend.mock.calls[0] as [string, RequestInit];
    expect([url, init.method, JSON.parse(String(init.body))]).toEqual(["/api/shopping/prices", "POST", SAVE_INPUT]);
    stub(200, { quote: QUOTE, deleted: true });
    expect((await saveQuote(h(), SAVE_INPUT)).deleted).toBe(true);
    stub(400, { error: "invalid_body" });
    const badInput = { ...SAVE_INPUT, key: "k", name: "n", basis: "each" as const, amount: 1, quantity: 1, unit: "each" as const };
    await expect(saveQuote(h(), badInput)).rejects.toThrow("Not saved");
  });

  it("reads known section overrides only, PUTs moves, and DELETEs resets", async () => {
    stub(200, { overrides: [{ nameKey: "tofu", section: "protein" }, { nameKey: "x", section: "moon" }] });
    expect([...(await loadOverrides(h()))!]).toEqual([["tofu", "protein"]]);
    const send = stub(200, {});
    await writeOverride(h(), "tofu", "protein");
    await writeOverride(h(), "tofu", null);
    const calls = send.mock.calls.map(([, init]) => [
      (init as RequestInit).method, JSON.parse(String((init as RequestInit).body)),
    ]);
    expect(calls).toEqual([["PUT", { nameKey: "tofu", section: "protein" }], ["DELETE", { nameKey: "tofu" }]]);
  });
});
