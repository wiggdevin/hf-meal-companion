import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DbRow, expectJson as j, jsonReq, makeFakeSupabase } from "./_helpers";
const mocks = vi.hoisted(() => ({ requireUser: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/server/list-people", () => ({ listRole: async () => ({ host: null, sharedSince: null }) }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()),
  requireUser: mocks.requireUser }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: mocks.limit }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: async (_c: unknown, _u: unknown, l: unknown[]) => l }));
import { GET as listRoute, POST as createRoute } from "@/app/api/shopping/periods/route";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/shopping/periods/[id]/route";
import { DELETE as deleteLineRoute, PATCH as patchLineRoute } from "@/app/api/shopping/periods/[id]/lines/[lineId]/route";
const [BASE, USER, OTHER] = ["http://test/api/shopping/periods",
  "00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000b2"];
const draft = { startDate: "2026-10-19", endDate: "2026-10-25", timezone: "UTC", people: 1, mealCoverage: ["meal-1"],
  mode: "simple", effort: "none", maxActiveMinutes: null, variety: "balanced", budgetAmount: null, currency: null,
  locale: null, lockMode: "none" };
const req = (method: string, body: unknown, url = BASE) => jsonReq(url, body, { method });
const [itemUrl, ctx, uid] = [(id: string) => `${BASE}/${id}`, (id: string) => ({ params: Promise.resolve({ id }) }),
  () => crypto.randomUUID()];
const memoryClient = (tables: Record<string, DbRow[]>, inserts: DbRow[]) => makeFakeSupabase(tables, { onQuery: (s) => {
  if (s.op !== "insert") return undefined;
  const [payload, rows] = [s.payload as DbRow, (tables[s.table] ??= [])];
  inserts.push(payload);
  if (payload.request_id && rows.some((r) => r.user_id === payload.user_id && r.request_id === payload.request_id)) {
    return { data: null, error: { code: "23505", message: "duplicate key" } };
  }
  const row: DbRow = { id: uid(), meal_coverage: [], lock_mode: "none", plan_revision: 0, rev: 1, last_request_id: null,
    deleted_at: null, title: null, updated_at: new Date().toISOString(), ...payload };
  rows.push(row);
  return { data: s.mode === "many" ? [{ ...row }] : { ...row }, error: null };
} });
let tables: Record<string, DbRow[]>;
let inserts: DbRow[];
const sp = () => tables.shopping_periods;
const create = (p: Record<string, unknown> = draft, requestId = uid()) => createRoute(req("POST", { requestId, period: p }));
const remove = (id: string, expectedRevision: number, requestId = uid()) => delRaw({ expectedRevision, requestId }, id);
const created = async (period: Record<string, unknown> = draft) =>
  (await j<{ period: { id: string; revision: number; title: string | null } }>(await create(period), 201)).period;
const delRaw = (body: unknown, id: string) => deleteRoute(req("DELETE", body, itemUrl(id)), ctx(id));
const patch = (id: string, expectedRevision: number, body: Record<string, unknown>, requestId = uid()) =>
  patchRoute(req("PATCH", { expectedRevision, requestId, patch: body }, itemUrl(id)), ctx(id));
