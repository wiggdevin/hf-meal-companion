// Phase 20 1a (B2): POST /api/shopping/accept carries the price summary only with the price book on.
import { beforeEach, expect, it, vi } from "vitest";
import { fakeClient, shopLine } from "./_s2_plan";
import { identity } from "./fixture";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), accept: vi.fn(), quotes: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({
  markShoppingItems: vi.fn(async (_c: unknown, _u: string, lines: unknown[]) => lines) }));
vi.mock("@/lib/server/recipe-plan", () => ({ noStore: { "Cache-Control": "no-store" }, acceptPreview: mocks.accept }));
vi.mock("@/lib/server/price-book", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/price-book")>()), listQuotes: mocks.quotes }));
import { POST } from "@/app/api/shopping/accept/route";

const accepted = { period: { id: "p1", userId: "u1", startDate: "2026-10-01", endDate: "2026-10-02",
  timezone: "UTC", currency: "USD", budgetAmount: 10, revision: 1 }, purchaseWindows: [], selections: [],
lines: [shopLine({ id: "l1", periodId: "p1", origin: "plan", name: "oats", category: "core", needGrams: 500,
  confirmedStockGrams: 0, purchaseConversionStatus: "known",
  identity: { ...identity("00000000-0000-4000-8000-0000000000b1", "raw"), foodDbId: null } })] };
const client = fakeClient({ recipe_plan_previews: [{ kind: "shopping" }], user_settings: [{ time_zone: "UTC" }] });
const post = (flag: string) => {
  vi.stubEnv("PRICE_BOOK_ENABLED", flag);
  return POST(new Request("http://test/api/shopping/accept", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ previewId: "00000000-0000-4000-8000-0000000000a1",
      requestId: "00000000-0000-4000-8000-0000000000a2" }) }));
};
beforeEach(() => {
  mocks.auth.mockReset().mockResolvedValue({ client, userId: "u1" });
  mocks.accept.mockReset().mockResolvedValue(accepted);
  mocks.quotes.mockReset().mockResolvedValue([]);
});
it("omits summary with flag off, carries it with flag on, and survives a price-book failure", async () => {
  const off = await post("");
  expect([off.status, Object.keys(await off.json() as object).sort()])
    .toEqual([200, ["lines", "period", "purchaseWindows", "selections"]]);
  expect(mocks.quotes).not.toHaveBeenCalled();
  expect(((await (await post("on")).json()) as { priceSummary?: Record<string, unknown> }).priceSummary)
    .toMatchObject({ currency: "USD", budgetAmount: 10, requiredLines: 1, pricedLines: 0, readComplete: true });
  mocks.quotes.mockRejectedValue(new Error("down"));
  const degraded = await post("on");
  const body = await degraded.json() as Record<string, unknown>;
  expect([degraded.status, "priceSummary" in body, body.period]).toEqual([200, false, expect.objectContaining({ id: "p1" })]);
});
