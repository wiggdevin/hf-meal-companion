import "./local-only";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, cronEnv, cronReq, runSql } from "./_admin-canary-helpers";
import { assertLocalTargets } from "./target-guard";
const { GET, POST } = await import("@/app/api/cron/food-recalls/route");
const SECRET = `tenancy-${crypto.randomUUID()}`;
const fixture = JSON.parse(readFileSync("tests/fixtures/recalls/synthetic-sample.json", "utf8"));
const NUMBERS = (fixture.results as { recall_number: string }[]).map((r) => `'${r.recall_number}'`).join(",");
const clear = () => runSql(`delete from public.food_recalls where recall_number in (${NUMBERS})`);
const count = () => runSql(`select count(*) from public.food_recalls where recall_number in (${NUMBERS})`);
describe.skipIf(!HAS_BRANCH || !HAS_DB)("food recalls job (canary)", () => {
  beforeAll(() => { assertLocalTargets(); clear(); }); cronEnv(SECRET);
  beforeEach(() => {
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      return url.startsWith("https://api.fda.gov/") ? new Response(JSON.stringify(fixture), { status: 200 }) : real(input, init);
    }));
  });
  afterAll(() => { vi.unstubAllGlobals(); clear(); });
  it("refuses a caller without the cron secret and writes nothing", async () => {
    expect((await GET(cronReq("/api/cron/food-recalls"))).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled(); expect(count()).toBe("0");
  });
  it("stores the fixture's reports with their readable codes, and a re-read changes no row count", async () => {
    const call = () => POST(cronReq("/api/cron/food-recalls", SECRET));
    expect([(await call()).status, (await call()).status]).toEqual([200, 200]);
    expect(count()).toBe(String(fixture.results.length));
    expect(runSql("select cardinality(gtin14) from public.food_recalls where recall_number = 'F-0004-2026'")).toBe("0");
  });
});
