import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderPrice } from "@/lib/billing/contracts";
import { forgetPlanPrices, planPrice, priceText } from "@/lib/server/billing/plan-price";
import { BillingProviderError } from "@/lib/server/billing/stripe";

const PRICE: ProviderPrice = { amountMinor: 123_456, currency: "USD", interval: "month", intervalCount: 1 };
const TEXT = "$1,234.56 per month";
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => { forgetPlanPrices(); errors = vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("priceText", () => {
  it.each<[Partial<ProviderPrice>, string | null]>([
    [{}, TEXT], [{ interval: "year" }, "$1,234.56 per year"], [{ intervalCount: 3 }, "$1,234.56 every 3 months"],
    [{ amountMinor: 100 }, "$1.00 per month"], [{ currency: "JPY" }, null],
  ])("%j is %j", (change, text) => expect(priceText({ ...PRICE, ...change })).toBe(text));
});

describe("planPrice", () => {
  it("asks once for visits at the same time and for ten minutes after", async () => {
    let now = 0;
    const read = vi.fn(async () => PRICE), ask = (ref = "price_a") => planPrice(ref, read, () => now);
    expect(await Promise.all([ask(), ask()])).toEqual([TEXT, TEXT]);
    now = 599_999; await ask(); expect(read).toHaveBeenCalledTimes(1);
    now = 600_000; await ask(); expect(read).toHaveBeenCalledTimes(2);
    await ask("price_b"); expect(read).toHaveBeenLastCalledWith("price_b");
  });

  it("answers null after a failure, waits half a minute and logs a code only", async () => {
    let now = 0;
    const read = vi.fn(async () => PRICE).mockRejectedValueOnce(new Error("marker-person@example.test"))
      .mockRejectedValueOnce(new BillingProviderError("unreadable_price"));
    const ask = () => planPrice("price_a", read, () => now);
    expect([await ask(), await ask()]).toEqual([null, null]); expect(read).toHaveBeenCalledTimes(1);
    now = 30_000; expect(await ask()).toBeNull();
    now = 60_000; expect(await ask()).toBe(TEXT);
    expect(errors.mock.calls.map((c: unknown[]) => c[1])).toEqual(["unexpected", "unreadable_price"]);
  });

  it("answers null when the provider is not set up", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    expect(await planPrice("price_a")).toBeNull();
    vi.unstubAllEnvs();
  });

  it("does not hold the page for a slow provider, and uses its answer for the next visit", async () => {
    vi.useFakeTimers();
    let answer!: (price: ProviderPrice) => void;
    const read = vi.fn(() => new Promise<ProviderPrice>((resolve) => { answer = resolve; }));
    const first = planPrice("price_a", read);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(await first).toBeNull();
    answer(PRICE);
    expect(await planPrice("price_a", read)).toBe(TEXT); expect(read).toHaveBeenCalledTimes(1);
  });
});
