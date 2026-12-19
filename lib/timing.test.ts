import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { DEADLINES } from "@/lib/fetch-with-deadline";
import {
  beginRun, buffered, discardRun, flushTimings, FLUSH_DELAY_MS, mark, markMs, MAX_BATCH,
  MAX_BATCH_BYTES, measure, percentile, resetTimings, summarize, TIMING_PATHS, TIMING_STEPS,
  TIMINGS_URL, type TimingPath, type TimingRun, type TimingStep,
} from "@/lib/timing";
import { TEST_USER } from "@/tests/helpers/account";

const RUN = "9f1d2f7a-0c6e-4a1e-9d3b-1c2f5d8a7b10";
const LONG_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 "
  + "(KHTML, like Gecko) Version/18.2 Mobile";
type Fetch = typeof fetch;
const clock = (...vs: number[]) => vs.reduce((s, v) => s.mockReturnValueOnce(v), vi.spyOn(performance, "now"));
const mockFetch = (fn: (u: unknown, i?: RequestInit) => Promise<Response>) => vi.fn(fn) as unknown as Fetch;
const ok = (status = 204, body: BodyInit | null = null) => mockFetch(async () => new Response(body, { status }));
const fail = () => mockFetch(async () => { throw new TypeError("Failed to fetch"); });
const callsOf = (fn: Fetch) => (fn as unknown as ReturnType<typeof vi.fn>).mock.calls;
const rowsIn = (init?: RequestInit) => (JSON.parse(String(init?.body)) as { rows: unknown[] }).rows;
const bytes = (s: string) => new TextEncoder().encode(s).length;
const markAll = (items: [TimingPath, TimingStep, TimingRun?][]) => items.forEach(([p, s, r]) => mark(p, s, r));
const rec = (p: TimingPath, s: TimingStep, r = RUN) => (mark(p, s), measure(p, r));
const warnSpy = () => vi.spyOn(console, "warn").mockImplementation(() => {});
const fillWide = (n: number, opts?: { fetchImpl?: Fetch }) => {
  vi.spyOn(performance, "now").mockReturnValue(0);
  vi.stubGlobal("navigator", { userAgent: LONG_UA });
  for (let i = 0; i < n; i++) {
    mark("coach-action", "action-applied");
    measure("coach-action", RUN, undefined, opts);
  }
};
const bufNames = () => new Set(buffered().map((r) => r.run_id)).size;