const getP = (id: string) => getRoute(new Request(itemUrl(id)), ctx(id));
const listP = () => listRoute(new Request(BASE));
beforeEach(() => {
  vi.stubEnv("RECIPE_PLANNING_USER_IDS", USER);
  tables = { shopping_periods: [], shopping_lines: [], shopping_purchase_windows: [] };
  inserts = [];
  mocks.limit.mockReset().mockResolvedValue(undefined);
  mocks.requireUser.mockReset().mockImplementation(async () => ({ client: memoryClient(tables, inserts), userId: USER }));
});
afterEach(() => { vi.unstubAllEnvs(); });
describe("shopping periods routes", () => {
  it("POST/PATCH validate, trim, omit, preserve, clear titles, and replay PATCH idempotently", async () => {
    const [s1, s2, s3, s4] = [await created({ ...draft, title: "  Weekly shop  " }), await created(),
      await created({ ...draft, title: null }), await created({ ...draft, title: "a".repeat(60) })];
    expect([s1.title, sp()[0].title, inserts[0].title, s2.title, "title" in inserts[1], s3.title, inserts[2].title, s4.title])
      .toEqual(["Weekly shop", "Weekly shop", "Weekly shop", null, false, null, null, "a".repeat(60)]);
    const count = sp().length;
    for (const title of ["a".repeat(61), "", "   "]) {
      expect(await j(await create({ ...draft, title }), 400)).toMatchObject({ error: "bad_request" });
    }
    expect(sp()).toHaveLength(count);
    const p = await created({ ...draft, title: "Party" });
    expect((await j(await patch(p.id, 1, { people: 2 }), 200)).period).toMatchObject({ title: "Party", people: 2, revision: 2 });
    expect((await j(await patch(p.id, 2, { title: " Big party " }), 200)).period).toMatchObject({ title: "Big party", revision: 3 });
    expect((await j(await patch(p.id, 3, { title: null }), 200)).period).toMatchObject({ title: null, revision: 4 });
    expect([(await patch(p.id, 4, { title: "b".repeat(61) })).status, sp()[count]])
      .toEqual([400, expect.objectContaining({ title: null, rev: 4 })]);
    const reqId = uid();
    expect((await patch(p.id, 4, { title: "Weekly shop" }, reqId)).status).toBe(200);
    sp()[count].rev = 9;
    expect((await j(await patch(p.id, 4, { title: "Weekly shop" }, reqId), 200)).period).toMatchObject({ title: "Weekly shop" });
    expect([(await j(await patch(p.id, 4, { title: "Other" }, reqId), 409)).error, sp()[count].title])
      .toEqual(["stale_revision", "Weekly shop"]);
  });
  it("guards lines on deleted lists and replays only removals on removed lines", async () => {
    const addLine = (period_id: string): DbRow => {
      const row: DbRow = { id: uid(), period_id, user_id: USER, origin: "manual", name: "Eggs", identity: null, category: "manual",
        need_grams: null, confirmed_stock_grams: null, buy_grams: null, package_grams: null, purchase_conversion_status: "unknown",
        sources: [], pinned: false, checked: false, note: null, rev: 1, last_request_id: null, deleted_at: null };
      tables.shopping_lines.push(row);
      return row;
    };
    const [lineUrl, lCtx] = [(p: string, l: string) => `${itemUrl(p)}/lines/${l}`,
      (id: string, lineId: string) => ({ params: Promise.resolve({ id, lineId }) })];
    const edit = (pid: string, lid: string, requestId = uid()) =>
      patchLineRoute(req("PATCH", { expectedRevision: 1, requestId, patch: { checked: true } }, lineUrl(pid, lid)), lCtx(pid, lid));
    const drop = (pid: string, lid: string, requestId = uid()) =>
      deleteLineRoute(req("DELETE", { expectedRevision: 1, requestId }, lineUrl(pid, lid)), lCtx(pid, lid));
    const [p1, p2] = [await created(), await created()];
    const [r1, r2, reqId] = [addLine(p1.id), addLine(p2.id), uid()];
    expect((await remove(p1.id, 1)).status).toBe(200);
    expect([(await edit(p1.id, String(r1.id))).status, (await drop(p1.id, String(r1.id))).status, r1])
      .toEqual([404, 404, expect.objectContaining({ checked: false, deleted_at: null, rev: 1 })]);
    expect([(await drop(p2.id, String(r2.id), reqId)).status, (await drop(p2.id, String(r2.id), reqId)).status,
      (await edit(p2.id, String(r2.id), reqId)).status, r2.checked]).toEqual([200, 200, 404, false]);
  });
  it("DELETE soft-deletes behind limiter with no-store, replays id, rejects other/stale/foreign/bad bodies", async () => {
    const [p1, reqId] = [await created(), uid()];
    mocks.limit.mockClear();
    const res = await remove(p1.id, 1, reqId);
    expect([await j(res, 200), res.headers.get("Cache-Control"), mocks.limit.mock.calls[0], sp()[0]])
      .toEqual([{ deleted: true }, "no-store", [`shopping-period-item:${USER}`, 60, 60],
        expect.objectContaining({ rev: 2, last_request_id: reqId, deleted_at: expect.any(String) })]);
    expect([(await getP(p1.id)).status, await j(await remove(p1.id, 1, reqId), 200)]).toEqual([404, { deleted: true }]);
    expect(await j(await remove(p1.id, 2), 404)).toMatchObject({ error: "not_found" });
    const p2 = await created();
    expect((await patch(p2.id, 1, { title: "Renamed" })).status).toBe(200);
    expect([await j(await remove(p2.id, 1), 409), (await remove(uid(), 1)).status])
      .toEqual([expect.objectContaining({ error: "stale_revision" }), 404]);
    const theirs: DbRow = { id: uid(), user_id: OTHER, ...draft, rev: 1, deleted_at: null, last_request_id: null, title: "Theirs" };
    sp().push(theirs);
    expect([(await remove(String(theirs.id), 1)).status, theirs])
      .toEqual([404, expect.objectContaining({ rev: 1, deleted_at: null })]);
    for (const [b, id] of [[{ expectedRevision: 1, requestId: uid(), force: true }, p2.id],
      [{ requestId: uid() }, p2.id], [{ expectedRevision: 1, requestId: uid() }, "not-a-uuid"]] as const) {
      expect((await delRaw(b, id)).status).toBe(400);
    }
    expect(sp()[1].deleted_at).toBeNull();
  });
  it("GET omits deleted lists, orders same-day newest-first, and enforces pilot 404 when off", async () => {
    const kept = await created({ ...draft, title: "Kept" });
    const gone = await created({ ...draft, startDate: "2026-10-26", endDate: "2026-11-01", title: "Gone" });
    expect((await remove(gone.id, 1)).status).toBe(200);
    const res = await listP();
    expect([res.headers.get("Cache-Control"), (await j<{ periods: { id: string; title: string | null }[] }>(res, 200)).periods
      .map((p) => [p.id, p.title])]).toEqual(["no-store", [[kept.id, "Kept"]]]);
    const newer = await created({ ...draft, title: "Newer" });
    sp().find((r) => r.id === kept.id)!.updated_at = "2026-10-19T08:00:00.000Z";
    sp().find((r) => r.id === newer.id)!.updated_at = "2026-10-19T09:00:00.000Z";
    expect((await j<{ periods: { id: string }[] }>(await listP(), 200)).periods.map((p) => p.id)).toEqual([newer.id, kept.id]);
    vi.stubEnv("RECIPE_PLANNING_USER_IDS", OTHER);
    const [id, before] = [uid(), sp().length];
    mocks.limit.mockClear();
    for (const r of [await listP(), await create({ ...draft, title: "Nope" }), await getP(id),
      await patch(id, 1, { title: "Nope" }), await remove(id, 1)]) {
      expect(await j(r, 404)).toMatchObject({ error: "recipe_pilot_unavailable" });
    }
    expect([sp().length, mocks.limit.mock.calls.length]).toEqual([before, 0]);
  });
});
