import { afterEach, describe, expect, it, vi } from "vitest";
import { DEADLINES, DeadlineExceeded, fetchWithDeadline, isDeadline, pendingDeadlines, withinBudget } from "@/lib/fetch-with-deadline";
import { asFetch, failFetch, firstCall, hangFetch, jsonRes, tick } from "@/tests/helpers/coloc-client-harness";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const ok = () => asFetch(async () => new Response("ok", { status: 200 }));
const stallRes = (start: (c: ReadableStreamDefaultController<Uint8Array>) => void = () => {}) =>
  new Response(new ReadableStream({ start }), { status: 200, headers: { "content-type": "application/json" } });
const catchErr = (p: Promise<unknown>) => p.catch((e: unknown) => e);
const fwd = (b: keyof typeof DEADLINES, f: typeof fetch, init: RequestInit = {}, url = `/api/${b}`) =>
  fetchWithDeadline(b, url, init, { fetchImpl: f });
const noUnhandled = async (run: () => Promise<void>) => {
  const seen: unknown[] = [];
  const on = (r: unknown) => seen.push(r);
  process.on("unhandledRejection", on);
  try {
    vi.useFakeTimers();
    await run();
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 10));
    expect(seen).toEqual([]);
  } finally { process.off("unhandledRejection", on); }
};

