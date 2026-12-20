import { afterEach, describe, expect, it, vi } from "vitest";
import { keysetRows, runWithinBudget } from "@/lib/server/job-sweep";
import { MAX_RETRY_KEYS, savePass, sweep, type SweepOptions } from "@/lib/server/job-cursor";
import { claimLock, releaseLock } from "@/lib/server/jobs";
import { jobRunsTable, passStore } from "../helpers/job-doubles";
import { asyncGen } from "../server/_helpers";
import { ids, listing } from "./_helpers";
const quiet = (m: "warn" | "error" = "warn") => vi.spyOn(console, m).mockImplementation(() => undefined);
const adminOf = (s: ReturnType<typeof passStore>) => ({
  rpc: async (n: string, p: never) => { expect(n).toBe("claim_job_cursor"); return s.claim(p); },
  from: (t: string) => { expect(t).toBe("job_cursors"); return s.table(); },
}) as never;
const runSweep = (admin: never, opts: Partial<SweepOptions<string>> & Pick<SweepOptions<string>, "work">) =>
  sweep(admin, { job: "j", period: "p", byKeys: asyncGen, list: () => asyncGen([]), keyOf: (k) => k,
    concurrency: 2, deadline: Infinity, ...opts });
const runIn = (s: ReturnType<typeof passStore>, opts: Partial<SweepOptions<string>> & Pick<SweepOptions<string>, "work">) =>
  runSweep(adminOf(s), opts);
