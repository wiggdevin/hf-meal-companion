/** Sharing the prices of receipts, and comparing stores with them: a choice, off by itself, and nothing of one person comes out. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import type { StorePrices } from "@/lib/shopping/receipt/compare";
import { expectJson, jsonReq, repeatUuid } from "./_helpers";

const mocks = vi.hoisted(() => ({ access: vi.fn(), signedIn: vi.fn(), limit: vi.fn(), rpc: vi.fn(), state: vi.fn(), lines: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: mocks.limit }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.access }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: mocks.signedIn }));
vi.mock("@/lib/server/places", () => ({ usStateAt: mocks.state }));
vi.mock("@/lib/server/list-lines", () => ({ linesToBuy: mocks.lines }));
const { POST } = await import("@/app/api/shopping/compare/route");
const { PATCH, PUT } = await import("@/app/api/shopping/receipts/route");
const { sharedPricesEnabled } = await import("@/lib/server/shared-prices");

const [ME, ID, LIST] = [repeatUuid("a"), repeatUuid("1"), repeatUuid("d")], NOW = new Date("2026-12-31T18:00:00Z"), AT = { lat: 41.9, lon: -87.6 };
const ownRow = (average_key: string, average_ratio: number) => ({ store_name: "Aldi", chain: "Aldi", region: "IL", average_key, average_ratio: String(average_ratio) });
const cell = (chain: string, food: string | null, ratio: number, scope = "state") => ({ scope, chain, food, ratio, people: 3, month: "2026-12" });
type Answer = StorePrices;
let rows: unknown[] = [], asked: unknown[][] = [];
const client = { from: (table: string) => {
  const query: Record<string, unknown> = { range: async () => ({ data: rows, error: null }) };
  asked = [["from", table]];
  for (const op of ["select", "eq", "is", "not", "gte", "order"]) query[op] = (...args: unknown[]) => { asked = [...asked, [op, ...args]]; return query; };
  return query;
} };
const compare = (more: Record<string, unknown> = {}) => POST(jsonReq("http://test/api/shopping/compare", { periodId: LIST, stores: ["Aldi", "Target"], at: AT, ...more }));
const line = (name: string, paid: number, size: number, unit: string) => ({ name, paid, count: 1, size, unit, weighed: false });
const put = (more: Record<string, unknown> = {}) => PUT(jsonReq("http://test/api/shopping/receipts", { receiptId: ID, store: "Aldi", state: "IL", date: "2026-12-30", today: "2026-12-31", lines: [line("Whole milk", 2.9, 128, "fl_oz")], ...more }));
const patch = (body: unknown) => PATCH(jsonReq("http://test/api/shopping/receipts", body));

beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); vi.stubEnv("RECEIPT_SCAN_ENABLED", "1"); vi.stubEnv("SHARED_PRICES_ENABLED", "1"); vi.spyOn(console, "error").mockImplementation(() => {});
  rows = []; mocks.access.mockResolvedValue({ userId: ME, client }); mocks.signedIn.mockResolvedValue({ userId: ME, client }); mocks.limit.mockResolvedValue(undefined);
  mocks.state.mockResolvedValue("IL"); mocks.lines.mockResolvedValue([{ name: "Eggs", grams: null, note: null }, { name: "Bananas", grams: null, note: null }]);
  mocks.rpc.mockImplementation(async (name: string, args: { p_shared?: boolean | null }) => ({ data: name === "shopping_shared_prices" ? [] : name === "shopping_receipts_share" ? 1 : { status: "created", saved: 1, removed: false, shared: args.p_shared === true }, error: null }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); });
const sharedIs = (data: unknown, error: unknown = null) => mocks.rpc.mockResolvedValue({ data, error });

describe("comparing the stores nearby", () => {
  it("answers for the stores that receipts say enough about, from the person's own rows only", async () => {
    rows = [ownRow("APU0000708111", 0.8), ownRow("APU0000711211", 0.8), ownRow("x", 0.8)]; sharedIs([cell("Target", null, 1.1), cell("Kroger", null, 1)]);
    const { stores, list } = await expectJson<Answer>(await compare(), 200);
    expect(list).toEqual({ priced: 2, foods: 2 });
    expect(stores).toEqual([{ store: "Aldi", percent: -20, total: expect.any(Number), known: 2, from: "own", people: null, month: null }, { store: "Target", percent: 10, total: expect.any(Number), known: 0, from: "shared", people: 3, month: "2026-12" }]);
    expect(stores[0].total!).toBeLessThan(stores[1].total!);
    expect(asked).toEqual(expect.arrayContaining([["from", "user_price_quotes"], ["eq", "user_id", ME], ["eq", "source", "receipt"], ["is", "deleted_at", null], ["gte", "observed_at", "2026-07-04T18:00:00.000Z"]]));
    expect(mocks.rpc.mock.calls).toEqual([["shopping_shared_prices", { p_chains: ["Aldi", "Target"], p_region: "IL", p_levels: expect.objectContaining({ IL: expect.any(Number) }) }]]); expect(mocks.lines).toHaveBeenCalledWith(client, ME, LIST);
  });
  it("gives a level without a list, and works when the state is not known", async () => {
    sharedIs([cell("Aldi", null, 0.9, "us")]); mocks.state.mockRejectedValue(new Error("busy"));
    expect(await expectJson<Answer>(await compare({ periodId: null }), 200)).toEqual({ list: null, stores: [{ store: "Aldi", percent: -10, total: null, known: 0, from: "shared", people: 3, month: "2026-12" }] });
    expect(mocks.lines).not.toHaveBeenCalled(); expect(mocks.rpc).toHaveBeenCalledWith("shopping_shared_prices", expect.objectContaining({ p_region: null }));
  });
  it("says how many foods a total is for, and gives none when most of them have no published average", async () => {
    sharedIs([cell("Aldi", null, 0.9)]);
    for (const [names, total, of] of [[["Eggs", "Kefir"], expect.any(Number), { priced: 1, foods: 2 }], [["Eggs", "Kefir", "Tempeh"], null, null], [["Eggs", "Paper towels", "Dish soap"], expect.any(Number), { priced: 1, foods: 1 }], [["Dish soap"], null, null]] as const) {
      mocks.lines.mockResolvedValue(names.map((name) => ({ name, grams: null, note: null })));
      const { stores, list } = await expectJson<Answer>(await compare(), 200);
      expect([list, stores.map((s) => [s.percent, s.total])]).toEqual([of, [[-10, total]]]);
    }
  });
  it("still answers from the person's own when the shared prices do not come, or make no sense", async () => {
    rows = [ownRow("a", 1), ownRow("b", 1), ownRow("c", 1)];
    for (const [data, error] of [[null, { message: "function does not exist" }], [[{ ...cell("Target", null, 1), people: 1 }], null]]) {
      sharedIs(data, error); expect((await expectJson<Answer>(await compare(), 200)).stores.map((s) => [s.store, s.from])).toEqual([["Aldi", "own"]]);
    }
  });
  it("asks for no shared price when no store is a known chain", async () => {
    expect((await expectJson<Answer>(await compare({ stores: ["Corner Market"] }), 200)).stores).toEqual([]); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("asks for no shared price while sharing is off, and does nothing while receipts are off", async () => {
    vi.stubEnv("SHARED_PRICES_ENABLED", ""); rows = [ownRow("a", 1), ownRow("b", 1), ownRow("c", 1)];
    expect((await expectJson<Answer>(await compare(), 200)).stores.map((s) => s.store)).toEqual(["Aldi"]); expect(mocks.rpc).not.toHaveBeenCalled();
    vi.stubEnv("RECEIPT_SCAN_ENABLED", ""); expect((await compare()).status).toBe(404);
  });
  it("refuses a place outside the United States and a wrong body", async () => {
    mocks.state.mockResolvedValueOnce("outside"); expect((await compare()).status).toBe(404);
    for (const more of [{ stores: [] }, { stores: Array.from({ length: 41 }, (_, i) => `S${i}`) }, { userId: ME }, { at: { lat: 200, lon: 0 } }]) expect((await compare(more)).status).toBe(400);
  });
  it("needs Shopping access", async () => {
    mocks.access.mockRejectedValue(new HttpError(404, "recipe_pilot_unavailable", "Soon.")); expect((await compare()).status).toBe(404); expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("sharing", () => {
  it("is off by itself: a receipt is only shared with a yes, and with the flag", async () => {
    for (const more of [{}, { share: false }]) expect(await expectJson(await put(more), 201)).toMatchObject({ shared: false });
    vi.stubEnv("SHARED_PRICES_ENABLED", ""); expect(await expectJson(await put({ share: true }), 201)).toMatchObject({ shared: false });
    expect(mocks.rpc.mock.calls.map(([name, args]) => [name, args.p_shared])).toEqual([["shopping_receipt_save", false], ["shopping_receipt_save", false], ["shopping_receipt_save", null]]);
    expect(["", "0", "1", "ON"].map((v) => sharedPricesEnabled({ SHARED_PRICES_ENABLED: v }))).toEqual([false, false, true, true]);
  });
  it("sends the yes with the receipt in one call, outside of its mark, and says how it stands now", async () => {
    expect(await expectJson(await put({ share: true }), 201)).toMatchObject({ shared: true }); await put();
    const [yes, no] = mocks.rpc.mock.calls.map(([, args]) => args);
    expect([yes.p_shared, no.p_shared, yes.p_fingerprint === no.p_fingerprint, mocks.rpc.mock.calls.length]).toEqual([true, false, true, 2]);
    // The database keeps a later no: the answer is what it says, not what this request asked for.
    mocks.rpc.mockResolvedValueOnce({ data: { status: "existing", saved: 1, removed: false, shared: false }, error: null });
    expect(await expectJson(await put({ share: true }), 200)).toMatchObject({ shared: false });
  });
  it("can be stopped by everybody at any time, and started only when it is on", async () => {
    mocks.access.mockRejectedValue(new HttpError(404, "recipe_pilot_unavailable", "Soon.")); vi.stubEnv("SHARED_PRICES_ENABLED", ""); vi.stubEnv("RECEIPT_SCAN_ENABLED", "");
    expect(await expectJson(await patch({ shared: false }), 200)).toEqual({ shared: false, foods: 1 });
    expect(mocks.rpc.mock.calls).toEqual([["shopping_receipts_share", { p_user_id: ME, p_receipt_id: null, p_shared: false }]]);
    expect((await patch({ shared: true })).status).toBe(404);
    mocks.access.mockResolvedValue({ userId: ME, client }); vi.stubEnv("RECEIPT_SCAN_ENABLED", "1"); expect((await patch({ shared: true })).status).toBe(404);
    vi.stubEnv("SHARED_PRICES_ENABLED", "1"); expect((await patch({ shared: true })).status).toBe(200);
    for (const body of [{}, { shared: "yes" }, { shared: true, userId: ME }]) expect((await patch(body)).status).toBe(400);
  });
});
