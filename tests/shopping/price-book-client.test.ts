// @vitest-environment jsdom
/**
 * Phase 20 1a: the phone's price book and section client (lib/shopping/price-book-client.ts).
 * Flag off reads as "off" (Shop mode hides price rows), any other failure as "failed" (the meter
 * says prices couldn't load); a bad row is dropped, never read as 0; a section move back to the
 * default is a DELETE.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountHandle, bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { deleteQuote, loadOverrides, loadPriceBook, saveQuote, writeOverride } from "@/lib/shopping/price-book-client";

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

const h = () => accountHandle()!;
function stub(status: number, body: unknown) {
  const send = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", send);
  return send;
}
const QUOTE = { id: "q1", key: "name:oats", storeId: null, storeName: null, basis: "package", amount: 4.5,
  quantity: 1000, unit: "g", gramsPerUnit: 1000, currency: "USD", source: "manual",
  observedAt: "2026-12-10T10:00:00Z", createdAt: "2026-12-10T10:00:00Z" };

describe("loadPriceBook", () => {
  it("is off while the price book flag is off", async () => {
    stub(404, { error: "price_book_unavailable" });
    expect(await loadPriceBook(h())).toEqual({ status: "off", quotes: [] });
  });
  it("is failed on a server error or a network failure", async () => {
    stub(500, { error: "internal" });
    expect((await loadPriceBook(h())).status).toBe("failed");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect((await loadPriceBook(h())).status).toBe("failed");
  });
  it("keeps good quotes and drops a row with a bad number", async () => {
    stub(200, { quotes: [QUOTE, { ...QUOTE, id: "q2", amount: "free" }] });
    const book = await loadPriceBook(h());
    expect(book.status).toBe("ready");
    expect(book.quotes.map((row) => row.id)).toEqual(["q1"]);
  });
});

describe("deleteQuote", () => {
  it("DELETEs the quote by id", async () => {
    const send = stub(200, { deleted: true });
    await deleteQuote(h(), "q1");
    const [url, init] = send.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/shopping/prices/q1");
    expect(init.method).toBe("DELETE");
  });
  it("counts a quote already gone as deleted", async () => {
    stub(404, { error: "not_found" });
    await expect(deleteQuote(h(), "q1")).resolves.toBeUndefined();
  });
  it("throws on any other failure", async () => {
    stub(503, { error: "shopping_unavailable" });
    await expect(deleteQuote(h(), "q1")).rejects.toThrow("Not deleted. Try again.");
  });
});

describe("saveQuote", () => {
  it("POSTs the quote and answers the saved row", async () => {
    const send = stub(201, { quote: QUOTE });
    const input = { requestId: "00000000-0000-4000-8000-0000000000e1", key: "name:oats", name: "Oats",
      storeId: null, storeName: null, basis: "package" as const, amount: 4.5, quantity: 1000, unit: "g" as const,
      currency: "USD" };
    expect(await saveQuote(h(), input)).toEqual({ quote: expect.objectContaining({ id: "q1" }), deleted: false });
    const [url, init] = send.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/shopping/prices");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(input);
  });
  it("says when a retry names a quote deleted since", async () => {
    stub(200, { quote: QUOTE, deleted: true });
    const input = { requestId: "00000000-0000-4000-8000-0000000000e1", key: "name:oats", name: "Oats",
      storeId: null, storeName: null, basis: "package" as const, amount: 4.5, quantity: 1000, unit: "g" as const,
      currency: "USD" };
    expect((await saveQuote(h(), input)).deleted).toBe(true);
  });
  it("throws Not saved on a refusal", async () => {
    stub(400, { error: "invalid_body" });
    await expect(saveQuote(h(), { requestId: "00000000-0000-4000-8000-0000000000e1", key: "k", name: "n", storeId: null, storeName: null,
      basis: "each", amount: 1, quantity: 1, unit: "each", currency: "USD" })).rejects.toThrow("Not saved");
  });
});

describe("section overrides", () => {
  it("reads known sections only", async () => {
    stub(200, { overrides: [{ nameKey: "tofu", section: "protein" }, { nameKey: "x", section: "moon" }] });
    expect([...(await loadOverrides(h()))!]).toEqual([["tofu", "protein"]]);
  });
  it("PUTs a move and DELETEs a move back to the default section", async () => {
    const send = stub(200, {});
    await writeOverride(h(), "tofu", "protein");
    await writeOverride(h(), "tofu", null);
    const methods = send.mock.calls.map(([, init]) => [(init as RequestInit).method, JSON.parse(String((init as RequestInit).body))]);
    expect(methods).toEqual([["PUT", { nameKey: "tofu", section: "protein" }], ["DELETE", { nameKey: "tofu" }]]);
  });
});