afterEach(() => vi.restoreAllMocks());
describe("sweep: one pass across budgeted runs", () => {
  it("resumes at budget stop until done and retries only failed or held accounts", async () => {
    quiet();
    const owners = ids(2_600), store = passStore(), { page, calls } = listing(owners), done: string[] = [];
    let clock = 0;
    const run = () => runIn(store, { job: "estimate", period: "2026-10-06", concurrency: 8, deadline: clock + 1_000,
      now: () => clock, list: (a) => keysetRows(page, (k) => k, a),
      work: async (id) => { clock += 1; await Promise.resolve(); done.push(id); } });
    const first = await run(); expect([first.complete, first.passDone]).toEqual([false, false]);
    calls.length = 0; let last = await run(); expect(calls[0]).toBe(first.cursor);
    while (!last.passDone) last = await run();
    expect([done.length, [...done].sort(), store.rows.get("estimate|2026-10-06")?.done]).toEqual([owners.length, owners, true]);
    expect(await run()).toMatchObject({ alreadyDone: true, started: 0 });
    const s2 = passStore(), failing = new Set(["u-00002", "u-00005"]), tries: string[] = [];
    const run2 = (keys: string[]) => runIn(s2, { job: "facet-warm", period: "d", concurrency: 3, onError: () => undefined,
      list: (a) => keysetRows(listing(keys).page, (k) => k, a), work: async (id) => {
        tries.push(id); if (id === "u-00005" && failing.has(id)) throw new Error("model 503");
        return failing.has(id) ? "retry" : "ok";
      } });
    expect(await run2(ids(8))).toMatchObject({ complete: true, passDone: false, retry: ["u-00002", "u-00005"] });
    expect(s2.rows.get("facet-warm|d")).toMatchObject({ listed: true, done: false, retry_keys: ["u-00002", "u-00005"] });
    tries.length = 0; failing.delete("u-00002");
    expect([(await run2(ids(8))).passDone, tries, s2.rows.get("facet-warm|d")?.retry_keys])
      .toEqual([false, ["u-00002", "u-00005"], ["u-00005"]]);
    tries.length = 0; failing.delete("u-00005");
    expect([(await run2([])).passDone, tries]).toEqual([true, ["u-00005"]]);
    expect(s2.rows.get("facet-warm|d")).toMatchObject({ done: true, retry_keys: [] });
    expect(await runIn(passStore(), { list: () => asyncGen(["a", "b"]),
      work: async (id) => (id === "b" ? "retry" : "skip") })).toMatchObject({ passDone: false, retry: ["b"] });
  });
  it("enforces lease exclusivity, prevents stale overwrite, and pins pass start instant", async () => {
    quiet(); const store = passStore(); let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; }), opts = { concurrency: 1, list: () => asyncGen(["a"]) };
    const first = runIn(store, { ...opts, work: async () => { await gate; } });
    await new Promise((r) => setTimeout(r, 5));
    expect(await runIn(store, { ...opts, work: async () => undefined })).toMatchObject({ busy: true, started: 0 });
    release(); expect(await first).toMatchObject({ passDone: true });
    const error = quiet("error"); let clock = 0; const s2 = passStore(() => clock);
    s2.claim({ p_job: "j", p_period: "p", p_owner: "old", p_lease_seconds: 1, p_restart: false }); clock = 5_000;
    s2.claim({ p_job: "j", p_period: "p", p_owner: "new", p_lease_seconds: 360, p_restart: false });
    await savePass(adminOf(s2), "j", "p", "new", { after: null, listed: true, retry: [], relist: false, done: true });
    await savePass(adminOf(s2), "j", "p", "old", { after: "x", listed: false, retry: [], relist: false, done: false });
    expect(s2.rows.get("j|p")).toMatchObject({ done: true, listed: true, after_key: null });
    expect(error).toHaveBeenCalledWith(expect.stringContaining("lease lost"), expect.anything());
    clock = Date.parse("2026-10-12T01:00:00Z"); const s3 = passStore(() => clock), seen: string[] = [];
    const run3 = (restart = false) => runIn(s3, { job: "weekly-proposal", period: "2026-10-12", restart, concurrency: 1,
      list: () => asyncGen(["a"]), work: async (_id, p) => { seen.push(p.passStartedAt.toISOString()); return "retry"; } });
    await run3(); clock = Date.parse("2026-10-12T02:00:00Z"); await run3();
    expect(seen).toEqual(["2026-10-12T01:00:00.000Z", "2026-10-12T01:00:00.000Z"]);
    await run3(true); expect(seen[2]).toBe("2026-10-12T02:00:00.000Z");
  });
  it("handles claim failure, failed page resume, retry overflow, and stalled listing", async () => {
    const error = quiet("error"); quiet(); const walked: string[] = [];
    const broken = { rpc: async () => ({ data: null, error: { message: "no such function" } }),
      from: () => { throw new Error("must not save without a lease"); } } as never;
    const walkedOut = await runSweep(broken, { list: () => asyncGen(["a", "b", "c"]), work: async (id) => { walked.push(id); } });
    expect([walkedOut.passDone, walked, error.mock.calls.length > 0]).toEqual([true, ["a", "b", "c"], true]);
    const owners = ids(1_500), store = passStore(), done: string[] = []; let failOnce = true;
    const page = async (after: string | null, size: number) => after !== null && failOnce
      ? (failOnce = false, { data: null, error: { message: "page 2 timed out" } })
      : { data: owners.filter((k) => after === null || k > after).slice(0, size), error: null };
    const run = () => runIn(store, { period: "d", concurrency: 5, list: (a) => keysetRows(page, (k) => k, a),
      work: async (id) => { done.push(id); } });
    await expect(run()).rejects.toThrow("page 2 timed out");
    expect(store.rows.get("j|d")).toMatchObject({ after_key: owners[999], done: false });
    await run(); expect([done.sort(), store.rows.get("j|d")?.done]).toEqual([owners, true]);
    const many = ids(MAX_RETRY_KEYS + 500), s2 = passStore(), tries = new Map<string, number>(); let failing = true;
    const run2 = () => runIn(s2, { concurrency: 16, list: (a) => keysetRows(listing(many).page, (k) => k, a),
      work: async (id) => { tries.set(id, (tries.get(id) ?? 0) + 1); return failing ? "retry" : "ok"; } });
    expect((await run2()).passDone).toBe(false);
    expect(s2.rows.get("j|p")).toMatchObject({ after_key: null, listed: false, relist: false });
    expect(s2.rows.get("j|p")!.retry_keys.length).toBe(0);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("overflow"), expect.anything());
    failing = false; expect([(await run2()).passDone, tries.get(many[0]), tries.get(many.at(-1)!)]).toEqual([true, 2, 2]);
    const t0 = Date.now();
    async function* stalls(): AsyncGenerator<string> { yield "a"; await new Promise(() => undefined); }
    const out = await runWithinBudget({ items: stalls(), keyOf: (k) => k, concurrency: 2,
      deadline: t0 + 10_000, hardStop: t0 + 50, work: async () => undefined });
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(out).toMatchObject({ started: 1, cursor: "a", complete: false, stalled: true });
  });
});
describe("claimLock and releaseLock", () => {
  it("handles lock states, reclaim flags, release retries, and error-to-ok cycle", async () => {
    const admin = (t: ReturnType<typeof jobRunsTable>) => ({ from: t.from }) as never;
    const old = new Date(Date.now() - 60 * 60_000).toISOString();
    const t = jobRunsTable([
      { job: "j", user_id: "done", run_key: "k", status: "ok" }, { job: "j", user_id: "live", run_key: "k", status: "running" },
      { job: "j", user_id: "err", run_key: "k", status: "error" }, { job: "j", user_id: "err2", run_key: "k", status: "error" },
      { job: "j", user_id: "killed", run_key: "k", status: "running", started_at: old },
      { job: "j", user_id: "u", run_key: "w", status: "running", started_at: old },
      { job: "j", user_id: "v", run_key: "w", status: "running" },
    ]);
    for (const [u, k, opts, want] of [
      ["free", "k", undefined, "taken"], ["done", "k", undefined, "done"], ["live", "k", undefined, "busy"],
      ["err", "k", undefined, "taken"], ["err2", "k", { reclaimErrors: false }, "failed"],
      ["killed", "k", { reclaimErrors: false }, "taken"], ["u", "w", { reclaimErrors: false, reclaimStale: false }, "failed"],
      ["v", "w", { reclaimErrors: false, reclaimStale: false }, "busy"],
    ] as const) expect(await claimLock(admin(t), "j", u, k, opts)).toBe(want);
    expect(t.rows.find((r) => r.user_id === "u")?.status).toBe("running");
    const error = quiet("error"); let calls = 0;
    const flaky = (n: number) => ({ from: () => {
      const c: Record<string, unknown> = { update: () => c, eq: () => c,
        then: (r: (v: unknown) => unknown) => Promise.resolve(calls++ < n ? { error: { message: "timeout" } } : { error: null }).then(r) };
      return c;
    } }) as never;
    await expect(releaseLock(flaky(1), "j", "u", "k", "error")).resolves.toBeUndefined(); calls = 0;
    await expect(releaseLock(flaky(2), "j", "u", "k", "error")).rejects.toThrow(/could not record/);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("RELEASE FAILED"), expect.anything());
    const fresh = jobRunsTable();
    expect(await claimLock(admin(fresh), "oura-pull", "u", "d")).toBe("taken");
    await releaseLock(admin(fresh), "oura-pull", "u", "d", "error", { message: "500" });
    expect(await claimLock(admin(fresh), "oura-pull", "u", "d")).toBe("taken");
    await releaseLock(admin(fresh), "oura-pull", "u", "d", "ok");
    expect(await claimLock(admin(fresh), "oura-pull", "u", "d")).toBe("done");
  });
});
