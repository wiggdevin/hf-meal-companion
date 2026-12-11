// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import ShoppingPreview from "@/components/ShoppingPreview";
import { meterWords, priceList } from "@/lib/shopping/pricing";
import type { ShoppingPeriod } from "@/lib/shopping/types";

const period: ShoppingPeriod = { id: "p1", userId: "u1", startDate: "2026-10-01",
  endDate: "2026-10-07", timezone: "UTC", people: 1, mealCoverage: ["meal-1"], mode: "balanced",
  effort: "standard", maxActiveMinutes: null, variety: "balanced", budgetAmount: 50, currency: "USD",
  locale: null, lockMode: "none", planRevision: 1, revision: 1 };
const base = { period, lines: [], issues: [], unmetPins: [], accept: vi.fn() };
const price = { estimatedCheckoutAmount: null, currency: "USD", pricedLines: 0, requiredLines: 2,
  budgetMet: null, unknownReasons: [] };
const summary = priceList({ period, lines: [], windows: [], quotes: [], asOf: "2026-10-01",
  readComplete: true });

afterEach(cleanup);

describe("shopping preview price line", () => {
  it("shows the meter's words when the server sent a price summary", () => {
    render(<ShoppingPreview current={[]} preview={{ ...base, price, priceSummary: summary }}
      onAccepted={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText(meterWords(summary))).toBeTruthy();
    expect(screen.queryByText(/Prices aren't available yet/)).toBeNull();
  });

  it("keeps today's line when there is no summary", () => {
    render(<ShoppingPreview current={[]} preview={{ ...base, price }}
      onAccepted={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText(/Prices aren't available yet \(0 of 2 items priced\), so there is no total\./))
      .toBeTruthy();
  });
});
