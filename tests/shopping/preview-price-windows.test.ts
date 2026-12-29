/** A list under four weeks is one shop, so both its preview and its saved summary price each line once and not week by week. */
import { expect, it, vi } from "vitest";
import { quoteKeyForLine } from "@/lib/shopping/pricing";
import type { ShoppingPreviewResult } from "@/lib/shopping/preview-contract";
import { simpleLine, simpleQuote } from "./_s1_fixtures";

const line = simpleLine({ needGrams: 200, buyGrams: 200 });
const mocks = vi.hoisted(() => ({ quotes: vi.fn() }));
vi.mock("@/lib/server/price-book", () => ({ priceBookEnabled: () => true, listQuotes: mocks.quotes }));
vi.mock("@/lib/server/account-day", () => ({ accountDay: vi.fn(async () => ({ date: "2026-12-11" })) }));
const { withPreviewPrice } = await import("@/lib/server/preview-price");
const { acceptedPriceSummary } = await import("@/lib/server/accept-price");

const week = (startDate: string, endDate: string) => ({ window: { startDate, endDate },
  lines: [{ lineId: line.id, needGrams: 100, confirmedStockGrams: null, checked: false, note: null, revision: 1 }] });
const total = async (endDate: string) => {
  mocks.quotes.mockResolvedValue([simpleQuote(quoteKeyForLine(line))]); // $3 for a 500 g pack.
  const wire = { period: { id: "p", startDate: "2026-12-14", endDate, currency: "USD", budgetAmount: null, timezone: "UTC" },
    lines: [line], replenishment: [week("2026-12-14", "2026-12-20"), week("2026-12-21", endDate)],
    informationalIssues: [], compromise: [], price: { unknownReasons: [] } } as unknown as ShoppingPreviewResult;
  return (await withPreviewPrice({} as never, "u1", wire, true)).priceSummary?.estimatedCheckoutAmount;
};

it("prices a two-week list as one shop and a month week by week", async () => {
  expect([await total("2026-12-27"), await total("2027-01-10")]).toEqual([3, 6]);
});

it("prices the saved two-week list the same way as its preview", async () => {
  mocks.quotes.mockResolvedValue([simpleQuote(quoteKeyForLine(line))]);
  const purchaseWindows = ["2026-12-14", "2026-12-21"].map((start) => ({ id: start, lineId: line.id, windowStartDate: start,
    needGrams: 100, confirmedStockGrams: null, buyGrams: null, checked: false }));
  const saved = await acceptedPriceSummary({} as never, "u1", { lines: [line], purchaseWindows,
    period: { id: "p", startDate: "2026-12-14", endDate: "2026-12-27", currency: "USD", budgetAmount: null, timezone: "UTC" } } as never);
  expect(saved?.estimatedCheckoutAmount).toBe(3);
});
