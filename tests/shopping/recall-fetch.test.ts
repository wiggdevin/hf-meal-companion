/**
 * Phase 20 2a, S9 recall data (spec D7): the daily openFDA read. No network: `fetch` is a stub
 * answering the stored synthetic fixture. The negatives come first: a failed fetch writes nothing,
 * a bad cron secret does nothing, a joined digit run yields no code.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import sample from "../fixtures/recalls/synthetic-sample.json";

const admin = { from: vi.fn() };
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));

const { refreshFoodRecalls, toRow, windowStart, reportDate, MAX_RECORDS } = await import("@/lib/server/food-recalls");
const { enforceRateLimit } = await import("@/lib/server/ratelimit");
const { GET, POST } = await import("@/app/api/cron/food-recalls/route");

const NOW = new Date("2026-10-10T12:00:00Z");
let upserts: unknown[][] = [];
let newest: string | null = null;
let readError: unknown = null;
let writeError: unknown = null;

function fakeAdmin() {
  admin.from.mockImplementation((table: string) => {
    if (table !== "food_recalls") throw new Error(`unexpected table ${table}`);
    const read = { select: () => read, not: () => read, order: () => read, limit: () => Promise.resolve({
      data: newest ? [{ report_date: newest }] : [], error: readError }) };
    return { ...read, upsert: (rows: unknown[]) => { upserts.push(rows); return Promise.resolve({ error: writeError }); } };
  });
}
const page = (results: unknown[]) => new Response(JSON.stringify({ results }), { status: 200 });
const record = (n: number) => ({ recall_number: `X-${n}-2026`, report_date: "20261001", product_description: "x" });

beforeEach(() => {
  vi.clearAllMocks();
  upserts = []; newest = null; readError = null; writeError = null;
  fakeAdmin();
  vi.stubEnv("CRON_SECRET", "cron-secret");
});

describe("the cron route", () => {
  const call = (token?: string, method = "GET") => (method === "GET" ? GET : POST)(
    new Request("https://app.test/api/cron/food-recalls", { method, headers: token ? { authorization: `Bearer ${token}` } : {} }));

  it("refuses a caller without the cron secret before the limit, the fetch or any write", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect((await call("wrong")).status).toBe(401);
    expect((await call()).status).toBe(401);
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(upserts).toEqual([]);
    fetchSpy.mockRestore();
  });

  it("a failed fetch answers 500, logs and writes nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("down", { status: 503 }));
    expect((await call("cron-secret", "POST")).status).toBe(500);
    expect(upserts).toEqual([]);
    vi.restoreAllMocks();
  });

  it("answers both verbs with the counts when the fetch works", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(sample), { status: 200 }));
    const res = await call("cron-secret");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ fetched: 5, written: 5 });
    expect(enforceRateLimit).toHaveBeenCalledWith("cron:food-recalls", 12, 3600);
    vi.restoreAllMocks();
  });
});

describe("refreshFoodRecalls", () => {
  it("writes nothing when a later page fails, even after a good first page", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(page(Array.from({ length: 1000 }, (_, i) => record(i))))
      .mockResolvedValueOnce(new Response("nope", { status: 500 }));
    await expect(refreshFoodRecalls(admin as never, { now: NOW, fetchImpl })).rejects.toThrow(/HTTP 500/);
    expect(upserts).toEqual([]);
  });
  it("writes nothing for an answer without a results list", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: "BAD" } }), { status: 200 }));
    await expect(refreshFoodRecalls(admin as never, { now: NOW, fetchImpl })).rejects.toThrow(/results/);
    expect(upserts).toEqual([]);
  });
  it("writes nothing when the stored dates cannot be read", async () => {
    readError = { code: "42P01" };
    const fetchImpl = vi.fn();
    await expect(refreshFoodRecalls(admin as never, { now: NOW, fetchImpl })).rejects.toThrow(/could not be read/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("treats openFDA's 404 for no match as nothing new", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("{}", { status: 404 }));
    expect(await refreshFoodRecalls(admin as never, { now: NOW, fetchImpl })).toMatchObject({ fetched: 0, written: 0 });
    expect(upserts).toEqual([]);
  });
  it("starts 365 days back on a first run and 60 days before the newest report after that", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => { urls.push(url); return page([]); });
    await refreshFoodRecalls(admin as never, { now: NOW, fetchImpl: fetchImpl as never });
    newest = "2026-09-20";
    await refreshFoodRecalls(admin as never, { now: NOW, fetchImpl: fetchImpl as never });
    expect(urls[0]).toContain("search=report_date:[20251010+TO+20261010]");
    expect(urls[1]).toContain("search=report_date:[20260722+TO+20261010]");
    expect(urls[0]).toContain("sort=report_date:asc");
  });
  it("stops at the record cap, oldest first, and writes what it read", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      const skip = Number(new URL(url).searchParams.get("skip"));
      return page(Array.from({ length: 1000 }, (_, i) => record(skip + i)));
    });
    const result = await refreshFoodRecalls(admin as never, { now: NOW, fetchImpl: fetchImpl as never });
    expect(fetchImpl).toHaveBeenCalledTimes(MAX_RECORDS / 1000);
    expect(result).toMatchObject({ fetched: MAX_RECORDS, written: MAX_RECORDS });
    expect(upserts.flat()).toHaveLength(MAX_RECORDS);
  });
  it("stores the fixture's reports, replacing a re-read one, with no code for a joined run", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(page([...sample.results, sample.results[0]]));
    const result = await refreshFoodRecalls(admin as never, { now: NOW, fetchImpl });
    expect(result).toMatchObject({ fetched: 6, written: 5 });
    const rows = Object.fromEntries((upserts.flat() as { recall_number: string; gtin14: string[] }[])
      .map((row) => [row.recall_number, row.gtin14]));
    expect(rows["F-0001-2026"]).toEqual(["00012345678905"]);
    expect(rows["F-0002-2026"]).toEqual(["00036000291452"]);
    expect(rows["F-0003-2026"]).toEqual([]);
    expect(rows["F-0004-2026"]).toEqual([]);
    expect(rows["F-0005-2026"]).toEqual(["00694161259119"]);
  });
  it("throws when a write fails", async () => {
    writeError = { code: "42501" };
    const fetchImpl = vi.fn().mockResolvedValue(page([record(1)]));
    await expect(refreshFoodRecalls(admin as never, { now: NOW, fetchImpl })).rejects.toThrow(/written/);
  });
});

describe("row building", () => {
  it("skips a report with no recall number and reads no impossible date", () => {
    expect(toRow({ product_description: "x" }, "t")).toBeNull();
    expect(toRow(null, "t")).toBeNull();
    expect(reportDate("20261301")).toBeNull();
    expect(reportDate("20260230")).toBeNull();
    expect(reportDate("20261007")).toBe("2026-10-07");
    expect(toRow({ recall_number: "A-1", report_date: "garbage" }, "t")?.report_date).toBeNull();
  });
  it("windowStart falls back to 365 days for an unreadable newest date", () => {
    expect(windowStart("nope", NOW).toISOString().slice(0, 10)).toBe("2025-10-10");
  });
});
