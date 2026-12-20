import { describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc }) }));
const { recordQuote } = await import("@/lib/server/price-book");

const row = (over: Record<string, unknown> = {}) => ({
  id: "q1", food_key: "name:oats", store_id: null, store_name: null, basis: "package", amount: 4,
  quantity: 1, unit: "kg", grams_per_unit: 1000, currency: "USD", source: "manual",
  observed_at: "2026-12-10T10:00:00Z", created_at: "2026-12-10T10:00:00Z", deleted_at: null, ...over,
});
const input = {
  requestId: "00000000-0000-4000-8000-0000000000e1", key: "name:oats", name: "Oats",
  basis: "package" as const, amount: 4, quantity: 1, unit: "kg" as const, currency: "USD",
};

describe("recordQuote retries", () => {
  it.each([
    ["first save is live", "created", null, { created: true, deleted: false }],
    ["retry of deleted price says deleted", "existing", "2026-12-10T11:00:00Z", { created: false, deleted: true }],
  ])("%s", async (_name, status, deleted_at, expected) => {
    rpc.mockResolvedValueOnce({ data: { status, quote: row({ deleted_at }) }, error: null });
    expect(await recordQuote("u1", input)).toMatchObject(expected);
  });
});
