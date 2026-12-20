import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allYes, catalogRow, EMPTY_CURSOR, makeFacetAdmin } from "./_helpers";

vi.mock("server-only", () => ({}));
const systemOneMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/typesafe", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/typesafe")>()),
  systemOne: (p: { state: unknown; questions: unknown; purpose: string }, o?: object) =>
    systemOneMock(p.state, p.questions, { ...o, purpose: p.purpose }) }));

const [{ ensureFacets }, { FACETS }, { parseArgs, requireAccountingUser, runWarmFacets }] = await Promise.all([
  import("@/lib/foods/facet-warm"), import("@/lib/foods/facets"), import("../../../scripts/warm-facets")]);
const runCli = (args: string[], page: (after: number, limit: number) => Promise<ReturnType<typeof catalogRow>[]>,
  warn?: (message: string) => void) => {
  const [db, persist, log] = [makeFacetAdmin(), vi.fn(), vi.fn()];
  return { db, persist, log, promise: runWarmFacets(parseArgs(args, {}), {
    admin: db.client, ensureFacets, loadCatalogPage: (_a, after, limit) => page(after, limit),
    loadCursor: () => ({ ...EMPTY_CURSOR }), persistCursor: persist, log, warn }) };
};
beforeEach(() => { vi.clearAllMocks(); systemOneMock.mockImplementation(async (_s, qs) => allYes(qs, 0.9)); });
describe("warm-facets CLI core", () => {
  it("plans --dry-run --limit 2 with no accounting id, no provider call, and no writes", async () => {
    const limits: number[] = [];
    const { db, log, promise } = runCli(["--dry-run", "--limit", "2"], async (after, limit) => {
      limits.push(limit);
      return after === 0 ? [catalogRow(1), catalogRow(2), catalogRow(3)].slice(0, limit) : [];
    });
    expect([limits, await promise, systemOneMock.mock.calls.length, db.upsert.mock.calls.length]).toEqual([
      [2], expect.objectContaining({ paused: false, batches: 1, totals: expect.objectContaining({ foods: 2, writes: 0 }) }), 0, 0]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("batch 1: 2 food(s)"));
    expect(log).toHaveBeenCalledWith("dry run: 0 writes; cursor unchanged");
  });
  it("advances past a normal plus oversized food, and pauses on provider failure", async () => {
    const warn = vi.fn();
    const ok = runCli(["--commit", "--user-id", "accounting-user", "--limit", "2"],
      async (after) => (after === 0 ? [catalogRow(1, "oversized ".repeat(20_000)), catalogRow(2)] : []), warn);
    expect([await ok.promise, systemOneMock.mock.calls.length, ok.persist.mock.calls.at(-1)?.[1]]).toEqual([
      expect.objectContaining({ paused: false, cursor: expect.objectContaining({ catalogAfter: 2 }),
        totals: expect.objectContaining({ judged: FACETS.length, unknown: FACETS.length }) }),
      1, expect.objectContaining({ catalogAfter: 2 })]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("catalog_revision:1: oversized"));
    systemOneMock.mockRejectedValue(new Error("provider failed"));
    const bad = runCli(["--commit", "--user-id", "accounting-user", "--limit", "1"], async () => [catalogRow(3)]);
    expect([await bad.promise, bad.persist.mock.calls.at(-1)?.[1]]).toEqual([
      expect.objectContaining({ paused: true, cursor: expect.objectContaining({ catalogAfter: 0 }),
        totals: expect.objectContaining({ judged: 0, unknown: FACETS.length }) }),
      expect.objectContaining({ catalogAfter: 0 })]);
  });
  it.each(["scripts/warm-facets.ts", "scripts/annotate-policy-categories.ts"])(
    "%s requires an accounting id only for commit mode", (script) => {
      expect(() => requireAccountingUser(parseArgs(["--commit"], {}))).toThrow("--commit requires --user-id");
      expect(() => requireAccountingUser(parseArgs(["--dry-run"], {}))).not.toThrow();
      const env = { ...process.env };
      delete env.FACET_WARM_USER_ID;
      delete env.SUPABASE_TEST_USER_ID;
      const child = spawnSync("pnpm", ["exec", "tsx", script, "--commit"], { cwd: process.cwd(), env, encoding: "utf8" });
      expect([child.status !== 0, child.stderr.includes("--commit requires"), child.stderr.includes("[typesafe]")])
        .toEqual([true, true, false]);
    });
});
