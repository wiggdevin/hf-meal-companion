// Phase 20 1a (B2): what `getPeriod`'s `readComplete` does on each failure path, and what its
// callers do with it. The repository runs for real against a scripted client.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({
  markShoppingItems: async (_client: unknown, _user: unknown, lines: unknown[]) => lines }));

import { GET } from "@/app/api/shopping/periods/[id]/route";
import { acceptPreview } from "@/lib/server/recipe-plan";
import { getPeriod } from "@/lib/shopping/repository";

const ID = "00000000-0000-4000-8000-0000000000c1";
const periodRow = { id: ID, user_id: "u1", start_date: "2026-10-01", end_date: "2026-10-07",
  timezone: "UTC", people: 1, meal_coverage: [], mode: "balanced", effort: "standard",
  max_active_minutes: null, variety: "balanced", budget_amount: null, currency: null, locale: null,
  lock_mode: "none", plan_revision: 1, rev: 1 };
const lineRow = { id: "l1", period_id: ID, origin: "manual", name: "Soap", identity: null,
  category: "manual", need_grams: null, confirmed_stock_grams: null, buy_grams: null,
  package_grams: null, purchase_conversion_status: "unknown", sources: [], pinned: false,
  checked: false, note: null, rev: 1 };
type Reply = { data: unknown; error: { message: string } | null; count?: number | null };

/** One reply per table: the root read is `maybeSingle`, the list reads await the chain. */
function scripted(replies: Record<string, Reply>): SupabaseClient {
  return { from(table: string) {
    const reply = replies[table];
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "is", "gt", "order", "limit", "range"]) chain[name] = () => chain;
    chain.maybeSingle = async () => reply;
    chain.then = (resolve: (value: Reply) => unknown) => resolve(reply);
    return chain;
  }, rpc: async () => ({ data: { periodId: ID, selections: [] }, error: null }) } as unknown as SupabaseClient;
}
const ok = (rows: unknown[], count: number | null = rows.length): Reply =>
  ({ data: rows, error: null, count });
const bad: Reply = { data: null, error: { message: "boom" } };
const base = (lines: Reply, windows: Reply) => ({
  shopping_periods: { data: periodRow, error: null }, shopping_lines: lines,
  shopping_purchase_windows: windows,
  recipe_plan_previews: { data: { kind: "shopping", proof: {} }, error: null } });

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("getPeriod readComplete", () => {
  it("is true when both reads finish", async () => {
    const read = await getPeriod(scripted(base(ok([lineRow]), ok([]))), "u1", ID);
    expect(read.readComplete).toBe(true);
    expect(read.lines).toHaveLength(1);
  });

  it("is false, with no lines, when the lines read fails", async () => {
    const read = await getPeriod(scripted(base(bad, ok([]))), "u1", ID);
    expect(read).toMatchObject({ readComplete: false, lines: [] });
  });

  it("is false when the windows read fails, and the lines still come back", async () => {
    const read = await getPeriod(scripted(base(ok([lineRow]), bad)), "u1", ID);
    expect(read.readComplete).toBe(false);
    expect(read.lines).toHaveLength(1);
    expect(read.purchaseWindows).toEqual([]);
  });

  it("is false when a short page is cut off before the exact count", async () => {
    const read = await getPeriod(scripted(base(ok([lineRow], 5), ok([]))), "u1", ID);
    expect(read.readComplete).toBe(false);
  });

  it("still throws 503 when the list itself cannot be read", async () => {
    const client = scripted({ ...base(ok([]), ok([])), shopping_periods: { data: null, error: { message: "boom" } } });
    await expect(getPeriod(client, "u1", ID)).rejects.toMatchObject({ status: 503, code: "shopping_unavailable" });
  });
});

describe("callers of a partial read", () => {
  it("the list GET carries readComplete in its body", async () => {
    for (const [reply, expected] of [[ok([lineRow]), true], [bad, false]] as const) {
      mocks.auth.mockResolvedValue({ client: scripted(base(reply, ok([]))), userId: "u1" });
      const res = await GET(new Request(`http://test/api/shopping/periods/${ID}?partial=1`),
        { params: Promise.resolve({ id: ID }) });
      expect(res.status).toBe(200);
      expect((await res.json()).readComplete).toBe(expected);
    }
  });

  it("a phone that did not ask for partial reads gets the old 503 for a cut-off list", async () => {
    mocks.auth.mockResolvedValue({ client: scripted(base(bad, ok([]))), userId: "u1" });
    const res = await GET(new Request(`http://test/api/shopping/periods/${ID}`),
      { params: Promise.resolve({ id: ID }) });
    expect(res.status).toBe(503);
    expect((await res.json()).error ?? "").toBeTruthy();
    mocks.auth.mockResolvedValue({ client: scripted(base(ok([lineRow]), ok([]))), userId: "u1" });
    const whole = await GET(new Request(`http://test/api/shopping/periods/${ID}`),
      { params: Promise.resolve({ id: ID }) });
    expect(whole.status).toBe(200);
  });

  it("acceptPreview refuses a cut-off read of the saved list with a 503", async () => {
    await expect(acceptPreview(scripted(base(bad, ok([]))), "u1",
      "00000000-0000-4000-8000-0000000000d1", "00000000-0000-4000-8000-0000000000d2", false))
      .rejects.toMatchObject({ status: 503, code: "shopping_unavailable" });
  });

  it("acceptPreview returns the list when the read is complete", async () => {
    const result = await acceptPreview(scripted(base(ok([lineRow]), ok([]))), "u1",
      "00000000-0000-4000-8000-0000000000d1", "00000000-0000-4000-8000-0000000000d2", false);
    expect(result.lines).toHaveLength(1);
  });
});