describe("fetchWithDeadline", () => {
  it.each([["DEADLINES table matches spec §2", () => expect(DEADLINES).toEqual({
      sign: 5_000, upload: 20_000, propose: 25_000, barcode: 8_000, commit: 10_000, coach: 40_000,
      search: 6_000, prefs: 6_000, timings: 10_000, transcribe: 8_000, undo: 10_000, ideas: 9_000,
      signIn: 10_000, accountDelete: 65_000, nudge: 4_000, places: 12_000, rank: 5_000, publish: 60_000, foods: 15_000,
    })],
    ["passes a fast answer straight through", async () => {
      const f = ok();
      expect([(await fwd("barcode", f, { method: "POST" }, "/api/foods/barcode")).status, firstCall(f)])
        .toEqual([200, ["/api/foods/barcode", { method: "POST", signal: expect.any(AbortSignal) }]]);
    }],
    ["leaves no deadline behind when calls answer", async () => {
      const f = ok();
      for (let i = 0; i < 3; i += 1) await fwd("commit", f, { method: "POST" });
      await Promise.resolve();
      expect(pendingDeadlines()).toBe(0);
    }],
    ["hands back the real Response with working own getters", async () => {
      const ans = jsonRes({ hits: [1, 2] }, 201, { "x-test": "yes" });
      const res = await fwd("search", asFetch(async () => ans));
      expect([res === ans, res.ok, res.status, res.headers.get("x-test"), await res.json()])
        .toEqual([true, true, 201, "yes", { hits: [1, 2] }]);
    }],
    ["clears its timer on a fast answer", async () => {
      vi.useFakeTimers();
      await fwd("commit", ok());
      expect(vi.getTimerCount()).toBe(0);
    }],
    ["keeps a caller's own abort as an AbortError", async () => {
      const ac = new AbortController();
      const caught = catchErr(fwd("search", hangFetch(), { signal: ac.signal }));
      ac.abort();
      const err = await caught;
      expect([isDeadline(err), (err as DOMException).name]).toEqual([false, "AbortError"]);
    }],
    ["refuses an already-aborted signal without calling fetch", async () => {
      const [ac, f] = [new AbortController(), asFetch(() => undefined)];
      ac.abort();
      await expect(fwd("search", f, { signal: ac.signal })).rejects.toMatchObject({ name: "AbortError" });
      expect(f).not.toHaveBeenCalled();
    }],
    ["unlinks the caller's signal without AbortSignal.any", async () => {
      const any = (AbortSignal as { any?: unknown }).any;
      try {
        (AbortSignal as { any?: unknown }).any = undefined;
        const ac = new AbortController();
        const removed = vi.spyOn(ac.signal, "removeEventListener");
        await fwd("search", ok(), { signal: ac.signal });
        expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));
      } finally { (AbortSignal as { any?: unknown }).any = any; }
    }],
    ["never hands a keepalive request a signal", async () => {
      const f = asFetch(async () => new Response(null, { status: 204 }));
      await fwd("timings", f, { method: "POST", keepalive: true });
      expect([firstCall(f)[1]?.keepalive, firstCall(f)[1]?.signal ?? null]).toEqual([true, null]);
    }],
    ["aborts the request it gave up on", async () => {
      vi.useFakeTimers();
      let aborted = false;
      const f = asFetch((_i: unknown, init?: RequestInit) =>
        new Promise<Response>(() => { init?.signal?.addEventListener("abort", () => { aborted = true; }); }));
      const caught = catchErr(fwd("sign", f));
      await tick(DEADLINES.sign);
      await caught;
      expect(aborted).toBe(true);
    }],
    ["warns when abandoned work answers late", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.useFakeTimers();
      let answer!: (value: string) => void;
      const res = withinBudget(new Promise<string>((r) => { answer = r; }), "commit", "gave up");
      await tick(DEADLINES.commit + 1);
      expect(await res).toBe("gave up");
      answer("the answer, too late");
      await Promise.resolve();
      await Promise.resolve();
      expect(warn).toHaveBeenCalled();
    }],
    ["lets a real transport failure through untouched", () => expect(fwd("coach", failFetch())).rejects.toBeInstanceOf(TypeError)],
  ])("%s", (_l, run) => run());
  it.each([["exact budget", "barcode" as const, hangFetch(), {}, true],
    ["server ignores abort", "search" as const, hangFetch(false), {}, false],
    ["keepalive request", "timings" as const, hangFetch(false), { keepalive: true }, false],
  ])("throws DeadlineExceeded on %s", async (_l, budget, f, init, exact) => {
    vi.useFakeTimers();
    const caught = catchErr(fwd(budget, f, init));
    if (exact) await tick(DEADLINES[budget] - 1);
    await tick(exact ? 1 : DEADLINES[budget]);
    const err = await caught;
    expect([err instanceof DeadlineExceeded, isDeadline(err), err])
      .toEqual([true, true, expect.objectContaining({ budget, ms: DEADLINES[budget] })]);
  });
  it.each([["bounds the body, not only headers", 0, DEADLINES.commit + 1_000, true],
    ["gives body only remaining budget", DEADLINES.commit - 1_000, 1_001, false],
  ])("%s", async (_l, preDelay, readDelay, checkStatus) => {
    vi.useFakeTimers();
    const res = await fwd("commit", asFetch(async () => stallRes()));
    expect(checkStatus ? res.status : vi.getTimerCount()).toBe(checkStatus ? 200 : 0);
    if (preDelay) await tick(preDelay);
    const caught = catchErr(res.json());
    await tick(readDelay);
    expect(await caught).toBeInstanceOf(DeadlineExceeded);
  });
  it.each([["fetch race loser", async () => {
      for (const init of [{ keepalive: true }, {}]) {
        const f = asFetch(() => new Promise<Response>((_r, rej) =>
          setTimeout(() => rej(new TypeError("Failed to fetch")), DEADLINES.timings + 500)));
        const caught = catchErr(fwd("timings", f, init));
        await tick(DEADLINES.timings);
        expect(isDeadline(await caught)).toBe(true);
        await tick(600);
      }
    }],
    ["body read race loser", async () => {
      const f = asFetch(async () => stallRes((c: ReadableStreamDefaultController) =>
        setTimeout(() => c.error(new Error("too late")), DEADLINES.commit + 500)));
      const caught = catchErr((await fwd("commit", f)).json());
      await tick(DEADLINES.commit + 1);
      expect(await caught).toBeInstanceOf(DeadlineExceeded);
      await tick(1_000);
    }],
  ])("leaves no unhandled rejection for %s", (_l, run) => noUnhandled(run));
});
