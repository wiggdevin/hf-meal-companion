// Period read pagination, partial-read failures, create-line idempotency, renamed lines, and purchase-window boundaries.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_SIZE } from "@/lib/server/paged-read";
import { readAllPages } from "@/lib/shopping/period-read";
import { purchaseWindowPatch } from "@/lib/shopping/validation";
import type { Row } from "./_s2_plan";

const db = vi.hoisted(() => ({ auth: vi.fn(), rows: [] as Record<string, unknown>[], hideOnce: false }));
vi.mock("@/lib/server/list-people", () => ({ listRole: async () => ({ host: null, sharedSince: null }) }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: db.auth }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({
  markShoppingItems: async (_c: unknown, _u: unknown, lines: unknown[]) => lines,
}));
import { GET } from "@/app/api/shopping/periods/[id]/route";
import { POST } from "@/app/api/shopping/periods/[id]/lines/route";
import { acceptPreview } from "@/lib/server/recipe-plan";
import { getPeriod, patchLine, patchPurchaseWindow } from "@/lib/shopping/repository";
const [ID, PERIOD] = ["00000000-0000-4000-8000-0000000000c1", "00000000-0000-4000-8000-0000000000f1"];
const pad = (n: number) => `r${String(n).padStart(6, "0")}`;
const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ id: pad(i) }));
const keysetTable = (ids: () => string[]) => {
  const calls: (string | null)[] = [];
  return { calls, page: async (after: string | null, limit: number) => {
    calls.push(after);
    const rest = ids().filter((id) => after === null || id > after).sort();
    return { data: rest.slice(0, limit).map((id) => ({ id })), error: null, count: rest.length };
  } };
};
const periodRow = { id: ID, user_id: "u1", start_date: "2026-10-01", end_date: "2026-10-07", timezone: "UTC",
  people: 1, meal_coverage: [], mode: "balanced", effort: "standard", max_active_minutes: null,
  variety: "balanced", budget_amount: null, currency: null, locale: null, lock_mode: "none", plan_revision: 1, rev: 1 };
const lineRow = { id: "l1", period_id: ID, origin: "manual", name: "Soap", identity: null, category: "manual",
  need_grams: null, confirmed_stock_grams: null, buy_grams: null, package_grams: null,
  purchase_conversion_status: "unknown", sources: [], pinned: false, checked: false, note: null, rev: 1 };
type Reply = { data: unknown; error: { message: string } | null; count?: number | null };
const ok = (rows: unknown[], count: number | null = rows.length): Reply => ({ data: rows, error: null, count });
const bad: Reply = { data: null, error: { message: "boom" } };
const replies = (shopping_lines: Reply, shopping_purchase_windows: Reply) => ({
  shopping_periods: { data: periodRow, error: null }, shopping_lines, shopping_purchase_windows,
  recipe_plan_previews: { data: { kind: "shopping", proof: {} }, error: null },
});
const scripted = (map: Record<string, Reply>) => ({ from(table: string) {
  const reply = map[table];
  const chain: Row = { maybeSingle: async () => reply, then: (resolve: (v: Reply) => unknown) => resolve(reply) };
  for (const name of ["select", "eq", "is", "gt", "order", "limit", "range"]) chain[name] = () => chain;
  return chain;
}, rpc: async () => ({ data: { periodId: ID, selections: [] }, error: null }) }) as unknown as SupabaseClient;
const lineClient = { from: (table: string) => {
  let insert: Row | null = null;
  const where: Row = {};
  const chain: Row = {
    select: () => chain, is: () => chain,
    eq: (col: string, val: unknown) => { where[col] = val; return chain; },
    insert: (row: Row) => { insert = row; return chain; },
    single: async () => {
      if (db.rows.some((r) => r.request_id === insert?.request_id)) return { data: null, error: { code: "23505" } };
      const row = { id: "00000000-0000-4000-8000-0000000000e1", rev: 1, ...insert };
      db.rows.push(row);
      return { data: row, error: null };
    },
    maybeSingle: async () => table === "shopping_periods" ? { data: { id: PERIOD }, error: null }
      : db.hideOnce ? ((db.hideOnce = false), { data: null, error: null })
        : { data: db.rows.find((r) => r.request_id === where.request_id) ?? null, error: null },
  };
  return chain;
} } as unknown as SupabaseClient;

