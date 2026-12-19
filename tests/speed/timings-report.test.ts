/** T0 §1 & Phase 13 §7 — argument parsing and table formatting for `pnpm timings` and `pnpm timings:ai`. */
import { describe, expect, it } from "vitest";
import { parseArgs, renderReport } from "@/scripts/timings";
import {
  parseArgs as parseAiArgs, renderReport as renderAiReport, toSamples, type AiCallRow,
} from "@/scripts/ai-calls-timings";
import { summarize } from "@/lib/timing";

const timingRows = (...msByStep: [string, number[]][]) =>
  msByStep.flatMap(([step, values]) => values.map((ms) => ({ path: "barcode", step, ms })));
const aiRow = (over: Partial<AiCallRow> = {}): AiCallRow => ({
  purpose: "coach", provider: "google", model_id: "gemini-coach", status: "ok", latency_ms: 100, ...over,
});

describe("timings CLI", () => {
  it("defaults to every path over the last 7 days", () => {
    expect(parseArgs([])).toEqual({ path: null, days: 7 });
  });

  it("reads --path and --days", () => {
    expect(parseArgs(["--path", "barcode", "--days", "30"])).toEqual({ path: "barcode", days: 30 });
  });

  it("refuses a path outside the spec's nine", () => {
    expect(() => parseArgs(["--path", "everything"])).toThrow(/path/i);
  });

  it("refuses a days count that is not a positive whole number", () => {
    expect(() => parseArgs(["--days", "0"])).toThrow(/days/i);
    expect(() => parseArgs(["--days", "week"])).toThrow(/days/i);
  });

  it("prints one line per step with p50, p95 and n", () => {
    const text = renderReport(summarize(timingRows(["decode", [10, 20, 30]])), 7);
    expect(text).toContain("last 7 days");
    expect(text).toMatch(/barcode\s+decode\s+20\s+29\s+3/);
  });

  it("says so rather than printing an empty table", () => {
    expect(renderReport([], 7)).toContain("No client timings");
  });
});

describe("ai-calls-timings CLI", () => {
  it("defaults to every purpose over the last 7 days, grouped by purpose and status", () => {
    expect(parseAiArgs([])).toEqual({ purpose: null, days: 7, byModel: false });
  });

  it("reads --purpose, --days and --by-model", () => {
    expect(parseAiArgs(["--purpose", "photoToItems", "--days", "30", "--by-model"]))
      .toEqual({ purpose: "photoToItems", days: 30, byModel: true });
  });

  it("refuses an empty purpose or invalid days count", () => {
    expect(() => parseAiArgs(["--purpose"])).toThrow(/purpose/i);
    expect(() => parseAiArgs(["--days", "0"])).toThrow(/days/i);
    expect(() => parseAiArgs(["--days", "week"])).toThrow(/days/i);
  });

  it("buckets rows by purpose/status, optionally split by model, dropping null latency", () => {
    expect(toSamples([aiRow({ status: "timeout", latency_ms: 30_000 })], false))
      .toEqual([{ path: "coach", step: "timeout", ms: 30_000 }]);
    expect(toSamples([aiRow()], true))
      .toEqual([{ path: "coach google/gemini-coach", step: "ok", ms: 100 }]);
    expect(toSamples([aiRow({ latency_ms: null })], false)).toEqual([]);
  });

  it("prints ordered p50/p95/n rows and handles empty output", () => {
    const samples = toSamples([
      aiRow({ latency_ms: 10 }), aiRow({ latency_ms: 20 }), aiRow({ latency_ms: 30 }),
      aiRow({ status: "timeout", latency_ms: 30_000 }),
    ], false);
    const text = renderAiReport(summarize(samples), 7);
    expect(text).toContain("ai_calls");
    expect(text).toContain("last 7 days");
    expect(text).toMatch(/coach\s+ok\s+20\s+29\s+3/);
    expect(text).toMatch(/coach\s+timeout\s+30000\s+30000\s+1/);
    const ordered = renderAiReport(summarize(toSamples([
      aiRow({ purpose: "photoToItems", status: "timeout" }),
      aiRow({ purpose: "coach" }),
      aiRow({ purpose: "photoToItems" }),
    ], false)), 7).split("\n").slice(3);
    expect(ordered.map((l) => l.split(/\s+/).slice(0, 2).join(" ")))
      .toEqual(["coach ok", "photoToItems ok", "photoToItems timeout"]);
    expect(renderAiReport([], 7)).toContain("No ai_calls");
  });
});
