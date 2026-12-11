/**
 * Spec 3.5 canary for `/api/cron/food-recalls` (Phase 20 2a, S9), a service-role entry point. The
 * job writes the shared `food_recalls` table and names no account, so the canary is the cron gate
 * itself: a caller without the secret writes nothing, and the real admin client writes only
 * `food_recalls` rows. openFDA is never called: `fetch` answers the FDA URL from a stored fixture
 * and passes every other request (the Supabase client's) to the real `fetch`.
 */
// Refuses any non-local database before anything else runs (review r8).
import "./local-only";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, runSql } from "../helpers/supabase";
import { assertLocalTargets } from "./target-guard";

const { GET, POST } = await import("@/app/api/cron/food-recalls/route");
const { resetRateLimits } = await import("@/lib/server/ratelimit");

const SECRET = `tenancy-${crypto.randomUUID()}`;
const fixture = JSON.parse(readFileSync("tests/fixtures/recalls/synthetic-sample.json", "utf8"));
const NUMBERS = (fixture.results as { recall_number: string }[]).map((r) => `'${r.recall_number}'`).join(",");

describe.skipIf(!HAS_BRANCH || !HAS_DB)("food recalls job (canary)", () => {
  const clear = () => runSql(`delete from public.food_recalls where recall_number in (${NUMBERS})`);
  beforeAll(() => {
    assertLocalTargets();
    clear();
  });
  beforeEach(() => {
    resetRateLimits();
    vi.stubEnv("CRON_SECRET", SECRET);
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      return url.startsWith("https://api.fda.gov/") ? new Response(JSON.stringify(fixture), { status: 200 })
        : real(input, init);
    }));
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    clear();
  });

  it("refuses a caller without the cron secret and writes nothing", async () => {
    const res = await GET(new Request("https://app.test/api/cron/food-recalls"));
    expect(res.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(runSql(`select count(*) from public.food_recalls where recall_number in (${NUMBERS})`)).toBe("0");
  });

  it("stores the fixture's reports with their readable codes, and a re-read changes no row count", async () => {
    const call = () => POST(new Request("https://app.test/api/cron/food-recalls",
      { method: "POST", headers: { authorization: `Bearer ${SECRET}` } }));
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    expect(runSql(`select count(*) from public.food_recalls where recall_number in (${NUMBERS})`))
      .toBe(String(fixture.results.length));
    // The joined run ("UPC 036000291452 2701") is stored with no code, never a cut one.
    expect(runSql(`select cardinality(gtin14) from public.food_recalls where recall_number = 'F-0004-2026'`)).toBe("0");
  });
});
