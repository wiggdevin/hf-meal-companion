/**
 * Phase 20 2a, S9: GET /api/shopping/recalls (spec D8) and its reader, against a fake session
 * client. A read that errors, or answers fewer rows than its own count, is a 503 and shows nothing:
 * an under-read of `catalog_barcodes` would make a food with two GTINs look like it has one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";

const REF = "11111111-1111-4111-8111-111111111111";
const PERIOD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
type Tables = Record<string, { rows: unknown[]; error?: unknown; count?: number }>;
let tables: Tables = {};
const calls: { table: string; method: string; args: unknown[] }[] = [];

function client() {
  return { from: (table: string) => {
    const chain: Record<string, unknown> = {};
    let window: [number, number] | null = null;
    for (const method of ["select", "in", "overlaps", "gte", "lte", "eq", "is", "order"]) {
      chain[method] = (...args: unknown[]) => { calls.push({ table, method, args }); return chain; };
    }
    chain.range = (from: number, to: number) => { window = [from, to]; return chain; };
    chain.then = (resolve: (v: unknown) => unknown) => {
      const t = tables[table] ?? { rows: [] };
      const rows = window ? t.rows.slice(window[0], window[1] + 1) : t.rows;
      return resolve({ data: t.error ? null : rows, error: t.error ?? null, count: t.count ?? t.rows.length });
    };
    return chain;
  } };
}

const getPeriod = vi.fn();
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: vi.fn(async () => ({ client: client(), userId: "u1" })) }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/shopping/repository", () => ({ getPeriod: (...a: unknown[]) => getPeriod(...a) }));

const { GET } = await import("@/app/api/shopping/recalls/route");
const { readRecallAlerts } = await import("@/lib/server/recall-alerts");
const { requireRecipeUser } = await import("@/lib/server/recipe-access");

const identity = { foodRefId: REF, catalogFoodRevisionId: null, purchaseState: "raw", variantKey: "plain" };
const NOW = new Date("2026-10-10T12:00:00Z");
const recall = { recall_number: "F-0002-2026", gtin14: ["00036000291452"], reason: "Seal", classification: "Class II",
  status: "Ongoing", code_info: "lots 1103", report_date: "2026-10-02" };
const happy = (): Tables => ({
  food_refs: { rows: [{ id: REF, kind: "catalog", catalog_food_id: 7 }] },
  catalog_barcodes: { rows: [{ gtin14: "00036000291452", catalog_food_id: 7, }] },
  food_recalls: { rows: [recall] },
  shopping_pantry: { rows: [{ id: "p1", identity }] },
});
const call = (query = `periodId=${PERIOD}`) => GET(new Request(`https://app.test/api/shopping/recalls?${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  tables = happy();
  getPeriod.mockResolvedValue({ period: { id: PERIOD }, lines: [{ id: "l1", origin: "plan", identity }], purchaseWindows: [], readComplete: true });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("GET /api/shopping/recalls: nothing on a failed or partial read", () => {
  it("answers 503 when a table read errors", async () => {
    for (const table of ["food_refs", "catalog_barcodes", "food_recalls"]) {
      tables = { ...happy(), [table]: { rows: [], error: { code: "57014" } } };
      const res = await call();
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: "recalls_unavailable" });
    }
  });
  it("answers 503 when a read returns fewer rows than its count (a possible second GTIN)", async () => {
    tables = { ...happy(), catalog_barcodes: { rows: [{ gtin14: "00036000291452", catalog_food_id: 7 }], count: 2 } };
    expect((await call()).status).toBe(503);
  });
  it("answers 404 for a period the account does not own, and 400 for a bad id", async () => {
    getPeriod.mockRejectedValue(new HttpError(404, "not_found", "No such list."));
    expect((await call()).status).toBe(404);
    expect((await call("periodId=not-a-uuid")).status).toBe(400);
  });
  it("passes the pilot gate's refusal through", async () => {
    vi.mocked(requireRecipeUser).mockRejectedValueOnce(new HttpError(404, "recipe_pilot_unavailable", "off"));
    expect((await call()).status).toBe(404);
  });
});

describe("GET /api/shopping/recalls: positives", () => {
  it("answers one alert for the line and one for the pantry row, scoped to this period and owner", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.periodId).toBe(PERIOD);
    expect(body.alerts.map((a: { kind: string; id: string }) => `${a.kind}:${a.id}`)).toEqual(["line:l1", "pantry:p1"]);
    expect(body.alerts[0]).toMatchObject({ recallNumber: "F-0002-2026", classification: "Class II" });
    expect(getPeriod).toHaveBeenCalledWith(expect.anything(), "u1", PERIOD);
    expect(calls.filter((c) => c.table === "shopping_pantry" && c.method === "eq").map((c) => c.args))
      .toContainEqual(["user_id", "u1"]);
    // The report window is bounded on both sides by report_date.
    expect(calls.find((c) => c.method === "gte")!.args[0]).toBe("report_date");
    expect(calls.find((c) => c.method === "lte")!.args[0]).toBe("report_date");
    // Each alert carries the identity key of the row it matched.
    expect(body.alerts[0].identityKey).toBe(body.alerts[1].identityKey);
    expect(body.alerts[0].identityKey).toContain(REF);
  });
  it("never matches a manual line, whose name can be edited apart from its kept identity", async () => {
    getPeriod.mockResolvedValue({ period: { id: PERIOD }, lines: [{ id: "l1", origin: "manual", identity }],
      purchaseWindows: [], readComplete: true });
    const body = await (await call()).json();
    expect(body.alerts.map((a: { kind: string }) => a.kind)).toEqual(["pantry"]);
  });
  it("answers 503 when the list read is incomplete", async () => {
    getPeriod.mockResolvedValue({ period: { id: PERIOD }, lines: [], purchaseWindows: [], readComplete: false });
    const res = await call();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "recalls_unavailable" });
  });
  it("reads the pantry alone with no periodId, and checks no period", async () => {
    const body = await (await call("")).json();
    expect(body).toMatchObject({ periodId: null });
    expect(body.alerts.map((a: { kind: string }) => a.kind)).toEqual(["pantry"]);
    expect(getPeriod).not.toHaveBeenCalled();
  });
  it("pages the pantry past one page and answers 503 when a page falls short of the count", async () => {
    const many = Array.from({ length: 1100 }, (_, i) => ({ id: `p${i}`, identity }));
    tables = { ...happy(), shopping_pantry: { rows: many } };
    const body = await (await call()).json();
    expect(body.alerts.filter((a: { kind: string }) => a.kind === "pantry")).toHaveLength(1100);
    tables = { ...happy(), shopping_pantry: { rows: many.slice(0, 600), count: 1100 } };
    expect((await call()).status).toBe(503);
  });
  it("treats an uppercase ref as the same food, and a malformed or empty ref as no match", async () => {
    const upper = { ...identity, foodRefId: REF.toUpperCase() };
    const empty = { ...identity, foodRefId: "" };
    const bad = { ...identity, foodRefId: "not-a-uuid" };
    const out = await readRecallAlerts(client() as never, [
      { kind: "line", id: "up", identity: upper as never },
      { kind: "line", id: "empty", identity: empty as never },
      { kind: "line", id: "bad", identity: bad as never },
    ], NOW);
    expect(out.map((a) => a.id)).toEqual(["up"]);
  });
  it("does not match a report dated after today (UTC)", async () => {
    tables = { ...happy(), food_recalls: { rows: [{ ...recall, report_date: "2026-10-11" }] } };
    const out = await readRecallAlerts(client() as never, [{ kind: "line", id: "l1", identity: identity as never }], NOW);
    expect(out).toEqual([]);
  });
  it("answers no alerts, and asks about no recalls, for rows that resolve to no catalog food", async () => {
    tables = { ...happy(), food_refs: { rows: [{ id: REF, kind: "user", catalog_food_id: null }] } };
    expect(await (await call()).json()).toMatchObject({ alerts: [] });
    expect(calls.some((c) => c.table === "food_recalls")).toBe(false);
  });
});

describe("readRecallAlerts", () => {
  it("reads only the 365-day window and never asks with no rows", async () => {
    expect(await readRecallAlerts(client() as never, [], NOW)).toEqual([]);
    expect(calls).toEqual([]);
    const out = await readRecallAlerts(client() as never, [{ kind: "line", id: "l1", identity: identity as never }], NOW);
    expect(out).toHaveLength(1);
    expect(calls.find((c) => c.method === "gte")!.args).toEqual(["report_date", "2025-10-10"]);
    expect(calls.find((c) => c.method === "lte")!.args).toEqual(["report_date", "2026-10-10"]);
  });
  it("reads a food with two stored GTINs as no match", async () => {
    tables = { ...happy(), catalog_barcodes: { rows: [{ gtin14: "00036000291452", catalog_food_id: 7 },
      { gtin14: "00012345678905", catalog_food_id: 7 }] } };
    expect(await readRecallAlerts(client() as never, [{ kind: "line", id: "l1", identity: identity as never }], NOW)).toEqual([]);
  });
});
