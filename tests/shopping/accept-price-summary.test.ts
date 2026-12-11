// Phase 20 1a (B2): POST /api/shopping/accept carries the store-neutral price summary only with the
// price book on, and never fails an accept that already landed because the price book is down.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), accept: vi.fn(), quotes: vi.fn(),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({
  markShoppingItems: vi.fn(async (_client: unknown, _user: string, lines: unknown[]) => lines) }));
vi.mock("@/lib/server/recipe-plan", () => ({ noStore: { "Cache-Control": "no-store" },
  acceptPreview: mocks.accept }));
vi.mock("@/lib/server/price-book", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/price-book")>()), listQuotes: mocks.quotes }));

import { POST } from "@/app/api/shopping/accept/route";

const previewId = "00000000-0000-4000-8000-0000000000a1";
const requestId = "00000000-0000-4000-8000-0000000000a2";
const period = { id: "p1", userId: "u1", startDate: "2026-10-01", endDate: "2026-10-02",
  timezone: "UTC", currency: "USD", budgetAmount: 10, revision: 1 };
const lineRow = { id: "l1", periodId: "p1", origin: "plan", name: "oats",
  identity: { foodRefId: "00000000-0000-4000-8000-0000000000b1", foodDbId: null,
    catalogFoodRevisionId: 1, purchaseState: "raw", variantKey: "raw" },
  category: "core", needGrams: 500, confirmedStockGrams: 0, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "known", sources: [], pinned: false, checked: false, note: null, revision: 1 };
const accepted = { period, lines: [lineRow], purchaseWindows: [], selections: [] };
const client = { from: (table: string) => {
  const q: Record<string, unknown> = {};
  q.select = () => q; q.eq = () => q;
  q.maybeSingle = async () => ({ data: table === "recipe_plan_previews" ? { kind: "shopping" }
    : { time_zone: "UTC" }, error: null });
  return q; } };
const request = () => new Request("http://test/api/shopping/accept", { method: "POST",
  headers: { "content-type": "application/json" }, body: JSON.stringify({ previewId, requestId }) });

beforeEach(() => {
  mocks.auth.mockReset().mockResolvedValue({ client, userId: "u1" });
  mocks.accept.mockReset().mockResolvedValue(accepted);
  mocks.quotes.mockReset().mockResolvedValue([]);
});

describe("shopping accept price summary", () => {
  it("is absent with the price book off: the body keeps its old keys", async () => {
    vi.stubEnv("PRICE_BOOK_ENABLED", "");
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(Object.keys(await response.json() as object).sort())
      .toEqual(["lines", "period", "purchaseWindows", "selections"]);
    expect(mocks.quotes).not.toHaveBeenCalled();
  });

  it("carries the summary with the price book on", async () => {
    vi.stubEnv("PRICE_BOOK_ENABLED", "on");
    const body = await (await POST(request())).json() as { priceSummary?: Record<string, unknown> };
    expect(body.priceSummary).toMatchObject({ currency: "USD", budgetAmount: 10, requiredLines: 1,
      pricedLines: 0, readComplete: true });
  });

  it("a price-book failure leaves the accepted list intact, with no summary", async () => {
    vi.stubEnv("PRICE_BOOK_ENABLED", "on");
    mocks.quotes.mockRejectedValue(new Error("down"));
    const response = await POST(request());
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, unknown>;
    expect(body).not.toHaveProperty("priceSummary");
    expect(body.period).toMatchObject({ id: "p1" });
  });
});