beforeEach(() => { db.rows = []; db.hideOnce = false; vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });
describe("period reads, line create idempotency, and purchase windows", () => {
  it("pages readAllPages completely across empty, short, full, multi-page, and concurrent delete cases", async () => {
    const full = keysetTable(() => rowsOf(PAGE_SIZE).map((r) => r.id));
    const multi = keysetTable(() => rowsOf(PAGE_SIZE + 5).map((r) => r.id));
    const paged = await readAllPages(multi.page);
    let ids = rowsOf(PAGE_SIZE + 5).map((r) => r.id);
    const del = keysetTable(() => ids);
    const afterDel = await readAllPages(async (after, limit) => {
      const r = await del.page(after, limit);
      if (after === null) ids = ids.filter((id) => id !== pad(3));
      return r;
    });
    const read = afterDel.rows.map((r) => r.id);
    expect([await readAllPages(async () => ({ data: rowsOf(3), error: null, count: 3 })),
      await readAllPages(async () => ({ data: [], error: null, count: 0 })),
      (await readAllPages(async () => ({ data: rowsOf(2), error: null }))).complete,
      await readAllPages(full.page), full.calls, multi.calls, paged.rows.length, paged.complete,
      new Set(read).size, read.includes(pad(PAGE_SIZE)), afterDel.complete])
      .toEqual([expect.objectContaining({ complete: true, rows: expect.objectContaining({ length: 3 }) }),
        { rows: [], complete: true }, true,
        expect.objectContaining({ complete: true, rows: expect.objectContaining({ length: PAGE_SIZE }) }),
        [null], [null, pad(PAGE_SIZE - 1)], PAGE_SIZE + 5, true, read.length, true, true]);
  });
  it("reports incomplete on failed or short-counted pages and logs warning", async () => {
    const p2 = await readAllPages(async (after) => after === null
      ? { data: rowsOf(PAGE_SIZE), error: null, count: PAGE_SIZE + 5 } : bad as never);
    const short = await readAllPages(async () => ({ data: rowsOf(400), error: null, count: 1500 }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await readAllPages(async () => ({ data: null, error: { message: "relation is gone" } }));
    expect([p2.rows.length, p2.complete, await readAllPages(async () => bad as never), short.rows.length, short.complete])
      .toEqual([PAGE_SIZE, false, { rows: [], complete: false }, 400, false]);
    expect(warn).toHaveBeenCalledWith("shopping list read stopped early:", "relation is gone");
  });
  it("propagates readComplete through getPeriod, GET, and acceptPreview", async () => {
    const get = (query = "") => GET(new Request(`http://test/api/shopping/periods/${ID}${query}`),
      { params: Promise.resolve({ id: ID }) });
    const full = await getPeriod(scripted(replies(ok([lineRow]), ok([]))), "u1", ID);
    const noWin = await getPeriod(scripted(replies(ok([lineRow]), bad)), "u1", ID);
    expect([full.readComplete, full.lines.length, noWin.readComplete, noWin.lines.length, noWin.purchaseWindows,
      await getPeriod(scripted(replies(bad, ok([]))), "u1", ID),
      (await getPeriod(scripted(replies(ok([lineRow], 5), ok([]))), "u1", ID)).readComplete])
      .toEqual([true, 1, false, 1, [], expect.objectContaining({ readComplete: false, lines: [] }), false]);
    await expect(getPeriod(scripted({ ...replies(ok([]), ok([])), shopping_periods: bad }), "u1", ID))
      .rejects.toMatchObject({ status: 503, code: "shopping_unavailable" });
    for (const [reply, expected] of [[ok([lineRow]), true], [bad, false]] as const) {
      db.auth.mockResolvedValue({ client: scripted(replies(reply, ok([]))), userId: "u1" });
      const res = await get("?partial=1");
      expect([res.status, (await res.json()).readComplete]).toEqual([200, expected]);
    }
    db.auth.mockResolvedValue({ client: scripted(replies(bad, ok([]))), userId: "u1" });
    const cut = await get();
    db.auth.mockResolvedValue({ client: scripted(replies(ok([lineRow]), ok([]))), userId: "u1" });
    expect([cut.status, Boolean((await cut.json()).error), (await get()).status]).toEqual([503, true, 200]);
    const [pId, reqId] = ["00000000-0000-4000-8000-0000000000d1", "00000000-0000-4000-8000-0000000000d2"];
    await expect(acceptPreview(scripted(replies(bad, ok([]))), "u1", pId, reqId, false))
      .rejects.toMatchObject({ status: 503, code: "shopping_unavailable" });
    expect((await acceptPreview(scripted(replies(ok([lineRow]), ok([]))), "u1", pId, reqId, false)).lines).toHaveLength(1);
  });

  it("creates line once on replay/race and enforces purchase-window boundary", async () => {
    const add = async (name = "eggs") => {
      db.auth.mockResolvedValue({ client: lineClient, userId: "user-a" });
      const res = await POST(new Request("https://app.test/x", { method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: ID, line: { origin: "manual", name, identity: null, category: "manual",
          needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
          purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null } }),
      }), { params: Promise.resolve({ id: PERIOD }) });
      return { status: res.status, body: await res.json() as { created?: boolean; line?: { id: string } } };
    };
    expect(await add()).toMatchObject({ status: 201, body: { created: true } });
    expect(await add()).toMatchObject({ status: 201, body: { created: false, line: { id: String(db.rows[0].id) } } });
    expect(db.rows).toHaveLength(1);
    db.hideOnce = true;
    expect(await add()).toMatchObject({ status: 201, body: { created: false } });
    expect((await add("milk")).status).toBe(409);
    const [userId, periodId, lineId, windowId, requestId] = Array.from({ length: 5 }, () => crypto.randomUUID());
    const row = { id: windowId, user_id: userId, period_id: periodId, line_id: lineId, window_start_date: "2026-10-01",
      window_end_date: "2026-10-07", need_grams: "900", confirmed_stock_grams: "500", buy_grams: "400",
      checked: true, note: "Bought on Monday", rev: 2 };
    const rpc = (status: string, purchaseWindow = row) => ({
      rpc: vi.fn().mockResolvedValue({ data: { status, purchaseWindow }, error: null }) }) as unknown as SupabaseClient;
    expect(purchaseWindowPatch.parse({ checked: true, note: null })).toEqual({ checked: true, note: null });
    for (const badPatch of [{}, { buyGrams: 0 }, { checked: true, needGrams: 0 }]) {
      expect(purchaseWindowPatch.safeParse(badPatch).success).toBe(false);
    }
    expect((await import("@/app/api/shopping/periods/[id]/purchase-windows/[windowId]/route")).PATCH).toBeTypeOf("function");
    expect(await patchPurchaseWindow(rpc("ok"), userId, periodId, windowId, 1, requestId,
      { checked: true, note: "Bought on Monday" })).toMatchObject({
      id: windowId, lineId, needGrams: 900, confirmedStockGrams: 500, buyGrams: 400, checked: true, revision: 2 });
    await expect(patchPurchaseWindow(rpc("ok", { ...row, user_id: crypto.randomUUID() }), userId, periodId, windowId,
      1, requestId, { checked: true })).rejects.toMatchObject({ status: 503 });
    for (const [status, patch] of [["stale_revision", { checked: true }], ["idempotency_conflict", { note: "changed" }]] as const) {
      await expect(patchPurchaseWindow(rpc(status), userId, periodId, windowId, 1, requestId, patch))
        .rejects.toMatchObject({ status: 409, code: status });
    }
  });
});

