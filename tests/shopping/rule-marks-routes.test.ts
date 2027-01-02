/** Shopping rule-mark routes, openFDA recall cron/`refreshFoodRecalls`, and GET `/api/shopping/recalls`. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { HttpError } from "@/lib/server/auth";
import sample from "../fixtures/recalls/synthetic-sample.json";
import {
  type DbCall, jsonReq, lineRow, PB_REF, PERIOD_ID, periodRow, recordingDb, refId,
  RICE_REF, ROUTE_USER, ruleFacts, type TableSpec, uuid,
} from "./_s3_routes";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), profile: vi.fn(), evidence: vi.fn(), createLineOnce: vi.fn(), patchLine: vi.fn(),
  putPantry: vi.fn(), preview: vi.fn(), accept: vi.fn(), getPeriod: vi.fn(), stubPeriod: false,
  admin: { from: vi.fn(), rpc: vi.fn() },
}));
vi.mock("@/lib/server/list-people", () => ({ listRole: async () => ({ host: null, sharedSince: null }) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocks.admin }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/recipe-plan", () => ({
  noStore: { "Cache-Control": "no-store" }, previewShopping: mocks.preview, acceptPreview: mocks.accept,
}));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/policy-profile", () => ({ readPolicyProfile: mocks.profile }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: mocks.evidence,
}));
vi.mock("@/lib/shopping/repository", async (orig) => {
  const real = await orig<typeof import("@/lib/shopping/repository")>();
  return {
    ...real, createLineOnce: mocks.createLineOnce, patchLine: mocks.patchLine, putPantry: mocks.putPantry,
    getPeriod: (...a: Parameters<typeof real.getPeriod>) => mocks.stubPeriod ? mocks.getPeriod(...a) : real.getPeriod(...a),
  };
});
import { GET as getPeriodRoute } from "@/app/api/shopping/periods/[id]/route";
import { POST as postLine } from "@/app/api/shopping/periods/[id]/lines/route";
import { GET as getPantry, PUT as putPantryRoute } from "@/app/api/shopping/pantry/route";
import { PATCH as patchLineRoute } from "@/app/api/shopping/periods/[id]/lines/[lineId]/route";
import { POST as previewRoute } from "@/app/api/shopping/preview/route";
import { POST as acceptRoute } from "@/app/api/shopping/accept/route";
import { GET as CRON_GET, POST as CRON_POST } from "@/app/api/cron/food-recalls/route";
import { GET as getRecalls } from "@/app/api/shopping/recalls/route";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { MAX_RECORDS, refreshFoodRecalls, reportDate, toRow, windowStart } from "@/lib/server/food-recalls";
import { readRecallAlerts } from "@/lib/server/recall-alerts";
import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { groupAlerts } from "@/lib/shopping/recall-client";
import { withShoppingRuleMarks } from "@/lib/shopping/rule-marks";
import type { ShoppingLine } from "@/lib/shopping/types";
import { weekFoods } from "@/lib/shopping/week/foods";
import { newSaveJob, saveWeek, type SavePorts } from "@/lib/shopping/week/save";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultShoppingDraft } from "@/lib/shopping/contracts";

type Marked = { name: string; ruleMark: unknown };
const pParams = { params: Promise.resolve({ id: PERIOD_ID }) };
const draft = (name: string) => ({
  origin: "manual", name, identity: null, category: "manual", needGrams: null, confirmedStockGrams: null,
  buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown", sources: [],
  pinned: false, checked: false, note: null,
});
const mapped = (r: ReturnType<typeof lineRow>) => ({
  id: r.id, periodId: PERIOD_ID, origin: r.origin, name: r.name, identity: r.identity, category: r.category,
  needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
  purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, revision: 1,
});
const verdict = (m: Marked) => (m.ruleMark as { verdict?: string } | null)?.verdict ?? null;
let calls: DbCall[];
const dbWith = (tables: Record<string, TableSpec>, userId = ROUTE_USER) => {
  const client = recordingDb(tables, calls); mocks.auth.mockResolvedValue({ client, userId }); return client;
};
const getLines = async () => ((await (await getPeriodRoute(new Request("http://test"), pParams)).json()) as { lines: Marked[] }).lines;

beforeEach(() => {
  calls = []; mocks.stubPeriod = false; vi.restoreAllMocks();
  for (const m of [mocks.createLineOnce, mocks.patchLine, mocks.putPantry, mocks.preview, mocks.accept, mocks.getPeriod]) m.mockReset();
  mocks.profile.mockReset().mockResolvedValue({ profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] }, rev: 2, instances: [] });
  mocks.evidence.mockReset().mockResolvedValue({ status: "ready", preferenceFlags: [], byIdentity: {
    [`ref:${PB_REF}`]: ruleFacts({ allergenTags: ["peanut"], foodName: "Peanut butter" }),
    [`ref:${RICE_REF}`]: ruleFacts({
      foodName: "Rice, white, cooked", allergenEvidence: { peanut: { level: "not_listed", labelComplete: true } },
    }),
  } });
  vi.mocked(enforceRateLimit).mockClear();
});

describe("shopping routes attach current-rule marks", () => {
  it("marks GET period/pantry, POST manual, PATCH line, PUT pantry, preview, and accept", async () => {
    dbWith({
      shopping_periods: [periodRow()], shopping_purchase_windows: [], user_food_prefs: [],
      shopping_lines: [
        lineRow(uuid("b1"), "Peanut butter", PB_REF),
        lineRow(uuid("b2"), "Rice", RICE_REF), lineRow(uuid("b3"), "paper towels", null),
      ],
    });
    const g = await getPeriodRoute(new Request(`http://test/api/shopping/periods/${PERIOD_ID}`), pParams);
    expect([g.status, ((await g.json()) as { lines: Marked[] }).lines.map((l) => [l.name, l.ruleMark])]).toEqual([200, [
      ["paper towels", null],
      ["Peanut butter", { verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." }],
      ["Rice", null],
    ]]);
    expect([mocks.evidence.mock.calls.length, mocks.evidence.mock.calls[0][0]]).toEqual([1, ROUTE_USER]);
    for (const t of ["shopping_periods", "shopping_lines", "shopping_purchase_windows", "user_food_prefs"]) {
      expect(calls.some((c) => c.table === t && c.method === "eq" && c.args[0] === "user_id" && c.args[1] === ROUTE_USER)).toBe(true);
    }
    const client = dbWith({ user_food_prefs: [] });
    mocks.createLineOnce.mockImplementation(async (_c, _u, period, line) => ({
      created: true, line: { ...line, id: uuid("c1"), periodId: period, revision: 1 },
    }));
    const pbRes = await postLine(jsonReq({ requestId: crypto.randomUUID(), line: draft("peanut butter") }), pParams);
    expect([pbRes.status, await pbRes.json()]).toEqual([201, expect.objectContaining({
      created: true, line: expect.objectContaining({ ruleMark: expect.objectContaining({ verdict: "blocked" }) }),
    })]);
    expect(mocks.createLineOnce).toHaveBeenCalledWith(
      client, ROUTE_USER, PERIOD_ID, expect.objectContaining({ name: "peanut butter" }), expect.any(String),
    );
    const tw = await postLine(jsonReq({ requestId: crypto.randomUUID(), line: draft("paper towels") }), pParams);
    expect([tw.status, ((await tw.json()) as { line: Marked }).line.ruleMark]).toEqual([201, null]);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    dbWith({ user_food_prefs: [], shopping_pantry: [{ id: uuid("d1"), user_id: ROUTE_USER, name: "Peanut butter",
      identity: refId(PB_REF), confirmed_grams: 340, confirmed_at: "2026-10-01T00:00:00Z", rev: 1 }] });
    expect(((await (await getPantry(new Request("http://test/api/shopping/pantry"))).json()) as { items: Marked[] }).items[0].ruleMark)
      .toMatchObject({ verdict: "blocked" });
    mocks.profile.mockRejectedValueOnce(new Error("constraint read failed"));
    const pf = await getPantry(new Request("http://test/api/shopping/pantry"));
    expect([pf.status, ((await pf.json()) as { items: Marked[] }).items[0].ruleMark])
      .toEqual([200, expect.objectContaining({ verdict: "unknown" })]);
    warn.mockRestore();

    dbWith({ recipe_plan_previews: [{ kind: "shopping" }] });
    const pb = mapped(lineRow(uuid("b9"), "Peanut butter", PB_REF));
    mocks.patchLine.mockResolvedValue({ ...pb, checked: true, revision: 2 });
    const pr = await patchLineRoute(jsonReq({ expectedRevision: 1, requestId: crypto.randomUUID(), patch: { checked: true } }, "PATCH"),
      { params: Promise.resolve({ id: PERIOD_ID, lineId: pb.id }) });
    expect([pr.status, ((await pr.json()) as { line: Marked }).line.ruleMark])
      .toEqual([200, expect.objectContaining({ verdict: "blocked" })]);
    mocks.putPantry.mockImplementation(async (_c, user, item) => ({
      ...item, id: uuid("d2"), userId: user, source: "manual" as const, confirmedAt: "2026-10-05T00:00:00Z", revision: 1,
    }));
    const pt = await putPantryRoute(jsonReq({ requestId: crypto.randomUUID(), expectedRevision: null,
      item: { name: "Rice", identity: refId(RICE_REF), confirmedGrams: 500 } }, "PUT"));
    expect([pt.status, ((await pt.json()) as { item: Marked }).item.ruleMark]).toEqual([200, null]);
    mocks.preview.mockResolvedValue({ previewId: "p", lines: [pb], choices: [] });
    const pv = await previewRoute(jsonReq({ draft: { startDate: "2026-10-05", endDate: "2026-10-11", timezone: "UTC", people: 1,
      mealCoverage: ["meal-1"], mode: "simple", effort: "none", maxActiveMinutes: null, variety: "balanced", budgetAmount: null,
      currency: null, locale: null, lockMode: "none" }, basket: [] }));
    expect([pv.status, await pv.json()]).toEqual([200, expect.objectContaining({ previewId: "p",
      lines: [expect.objectContaining({ ruleMark: expect.objectContaining({ verdict: "blocked" }) })] })]);
    const ab = { previewId: uuid("fa"), requestId: crypto.randomUUID() };
    mocks.accept.mockResolvedValue({ period: null, lines: [pb], purchaseWindows: [], selections: [] });
    expect(((await (await acceptRoute(jsonReq(ab))).json()) as { lines: Marked[] }).lines[0].ruleMark)
      .toMatchObject({ verdict: "blocked" });
    mocks.accept.mockResolvedValue({ period: null, purchaseWindows: [], selections: [] });
    expect(((await (await acceptRoute(jsonReq(ab))).json()) as { lines: unknown[] }).lines).toEqual([]);
  });

  it("handles user Avoid names, fail-closed reads, split pinned revs, Avoid families, and 1000-row paging", async () => {
    const av = uuid("a9");
    dbWith({
      shopping_periods: [periodRow()], shopping_purchase_windows: [],
      shopping_lines: [lineRow(uuid("b4"), "granola", null), lineRow(uuid("b5"), "paper towels", null)],
      user_food_prefs: [{ food_ref_id: av, status: "avoid" }],
      food_refs: [{ id: av, kind: "user", catalog_food_id: null, user_food_id: "uf-1" }], user_foods: [{ name: "Granola" }],
    });
    mocks.profile.mockResolvedValue({ profile: EMPTY_PROFILE, rev: 1, instances: [] });
    expect((await getLines()).map((l) => [l.name, l.ruleMark]))
      .toEqual([["granola", { verdict: "blocked", reason: "granola is on your Avoid list." }], ["paper towels", null]]);
    expect(calls.some((c) => c.table === "user_foods" && c.method === "eq"
      && c.args[0] === "user_id" && c.args[1] === ROUTE_USER)).toBe(true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const lines = [lineRow(uuid("bb"), "Rice", RICE_REF),
      lineRow(uuid("bc"), "peanut butter", null), lineRow(uuid("bd"), "paper towels", null)];
    dbWith({ shopping_periods: [periodRow()], shopping_lines: lines, shopping_purchase_windows: [], user_food_prefs: [] });
    mocks.profile.mockResolvedValue({ profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] }, rev: 2, instances: [] });
    mocks.evidence.mockRejectedValueOnce(new Error("evidence read failed"));
    expect((await getLines()).map((l) => [l.name, verdict(l)]))
      .toEqual([["paper towels", null], ["peanut butter", "blocked"], ["Rice", "unknown"]]);
    mocks.profile.mockResolvedValue({ profile: EMPTY_PROFILE, rev: 1, instances: [] });
    mocks.evidence.mockResolvedValue({ status: "unavailable", preferenceFlags: [], byIdentity: {} });
    // The diet settings come with the evidence: without them a typed food cannot be called fine. Paper towels are not a food.
    expect((await getLines()).map(verdict)).toEqual([null, "unknown", "unknown"]);
    mocks.profile.mockResolvedValue({ profile: { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] }, rev: 2, instances: [] });
    mocks.evidence.mockResolvedValue({ status: "ready", preferenceFlags: [], byIdentity: {} });
    dbWith({ shopping_periods: [periodRow()], shopping_lines: lines, shopping_purchase_windows: [],
      user_food_prefs: [{ food_ref_id: "x", status: "avoid" }], food_refs: new Error("too large") });
    expect((await getLines()).map(verdict)).toEqual(["unknown", "blocked", "unknown"]);
    warn.mockRestore(); expect(calls.some((c) => c.table === "user_food_prefs" && c.method === "range")).toBe(true);

    mocks.evidence.mockReset().mockImplementation(
      async (_u: string, items: { foodRefId: string; catalogFoodRevisionId: number | null }[]) => ({
        status: "ready", preferenceFlags: [],
        byIdentity: Object.fromEntries(items.map((i) => [`ref:${i.foodRefId}`, ruleFacts(
          i.catalogFoodRevisionId === 1 ? { foodName: "Spread", allergenTags: ["peanut"] }
            : { foodName: "Spread", allergenEvidence: { peanut: { level: "not_listed", labelComplete: true } } },
        )])),
      }),
    );
    const pins = [{ name: "Spread", identity: refId(PB_REF, 1) }, { name: "Spread", identity: refId(PB_REF, 2) }];
    const pinCtx = await loadShoppingRuleContext(recordingDb({ user_food_prefs: [] }, calls), ROUTE_USER, pins);
    const evRevs = mocks.evidence.mock.calls.map((c) =>
      (c[1] as { catalogFoodRevisionId: number }[]).map((i) => i.catalogFoodRevisionId));
    expect([evRevs, withShoppingRuleMarks(pins, pinCtx).map((i) => i.ruleMark?.verdict ?? null)])
      .toEqual([[[1], [2]], ["blocked", null]]);
    mocks.profile.mockResolvedValue({ profile: EMPTY_PROFILE, rev: 1, instances: [] });
    const fam = [{ name: "Rice", identity: null, sources: [{ ingredientName: "cooked rice" }, { ingredientName: "white rice" }] },
      { name: "paper towels", identity: null }];
    const markFam = async (rows: TableSpec) => {
      calls.length = 0;
      const db = recordingDb({ user_food_prefs: [], food_membership_revisions: rows }, calls);
      const ctx = await loadShoppingRuleContext(db, ROUTE_USER, fam);
      return { ctx, v: withShoppingRuleMarks(fam, ctx).map((i) => i.ruleMark?.verdict ?? null) };
    };
    const wSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await markFam([{ name_norm: "cooked rice" }])).v).toEqual(["blocked", null]);
    expect(calls.filter((c) => c.table === "food_membership_revisions" && c.method === "eq").map((c) => c.args))
      .toEqual([["user_id", ROUTE_USER], ["status", "avoid"]]);
    expect([(await markFam([])).v, (await markFam(new Error("page failed"))).ctx.avoid]).toEqual([[null, null], null]);
    wSpy.mockRestore();
    const full = Array.from({ length: 1000 }, (_, i) => ({ food_ref_id: uuid(String(i)), status: "avoid" }));
    let page = 0;
    const base = recordingDb({
      food_refs: [{ id: full[0].food_ref_id, kind: "catalog", catalog_food_id: 42, user_food_id: null }],
      catalog_food_revisions: [{ description: "Granola, homemade" }],
    }, calls);
    const paged = { from: (t: string) => {
      if (t !== "user_food_prefs") return base.from(t);
      const rows = page++ === 0 ? full : []; const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gt", "order", "range"]) {
        q[m] = (...a: unknown[]) => { calls.push({ table: t, method: m, args: a }); return q; };
      }
      q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res); return q;
    } } as unknown as SupabaseClient;
    const pItems = [{ name: "granola", identity: null }, { name: "paper towels", identity: null }];
    const pCtx = await loadShoppingRuleContext(paged, ROUTE_USER, pItems);
    expect([calls.filter((c) => c.table === "user_food_prefs" && c.method === "gt").map((c) => c.args), page, pCtx.avoid?.refIds.size,
      withShoppingRuleMarks(pItems, pCtx).map((i) => i.ruleMark?.verdict ?? null)])
      .toEqual([[["food_ref_id", full[999].food_ref_id]], 2, 1000, ["blocked", null]]);
  });
});

describe("food-recalls cron, refreshFoodRecalls, GET /api/shopping/recalls, and readRecallAlerts", () => {
  const REF = "11111111-1111-4111-8111-111111111111"; const PERIOD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const NOW = new Date("2026-10-10T12:00:00Z");
  const idObj = { foodRefId: REF, catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "plain" };
  const recRow = { recall_number: "F-0002-2026", gtin14: ["00036000291452"], reason: "Seal",
    classification: "Class II", status: "Ongoing", code_info: "lots 1103", report_date: "2026-10-02" };
  const happy = (): Record<string, TableSpec> => ({
    food_refs: { rows: [{ id: REF, kind: "catalog", catalog_food_id: 7 }] },
    catalog_barcodes: { rows: [{ gtin14: "00036000291452", catalog_food_id: 7 }] },
    food_recalls: { rows: [recRow] }, shopping_pantry: { rows: [{ id: "p1", identity: idObj }] },
  });
  const res = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
  const pg = (results: unknown[], total = results.length) => res({ meta: { results: { total } }, results });
  const noMatch = () => res({ error: { code: "NOT_FOUND", message: "No matches found!" } }, 404);
  const rc = (n: number) => ({ recall_number: `X-${n}-2026`, report_date: "20261001", product_description: "x" });
  const k = (s = 0) => Array.from({ length: 1000 }, (_, i) => rc(s + i));
  const callApi = (q = `periodId=${PERIOD}`) => getRecalls(new Request(`https://app.test/api/shopping/recalls?${q}`));
  const callCron = (tok?: string, method = "GET") => (method === "GET" ? CRON_GET : CRON_POST)(
    new Request("https://app.test/api/cron/food-recalls", { method, headers: tok ? { authorization: `Bearer ${tok}` } : {} }),
  );
  let upserts: unknown[][] = []; let newest: string | null = null; let readErr: unknown = null; let writeErr: unknown = null;
  let tables: Record<string, TableSpec> = {};
  beforeEach(() => {
    upserts = []; newest = null; readErr = null; writeErr = null; tables = happy(); mocks.stubPeriod = true;
    mocks.getPeriod.mockResolvedValue({
      period: { id: PERIOD }, lines: [{ id: "l1", origin: "plan", identity: idObj }], purchaseWindows: [], readComplete: true,
    });
    mocks.auth.mockImplementation(async () => ({ client: recordingDb(tables, calls), userId: "u1" }));
    mocks.admin.from.mockImplementation((t: string) => {
      if (t !== "food_recalls") throw new Error(`unexpected table ${t}`);
      const q = { select: () => q, not: () => q, order: () => q,
        limit: () => Promise.resolve({ data: newest ? [{ report_date: newest }] : [], error: readErr }) };
      return q;
    });
    mocks.admin.rpc.mockImplementation((n: string, a: { rows: unknown[] }) => {
      if (n !== "upsert_food_recalls") throw new Error(`unexpected rpc ${n}`);
      upserts.push(a.rows); return Promise.resolve({ error: writeErr });
    });
    vi.stubEnv("CRON_SECRET", "cron-secret"); vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  it("gates cron, rejects bad/partial openFDA pages, handles cap/incremental/dedupe/parsing", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect([(await callCron("wrong")).status, (await callCron()).status, upserts]).toEqual([401, 401, []]);
    expect([vi.mocked(enforceRateLimit).mock.calls.length, spy.mock.calls.length]).toEqual([0, 0]);
    spy.mockResolvedValueOnce(new Response("down", { status: 503 }));
    expect([(await callCron("cron-secret", "POST")).status, upserts]).toEqual([500, []]);
    spy.mockResolvedValueOnce(res(sample)); const ok = await callCron("cron-secret");
    expect([ok.status, await ok.json()]).toEqual([200, expect.objectContaining({ fetched: 5, written: 5 })]);
    expect(enforceRateLimit).toHaveBeenCalledWith("cron:food-recalls", 12, 3600);
    upserts = [];
    const bads: [() => ReturnType<typeof vi.fn>, RegExp][] = [
      [() => vi.fn().mockResolvedValueOnce(pg(k(), 1200)).mockResolvedValueOnce(new Response("no", { status: 500 })), /HTTP 500/],
      [() => vi.fn().mockResolvedValueOnce(pg(k(), 1200)).mockResolvedValueOnce(pg([rc(2000)], 1200)), /1 of 200/],
      [() => vi.fn().mockResolvedValueOnce(pg(k(), 1200)).mockResolvedValueOnce(noMatch()), /404/],
      [() => vi.fn().mockResolvedValue(pg([rc(1)], 3)), /1 of 3/],
      [() => vi.fn().mockResolvedValueOnce(pg(k(), 1200))
        .mockResolvedValueOnce(pg(Array.from({ length: 200 }, (_, i) => rc(1000 + i)), 1300)), /changed/],
      [() => vi.fn().mockResolvedValue(res({ results: [rc(1)] })), /total/],
      [() => vi.fn().mockResolvedValue(res({ error: { code: "BAD" } })), /results/],
      [() => vi.fn().mockResolvedValue(res({}, 404)), /404/],
    ];
    for (const [mk, err] of bads) {
      await expect(refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: mk() as unknown as typeof fetch }))
        .rejects.toThrow(err);
      expect(upserts).toEqual([]);
    }
    readErr = { code: "42P01" }; const never = vi.fn();
    await expect(refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: never })).rejects.toThrow(/could not be read/);
    expect(never).not.toHaveBeenCalled(); readErr = null;
    expect(await refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: vi.fn().mockResolvedValue(noMatch()) }))
      .toMatchObject({ fetched: 0, written: 0 });
    const urls: string[] = []; const empty = vi.fn(async (u: string) => { urls.push(u); return pg([]); });
    await refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: empty as never });
    newest = "2026-09-20"; await refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: empty as never });
    expect([urls[0].includes("search=report_date:[20251010+TO+20261010]"), urls[0].includes("sort=report_date:asc"),
      urls[1].includes("search=report_date:[20260722+TO+20261010]")]).toEqual([true, true, true]);
    newest = null; const cap = vi.fn(async (u: string) => pg(k(Number(new URL(u).searchParams.get("skip"))), 6000));
    expect(await refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: cap as never }))
      .toMatchObject({ fetched: MAX_RECORDS, written: MAX_RECORDS });
    expect([cap.mock.calls.length, upserts.flat().length]).toEqual([MAX_RECORDS / 1000, MAX_RECORDS]);
    upserts = []; newest = "2026-09-20";
    const inc = vi.fn(async (u: string) => { const p = new URL(u).searchParams;
      return pg(Array.from({ length: Number(p.get("limit")) }, (_, i) => rc(Number(p.get("skip")) + i)), 5600); });
    expect([await refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: inc as never }), upserts.length])
      .toEqual([expect.objectContaining({ fetched: 5600, written: 5600 }), 1]);
    upserts = []; newest = null; mocks.admin.rpc.mockClear();
    const twoPg = vi.fn(async (u: string) => pg(k(Number(new URL(u).searchParams.get("skip"))), 2000));
    await refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: twoPg as never });
    expect([mocks.admin.rpc.mock.calls.length, upserts[0].length]).toEqual([1, 2000]);
    upserts = []; const long = `UPC 036000291452; ${"lot 1103, ".repeat(5000)}end`;
    expect(toRow({ recall_number: "L-1", code_info: long }, NOW.toISOString())?.code_info).toBe(long.trim());
    const dupFetch = vi.fn().mockResolvedValue(pg([...sample.results, sample.results[0]]));
    const dup = await refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: dupFetch });
    const gtinMap = Object.fromEntries((upserts.flat() as { recall_number: string; gtin14: string[] }[])
      .map((r) => [r.recall_number, r.gtin14]));
    expect([dup, gtinMap]).toEqual([expect.objectContaining({ fetched: 6, written: 5 }), { "F-0001-2026": ["00012345678905"],
      "F-0002-2026": ["00036000291452"], "F-0003-2026": [], "F-0004-2026": [], "F-0005-2026": ["00694161259119"] }]);
    expect([toRow({ product_description: "x" }, "t"), toRow(null, "t"), reportDate("20261301"), reportDate("20260230"),
      reportDate("20261007"), toRow({ recall_number: "A-1", report_date: "garbage" }, "t")?.report_date,
      windowStart("nope", NOW).toISOString().slice(0, 10)]).toEqual([null, null, null, null, "2026-10-07", null, "2025-10-10"]);
    writeErr = { code: "42501" };
    await expect(refreshFoodRecalls(mocks.admin as never, { now: NOW, fetchImpl: vi.fn().mockResolvedValue(pg([rc(1)])) }))
      .rejects.toThrow(/written/);
  });
  it("shows a recall report on a food that the guided sheet saved, and on none that has no record", async () => {
    const liked = [["Yogurt", REF], ["Kefir", null]].map(([name, foodRefId]) => ({ name: name!, why: "starred" as const, role: null, mark: null,
      identity: foodRefId ? { foodRefId, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased" as const, variantKey: "as_purchased" } : null }));
    const { foods } = weekFoods({ parts: [], liked, avoid: [], pantry: [], listed: [], people: 1, metric: false }), lines: ShoppingLine[] = [];
    const add: SavePorts["add"] = async (periodId, name, id, _account, extra) => {
      const line = { id, periodId, name, origin: "manual", identity: extra?.identity ?? null } as ShoppingLine; lines.unshift(line); return line;
    };
    try {
      await saveWeek({ account: bindAccount("u1"), job: newSaveJob(PERIOD), draft: defaultShoppingDraft("2026-10-10", "UTC"), storePlaceId: null, ports: { create: vi.fn(), add },
        picks: foods.map((f) => ({ name: f.name, note: null, suggested: f.ticked, identity: f.identity })) });
    } finally { unbindAccount(); }
    mocks.getPeriod.mockResolvedValueOnce({ period: { id: PERIOD }, lines, purchaseWindows: [], readComplete: true });
    const { alerts } = await (await callApi()).json(), shown = groupAlerts(alerts, "line", lines);
    expect(lines.map((l) => [l.name, l.identity?.catalogFoodRevisionId, shown.get(l.id)?.map((a) => a.recallNumber)]).sort())
      .toEqual([["Kefir", null, undefined], ["Yogurt", null, ["F-0002-2026"]]]);
  });
  it("handles GET /api/shopping/recalls errors, scoping, paging, pantry-only, window, GTIN, and ref guards", async () => {
    for (const t of ["food_refs", "catalog_barcodes", "food_recalls"]) {
      tables = { ...happy(), [t]: { rows: [], error: { code: "57014" } } };
      const r = await callApi();
      expect([r.status, await r.json()]).toEqual([503, expect.objectContaining({ error: "recalls_unavailable" })]);
    }
    tables = { ...happy(), catalog_barcodes: { rows: [{ gtin14: "00036000291452", catalog_food_id: 7 }], count: 2 } };
    expect((await callApi()).status).toBe(503); tables = happy();
    mocks.getPeriod.mockResolvedValueOnce({ period: { id: PERIOD }, lines: [], purchaseWindows: [], readComplete: false });
    const part = await callApi();
    expect([part.status, await part.json()]).toEqual([503, expect.objectContaining({ error: "recalls_unavailable" })]);
    mocks.getPeriod.mockRejectedValueOnce(new HttpError(404, "not_found", "No such list."));
    expect([(await callApi()).status, (await callApi("periodId=not-a-uuid")).status, (await callApi("of=lines")).status]).toEqual([404, 400, 400]);
    expect(await (await callApi("of=foods")).json()).toEqual({ foods: [] });
    mocks.auth.mockRejectedValueOnce(new HttpError(404, "recipe_pilot_unavailable", "off"));
    expect((await callApi()).status).toBe(404);
    const r = await callApi(); const b = await r.json();
    expect([r.status, r.headers.get("cache-control"), b.periodId, b.alerts.map((a: { kind: string; id: string }) => `${a.kind}:${a.id}`)])
      .toEqual([200, "no-store", PERIOD, ["line:l1", "pantry:p1"]]);
    expect([b.alerts[0].recallNumber, b.alerts[0].classification, b.alerts[0].identityKey === b.alerts[1].identityKey,
      b.alerts[0].identityKey.includes(REF)]).toEqual(["F-0002-2026", "Class II", true, true]);
    expect(mocks.getPeriod).toHaveBeenCalledWith(expect.anything(), "u1", PERIOD);
    expect(calls.filter((c) => c.table === "shopping_pantry" && c.method === "eq").map((c) => c.args)).toContainEqual(["user_id", "u1"]);
    const reports = calls.filter((c) => c.table === "food_recalls");
    expect([reports.find((c) => c.method === "gte")!.args[0], reports.find((c) => c.method === "lte")!.args[0]])
      .toEqual(["report_date", "report_date"]);
    mocks.getPeriod.mockResolvedValueOnce({
      period: { id: PERIOD }, purchaseWindows: [], readComplete: true,
      lines: [{ id: "typed", origin: "manual", identity: null }, { id: "named", origin: "manual", identity: { ...idObj, foodRefId: null } },
        { id: "bundled", origin: "manual", identity: { ...idObj, foodRefId: null, foodDbId: "yogurt" } }, { id: "l2", origin: "manual", identity: idObj }],
    });
    expect((await (await callApi()).json()).alerts.map((a: { kind: string; id: string }) => `${a.kind}:${a.id}`)).toEqual(["line:l2", "pantry:p1"]);
    mocks.getPeriod.mockClear(); const po = await (await callApi("")).json();
    expect([po.periodId, po.alerts.map((a: { kind: string }) => a.kind), mocks.getPeriod.mock.calls.length]).toEqual([null, ["pantry"], 0]);
    const many = Array.from({ length: 1100 }, (_, i) => ({ id: `p${i}`, identity: idObj }));
    tables = { ...happy(), shopping_pantry: { rows: many } };
    expect((await (await callApi()).json()).alerts.filter((a: { kind: string }) => a.kind === "pantry")).toHaveLength(1100);
    tables = { ...happy(), shopping_pantry: { rows: many.slice(0, 600), count: 1100 } };
    expect((await callApi()).status).toBe(503);
    calls.length = 0; tables = { ...happy(), food_refs: { rows: [{ id: REF, kind: "user", catalog_food_id: null }] } };
    expect([await (await callApi()).json(), calls.some((c) => c.table === "food_recalls")])
      .toEqual([expect.objectContaining({ alerts: [] }), false]);
    calls.length = 0; tables = happy();
    expect([await readRecallAlerts(recordingDb(tables, calls) as never, [], NOW), calls]).toEqual([[], []]);
    const out = await readRecallAlerts(recordingDb(tables, calls) as never, [
      { kind: "line", id: "up", identity: { ...idObj, foodRefId: REF.toUpperCase() } as never },
      { kind: "line", id: "empty", identity: { ...idObj, foodRefId: "" } as never },
      { kind: "line", id: "bad", identity: { ...idObj, foodRefId: "not-a-uuid" } as never },
    ], NOW);
    expect([out.map((a) => a.id), calls.find((c) => c.method === "gte")!.args, calls.find((c) => c.method === "lte")!.args])
      .toEqual([["up"], ["report_date", "2025-10-10"], ["report_date", "2026-10-10"]]);
    tables = { ...happy(), food_recalls: { rows: [{ ...recRow, report_date: "2026-10-11" }] } };
    expect(await readRecallAlerts(recordingDb(tables) as never, [{ kind: "line", id: "l1", identity: idObj as never }], NOW)).toEqual([]);
    tables = { ...happy(), catalog_barcodes: { rows: [
      { gtin14: "00036000291452", catalog_food_id: 7 }, { gtin14: "00012345678905", catalog_food_id: 7 },
    ] } };
    expect(await readRecallAlerts(recordingDb(tables) as never, [{ kind: "line", id: "l1", identity: idObj as never }], NOW)).toEqual([]);
  });
});
