import { describe, expect, it, vi } from "vitest";

/** Sol W3: a same-id retry after a delete answers the deleted row, and says so. */
const rpc = vi.fn();
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc }) }));
const { recordQuote } = await import("@/lib/server/price-book");

const row = (over: Record<string, unknown> = {}) => ({ id: "q1", food_key: "name:oats", store_id: null,
  store_name: null, basis: "package", amount: 4, quantity: 1, unit: "kg", grams_per_unit: 1000,
  currency: "USD", source: "manual", observed_at: "2026-12-10T10:00:00Z",
  created_at: "2026-12-10T10:00:00Z", deleted_at: null, ...over });
const input = { requestId: "00000000-0000-4000-8000-0000000000e1", key: "name:oats", name: "Oats",
  basis: "package" as const, amount: 4, quantity: 1, unit: "kg" as const, currency: "USD" };

describe("recordQuote retries", () => {
  it("a first save is created and live", async () => {
    rpc.mockResolvedValueOnce({ data: { status: "created", quote: row() }, error: null });
    expect(await recordQuote("u1", input)).toMatchObject({ created: true, deleted: false });
  });
  it("a retry of a price deleted since is marked deleted", async () => {
    rpc.mockResolvedValueOnce({ data: { status: "existing", quote: row({ deleted_at: "2026-12-10T11:00:00Z" }) },
      error: null });
    expect(await recordQuote("u1", input)).toMatchObject({ created: false, deleted: true });
  });
});