describe("a renamed line", () => {
  const record = { foodRefId: "yogurt", foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased" as const, variantKey: "as_purchased" as const };
  const patched = async (patch: Parameters<typeof patchLine>[6], held: Row = {}) => {
    let sent: Row = {};
    const client = { from: (table: string) => {
      const chain: Row = { maybeSingle: async () => ({ data: table === "shopping_periods" ? { id: ID } : { ...lineRow, name: "Greek yogurt", identity: record, ...held, ...sent }, error: null }) };
      for (const name of ["select", "eq", "is"]) chain[name] = () => chain;
      chain.update = (values: Row) => { sent = values; return chain; };
      return chain;
    } } as unknown as SupabaseClient;
    await patchLine(client, "u1", ID, "l1", 1, "req-1", patch);
    return sent;
  };
  it("loses the first food's record, also when an older version of the app sends only the name", async () => {
    expect(await patched({ name: "Oat milk" })).toMatchObject({ name: "Oat milk", identity: null, purchase_conversion_status: "unknown" });
    expect(await patched({ name: "Oat milk", identity: { ...record, foodRefId: "oat" } })).toMatchObject({ identity: { foodRefId: "oat" } });
  });
  it("keeps the record when the name stays or only its capitals and spaces change, when another part changes, and on a line of the plan", async () => {
    for (const sent of [await patched({ name: "Greek yogurt", checked: true }), await patched({ name: "Greek  Yogurt " }), await patched({ note: "ripe" }), await patched({ name: "Yogurt" }, { origin: "plan" })])
      expect(sent).not.toHaveProperty("identity");
  });
});