beforeEach(() => (unbindAccount(), bindAccount(TEST_USER)));
afterEach(() => {
  resetTimings();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("vocabulary", () => {
  it.each([
    ["paths", TIMING_PATHS, ["barcode", "label", "photo", "voice", "text", "search-log", "meal-log",
      "coach-turn", "coach-action", "plan-chip:choose", "plan-chip:protein", "plan-chip:quick15",
      "plan-chip:light", "plan-chip:on_hand", "plan-chip:surprise"]],
    ["steps", TIMING_STEPS, ["decode", "lookup", "sign", "upload", "propose", "model", "ground",
      "confirm-shown", "commit", "card-visible", "dictation", "attach", "sent", "first-text",
      "reply-done", "action-applied", "action-failed", "action-undone", "server"]],
  ])("lists spec §1 %s", (_l, a, e) => expect(a).toEqual(e));
});

describe("mark, measure, concurrent runs, and discardRun", () => {
  it.each<[string, number[], () => void]>([
    ["ordered step rows", [0, 120, 400, 900], () => {
      markAll([["barcode", "decode"], ["barcode", "lookup"], ["barcode", "commit"]]);
      const r = measure("barcode", RUN);
      expect([r.map((x) => [x.step, x.ms]), r.every((x) => x.run_id === RUN && x.path === "barcode")])
        .toEqual([[["decode", 120], ["lookup", 280], ["commit", 500]], true]);
    }],
    ["stamps instant/device and buffers", [0, 50], () => {
      const [row] = rec("search-log", "commit");
      expect([Number.isNaN(Date.parse(row.at)), typeof row.device, buffered().length]).toEqual([false, "string", 1]);
    }],
    ["carries server model/ground ms", [0, 300], () => {
      mark("photo", "propose");
      expect(measure("photo", RUN, { model: 1800, ground: 240 }).map((r) => [r.step, r.ms]))
        .toEqual([["propose", 300], ["model", 1800], ["ground", 240]]);
    }],
    ["closes run on measure", [0, 10], () => expect([rec("text", "propose").length, measure("text", RUN)]).toEqual([1, []])],
    ["keeps two open paths apart", [0, 5, 20, 30, 40], () => {
      markAll([["barcode", "decode"], ["coach-turn", "sent"], ["barcode", "lookup"]]);
      expect([measure("coach-turn", RUN).map((r) => r.step), measure("barcode", RUN).map((r) => r.step)])
        .toEqual([["sent"], ["decode", "lookup"]]);
    }],
    ["re-times retried step", [0, 100, 250], () => {
      markAll([["voice", "upload"], ["voice", "upload"]]);
      const r = measure("voice", RUN);
      expect([r.length, r[0].ms]).toEqual([1, 150]);
    }],
    ["clamps backwards clock to 0", [500, 100], () => expect(rec("meal-log", "commit")[0].ms).toBe(0)],
    ["separates concurrent runs", [0, 10, 100, 140, 200, 260], () => {
      const [f, s] = [beginRun("barcode"), beginRun("barcode")];
      markAll([["barcode", "decode", f], ["barcode", "decode", s], ["barcode", "lookup", f], ["barcode", "lookup", s]]);
      const [a, b] = [measure("barcode", f), measure("barcode", s)];
      expect([a.map((r) => r.step), b.map((r) => r.step), a[0].run_id !== b[0].run_id, bufNames()])
        .toEqual([["decode", "lookup"], ["decode", "lookup"], true, 2]);
    }],
    ["keeps returned handle usable", [0, 50, 120], () => {
      const r = mark("barcode", "decode");
      mark("barcode", "lookup", r);
      expect(measure("barcode", r).map((x) => [x.step, x.ms])).toEqual([["decode", 50], ["lookup", 70]]);
    }],
    ["keeps bare mark/measure for one run", [0, 30, 90], () => {
      markAll([["search-log", "commit"], ["search-log", "card-visible"]]);
      const r = measure("search-log", RUN);
      expect([r.map((x) => x.step), r.every((x) => x.run_id === RUN)]).toEqual([["commit", "card-visible"], true]);
    }],
    ["files markMs against its run", [0, 10, 20, 30], () => {
      const [f, s] = [beginRun("photo"), beginRun("photo")];
      mark("photo", "propose", f);
      markMs("photo", "model", 1800, f);
      markMs("photo", "model", 90, s);
      expect([f, s].map((id) => measure("photo", id).find((r) => r.step === "model")?.ms)).toEqual([1800, 90]);
    }],
    ["discardRun clears path without buffering", [0, 10, 100, 140], () => {
      markAll([["photo", "sign"], ["photo", "upload"]]);
      discardRun("photo");
      expect([buffered().length, rec("photo", "sign").map((r) => r.step)]).toEqual([0, ["sign"]]);
    }],
    ["discardRun leaves another live run open", [0, 10, 20, 30, 40], () => {
      const [dead, live] = [beginRun("label"), beginRun("label")];
      markAll([["label", "upload", dead], ["label", "upload", live]]);
      discardRun("label", dead);
      expect(measure("label", live)).toHaveLength(1);
    }],
    ["discardRun no-ops when empty", [], () => {
      expect(() => discardRun("voice")).not.toThrow();
      expect(buffered()).toHaveLength(0);
    }],
  ])("%s", (_l, ticks, run) => {
    if (ticks.length) clock(...ticks);
    run();
  });
});

describe("batched poster, size limits, and flush chain", () => {
  it.each<[string, () => Promise<void> | void]>([
    ["posts buffered rows to /api/timings", async () => {
      clock(0, 40);
      rec("search-log", "commit");
      const fn = ok();
      await flushTimings({ fetchImpl: fn });
      expect([callsOf(fn)[0][0], buffered().length]).toEqual([TIMINGS_URL, 0]);
      expect(rowsIn(callsOf(fn)[0][1] as RequestInit)[0]).toMatchObject({ run_id: RUN, path: "search-log", step: "commit", ms: 40 });
    }],
    ["no-ops on empty buffer", async () => {
      const fn = vi.fn() as unknown as Fetch;
      await flushTimings({ fetchImpl: fn });
      expect(fn).not.toHaveBeenCalled();
    }],
    ["swallows failed post", async () => {
      clock(0, 40);
      rec("search-log", "commit");
      await expect(flushTimings({ fetchImpl: fail() })).resolves.toBeUndefined();
      expect(buffered()).toHaveLength(0);
    }],
    ["flushes on a timer after a run", async () => {
      vi.useFakeTimers();
      const fn = ok();
      clock(0, 40, 90);
      markAll([["search-log", "commit"], ["search-log", "card-visible"]]);
      measure("search-log", RUN, undefined, { fetchImpl: fn });
      expect(fn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(FLUSH_DELAY_MS);
      expect([callsOf(fn).length, rowsIn(callsOf(fn)[0][1] as RequestInit).length]).toEqual([1, 2]);
    }],
    ["posts immediately past MAX_BATCH", async () => {
      const fn = ok();
      vi.spyOn(performance, "now").mockReturnValue(0);
      for (let i = 0; i < MAX_BATCH; i++) {
        mark("barcode", "lookup");
        measure("barcode", RUN, undefined, { fetchImpl: fn });
      }
      await vi.waitFor(() => expect(fn).toHaveBeenCalled());
      expect(buffered()).toHaveLength(0);
    }],
    ["splits wide rows under MAX_BATCH_BYTES", async () => {
      const posted: string[] = [];
      const fn = mockFetch(async (_u, i) => (posted.push(String(i?.body)), new Response(null, { status: 204 })));
      fillWide(MAX_BATCH - 1);
      expect(bytes(JSON.stringify({ rows: buffered() }))).toBeGreaterThan(MAX_BATCH_BYTES);
      await flushTimings({ fetchImpl: fn });
      expect(posted.length).toBeGreaterThan(1);
      posted.forEach((b) => expect(bytes(b)).toBeLessThanOrEqual(MAX_BATCH_BYTES));
    }],
    ["delivers all 50 rows during forced flush", async () => {
      let n = 0;
      const fn = mockFetch(async (_u, i) => ((n += rowsIn(i).length), new Response(null, { status: 204 })));
      fillWide(MAX_BATCH, { fetchImpl: fn });
      await flushTimings({ fetchImpl: fn });
      expect([n, buffered().length]).toEqual([MAX_BATCH, 0]);
    }],
    ["sends every queued row across posts", async () => {
      let n = 0;
      const fn = mockFetch(async (_u, i) => ((n += rowsIn(i).length), new Response(null, { status: 204 })));
      fillWide(MAX_BATCH - 1);
      const q = buffered().length;
      await flushTimings({ fetchImpl: fn });
      expect([n, buffered().length]).toEqual([q, 0]);
    }],
    ["keeps MAX_BATCH_BYTES <= 8 KB", () => expect(MAX_BATCH_BYTES).toBeLessThanOrEqual(8192)],
    ["does not hold next flush past deadline", async () => {
      vi.useFakeTimers();
      vi.spyOn(performance, "now").mockReturnValue(0);
      const [hung, ans] = [mockFetch(() => new Promise(() => {})), ok()];
      rec("barcode", "lookup");
      const first = flushTimings({ fetchImpl: hung });
      await vi.advanceTimersByTimeAsync(0);
      rec("search-log", "commit");
      const second = flushTimings({ fetchImpl: ans });
      await vi.advanceTimersByTimeAsync(0);
      expect([callsOf(hung).length, callsOf(ans).length]).toEqual([1, 0]);
      await vi.advanceTimersByTimeAsync(DEADLINES.timings + 100);
      await Promise.all([first, second]);
      expect(ans).toHaveBeenCalledTimes(1);
    }],
    ["posts keepalive with no abort signal", async () => {
      clock(0, 10);
      rec("barcode", "lookup");
      const fn = ok();
      await flushTimings({ fetchImpl: fn });
      const init = callsOf(fn)[0][1] as RequestInit;
      expect([init.keepalive, init.signal ?? null]).toEqual([true, null]);
    }],
    ["still posts after a rejected flush", async () => {
      clock(0, 10, 20, 30);
      rec("barcode", "lookup");
      await flushTimings({ fetchImpl: fail() });
      rec("search-log", "commit");
      const ans = ok();
      await flushTimings({ fetchImpl: ans });
      expect(ans).toHaveBeenCalledTimes(1);
    }],
    ["warns when fetch is unavailable", async () => {
      const warn = warnSpy();
      clock(0, 10);
      rec("barcode", "lookup");
      vi.stubGlobal("fetch", undefined);
      await flushTimings();
      expect(String(warn.mock.calls[0]?.[0])).toMatch(/no fetch|dropped/i);
    }],
    ["bounds row size with 10 KB userAgent", async () => {
      const fn = ok();
      vi.spyOn(performance, "now").mockReturnValue(0);
      vi.stubGlobal("navigator", { userAgent: "x".repeat(10_000) });
      rec("barcode", "lookup");
      expect(bytes(JSON.stringify({ rows: [buffered()[0]] }))).toBeLessThan(MAX_BATCH_BYTES);
      await flushTimings({ fetchImpl: fn });
      expect(fn).toHaveBeenCalledTimes(1);
    }],
    ["warns once and drops rows on 413", async () => {
      const warn = warnSpy();
      clock(0, 40);
      rec("search-log", "commit");
      const fn = ok(413, "too big");
      await flushTimings({ fetchImpl: fn });
      expect([warn.mock.calls.length, String(warn.mock.calls[0][0]).includes("413"), buffered().length]).toEqual([1, true, 0]);
      await flushTimings({ fetchImpl: fn });
      expect(fn).toHaveBeenCalledTimes(1);
    }],
    ["does not warn on 202", async () => {
      const warn = warnSpy();
      clock(0, 40);
      rec("search-log", "commit");
      await flushTimings({ fetchImpl: ok(202) });
      expect(warn).not.toHaveBeenCalled();
    }],
  ])("%s", (_l, run) => run());
});

describe("percentile and summarize", () => {
  const ten = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  const rows = (...by: [string, number[]][]) => by.flatMap(([step, vs]) => vs.map((ms) => ({ path: "barcode", step, ms })));
  it.each<[string, () => void]>([
    ["doc example", () => {
      const s = [100, 133, 166, 200, 233, 266, 300, 333, 366, 400];
      expect([percentile(s, 0), percentile(s, 100)]).toEqual([100, 400]);
      expect(percentile(s, 95)).toBeCloseTo(384.7, 1);
    }],
    ["interpolates between ranks", () => {
      expect([percentile(ten, 50), percentile(ten, 95)! < 100]).toEqual([55, true]);
      expect(percentile(ten, 95)).toBeCloseTo(95.5, 6);
    }],
    ["p0/p100 endpoints", () => expect([percentile(ten, 0), percentile(ten, 100)]).toEqual([10, 100])],
    ["order invariant", () => expect(percentile([100, 10, 50, 30], 50)).toBe(percentile([10, 30, 50, 100], 50))],
    ["single run p50/p95", () => expect([percentile([42], 50), percentile([42], 95)]).toEqual([42, 42])],
    ["null when empty", () => expect(percentile([], 50)).toBeNull()],
    ["p50/p95/n per path/step", () => expect(summarize(rows(["decode", [10, 20, 30]], ["lookup", [100, 900]])))
      .toEqual([{ path: "barcode", step: "decode", p50: 20, p95: 29, n: 3 },
        { path: "barcode", step: "lookup", p50: 500, p95: 860, n: 2 }])],
    ["buckets in run order", () => expect(summarize([{ path: "search-log", step: "commit", ms: 5 },
      { path: "barcode", step: "commit", ms: 7 }, { path: "barcode", step: "decode", ms: 9 }])
      .map((r) => [r.path, r.step])).toEqual([["barcode", "decode"], ["barcode", "commit"], ["search-log", "commit"]])],
    ["summarises buffered rows", () => {
      clock(0, 120, 400);
      markAll([["barcode", "decode"], ["barcode", "lookup"]]);
      measure("barcode", RUN);
      expect(summarize(buffered())).toEqual([{ path: "barcode", step: "decode", p50: 120, p95: 120, n: 1 },
        { path: "barcode", step: "lookup", p50: 280, p95: 280, n: 1 }]);
    }],
    ["empty input", () => expect(summarize([])).toEqual([])],
  ])("%s", (_l, run) => run());
});
