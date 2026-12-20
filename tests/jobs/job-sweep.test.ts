import { describe, expect, it, vi } from "vitest";
import { keysetRows, runWithinBudget, type BudgetedRun, type RunOutcome } from "@/lib/server/job-sweep";
import { accountIds, accountZones } from "@/lib/server/jobs";
import { listOf } from "@/lib/server/job-cursor";
import { assertLocalApp, assertLocalStack, parseSignupArgs, signupPlan } from "@/scripts/load/signup-load";
import { injectedOutcome, parseSoakArgs, soakPlan } from "@/scripts/load/job-sweep-soak";
import { ids, listing } from "./_helpers";
const collect = async <T>(rows: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = []; for await (const row of rows) out.push(row); return out;
};
const budget = (keys: string[], opts: Partial<BudgetedRun<string>> & Pick<BudgetedRun<string>, "work">) =>
  runWithinBudget({ items: keysetRows(listing(keys).page, (k) => k), keyOf: (k) => k, concurrency: 3, deadline: Infinity, ...opts });
function settingsAdmin(rows: { user_id: string; time_zone?: string | null }[]) {
  const pages: (string | null)[] = [];
  const from = (table: string) => {
    expect(table).toBe("user_settings"); let after: string | null = null;
    const c = { select: () => c, not: () => c, order: () => c, gt: (_k: string, v: string) => { after = v; return c; },
      range: async (start: number, end: number) => {
        pages.push(after);
        const sorted = [...rows].sort((a, b) => (a.user_id < b.user_id ? -1 : 1)).filter((r) => after === null || r.user_id > after);
        return { data: sorted.slice(start, end + 1), error: null };
      } };
    return c;
  };
  return { admin: { from } as never, pages };
}
describe("keysetRows and account listers", () => {
  it("pages past 1,000 rows, resumes, rejects errors and broken keys, and lists accounts", async () => {
    const keys = ids(2_500), { page, calls } = listing(keys), small = ids(1_200);
    expect([await collect(keysetRows(page, (k) => k)), calls]).toEqual([keys, [null, keys[999], keys[1_999]]]);
    expect(await collect(keysetRows(listing(small).page, (k) => k, small[1_099]))).toEqual(small.slice(1_100));
    let n = 0;
    const failing = async (a: string | null) => n++ === 0
      ? { data: ids(1_000).filter((k) => a === null || k > a), error: null } : { data: null, error: { message: "boom" } };
    await expect(collect(keysetRows(failing, (k) => k))).rejects.toThrow("boom");
    await expect(collect(keysetRows(async () => ({ data: ids(1_000), error: null }), (k) => k))).rejects.toThrow(/ignores its key/);
    const owners = ids(2_345), { admin, pages } = settingsAdmin(owners.map((user_id) => ({ user_id })));
    expect([await collect(accountIds(admin)), pages]).toEqual([owners, [null, owners[999], owners[1_999]]]);
    vi.stubEnv("HEALTH_TZ", "");
    const z = settingsAdmin([{ user_id: "b", time_zone: "Asia/Tokyo" }, { user_id: "a", time_zone: null }]);
    expect(await collect(accountZones(z.admin))).toEqual([{ userId: "a", timeZone: "UTC" }, { userId: "b", timeZone: "Asia/Tokyo" }]);
    vi.unstubAllEnvs();
  });
});
describe("runWithinBudget", () => {
  it("bounds concurrency, isolates failures, respects deadlines, retries, hard stop, and late pages", async () => {
    let inFlight = 0, peak = 0; const done: string[] = [];
    const bounded = await budget(ids(40), { concurrency: 5, work: async (id) => {
      peak = Math.max(peak, ++inFlight); await new Promise((r) => setTimeout(r, Number(id.slice(2)) % 3));
      inFlight -= 1; done.push(id);
    } });
    expect([peak, done.sort()]).toEqual([5, ids(40)]);
    expect(bounded).toMatchObject({ started: 40, failed: 0, complete: true, cursor: ids(40)[39] });
    const reported: string[] = [], ok: string[] = [];
    const isolated = await budget(ids(10), {
      work: async (id) => { if (id === "u-00003" || id === "u-00007") throw new Error(`bad ${id}`); ok.push(id); },
      onError: (id, e) => { reported.push(`${id}:${(e as Error).message}`); } });
    expect(ok.sort()).toEqual(ids(10).filter((id) => id !== "u-00003" && id !== "u-00007"));
    expect(reported.sort()).toEqual(["u-00003:bad u-00003", "u-00007:bad u-00007"]);
    expect(isolated).toMatchObject({ started: 10, failed: 2, complete: true, retry: ["u-00003", "u-00007"] });
    let clock = 0; const prefix: string[] = [];
    const dl = await budget(ids(100), { concurrency: 4, deadline: 50, now: () => clock,
      work: async (id) => { clock += 5; await Promise.resolve(); prefix.push(id); } });
    expect([dl.complete, prefix.sort(), dl.cursor]).toEqual([false, ids(100).slice(0, dl.started), ids(100)[dl.started - 1]]);
    expect(dl.started).toBeGreaterThan(0); expect(dl.started).toBeLessThan(100);
    expect(await budget(ids(6), { work: async (id) => (id === "u-00001" || id === "u-00004" ? "retry" : "ok") }))
      .toMatchObject({ complete: true, failed: 0, retry: ["u-00001", "u-00004"] });
    const t0 = Date.now();
    const hard = await budget(ids(3), { deadline: t0 + 20, hardStop: t0 + 60,
      work: async (id) => { if (id === "u-00001") await new Promise(() => undefined); } });
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(hard).toMatchObject({ started: 3, complete: true, retry: ["u-00001"] });
    clock = 0; const keys = ids(1_500);
    const latePage = async (after: string | null, size: number) => {
      if (after !== null) clock = 1_000;
      return { data: keys.filter((k) => after === null || k > after).slice(0, size), error: null };
    };
    expect(await runWithinBudget({ items: keysetRows(latePage, (k) => k), keyOf: (k) => k,
      concurrency: 4, deadline: 500, now: () => clock, work: async () => undefined }))
      .toMatchObject({ started: 1_000, complete: false, cursor: keys[999] });
  });
});
describe("soak shape and local-only scripts (W049)", () => {
  it("drains 5,000 accounts with exact resume and injected retries", async () => {
    const keys = ids(5_000), { page } = listing(keys), attempts = new Map<string, number>();
    let clock = 0, after: string | null = null, queued: string[] = [], listingRuns = 0, retryRuns = 0;
    const work = async (id: string) => {
      clock += 1; const attempt = (attempts.get(id) ?? 0) + 1; attempts.set(id, attempt);
      const outcome = injectedOutcome(id, attempt, 0.05);
      if (outcome === "throw") throw new Error("injected");
      return outcome;
    };
    for (;;) {
      listingRuns += 1;
      const out: RunOutcome = await runWithinBudget({ items: keysetRows(page, (k) => k, after), keyOf: (k) => k,
        concurrency: 6, deadline: clock + 700, now: () => clock, work });
      expect(out.listError).toBeUndefined();
      expect(out.cursor).toBe(keys[(after === null ? 0 : keys.indexOf(after) + 1) + out.started - 1]);
      queued = [...new Set([...queued, ...out.retry])]; after = out.cursor ?? after;
      if (out.complete) break;
      expect(listingRuns).toBeLessThan(50);
    }
    expect(listingRuns).toBeGreaterThan(5);
    expect([...attempts.keys()].sort()).toEqual(keys);
    const firstFailures = keys.filter((k) => injectedOutcome(k, 1, 0.05) !== "ok");
    expect(queued).toEqual(firstFailures); expect(firstFailures.length).toBeGreaterThan(150);
    while (queued.length > 0) {
      retryRuns += 1;
      const out = await runWithinBudget({ items: listOf(queued), keyOf: (k) => k, concurrency: 6, deadline: Infinity, work });
      expect(out.complete).toBe(true); queued = out.retry; expect(retryRuns).toBeLessThan(5);
    }
    expect([Math.max(...[...attempts.values()].map((n) => n - 1)), retryRuns]).toEqual([2, 2]);
  });
  it("restricts load/soak scripts to the isolated test stack, dry-runs safely, and allowlists routes", () => {
    expect([assertLocalStack("http://127.0.0.1:56321").port, assertLocalStack("http://localhost:56321/").port])
      .toEqual(["56321", "56321"]);
    for (const url of ["https://abcdefgh.supabase.co", "http://127.0.0.1:54321", "http://127.0.0.1:55321",
      "https://127.0.0.1:56321", "http://10.0.0.5:56321", "http://127.0.0.1", "not a url"]) {
      expect(() => assertLocalStack(url), url).toThrow(/refusing/);
    }
    expect(() => assertLocalStack(undefined)).toThrow(/SUPABASE_TEST_URL/);
    expect(() => assertLocalApp("https://meal-companion.vercel.app")).toThrow(/refusing/);
    expect(assertLocalApp("http://localhost:3523").port).toBe("3523");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network"));
    const env = { SUPABASE_TEST_URL: "http://127.0.0.1:56321" };
    expect(signupPlan(parseSignupArgs(["--n", "200", "--app", "http://localhost:3523"]), env))
      .toContain("then GET http://localhost:3523/api/foods/world per account");
    expect(soakPlan(parseSoakArgs(["--budget-ms", "20000"]), env)[1]).toMatch(/seed 1000 accounts/);
    expect(() => soakPlan(parseSoakArgs([]), { SUPABASE_TEST_URL: "https://x.supabase.co" })).toThrow(/refusing/);
    expect(fetchSpy).not.toHaveBeenCalled(); fetchSpy.mockRestore();
    expect(parseSoakArgs(["--routes", "estimate,weekly-proposal"]).routes).toEqual(["estimate", "weekly-proposal"]);
    expect(() => parseSoakArgs(["--routes", "facet-warm"])).toThrow(/not one of/);
    expect(() => parseSignupArgs(["--n", "0"])).toThrow(/whole number/);
  });
});
