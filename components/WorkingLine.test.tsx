import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import WorkingLine, {
  WORKING_COPY, WORKING_DELAY_MS, WorkingLineView, isThinkingStep, workingCopy, workingLineController,
} from "@/components/WorkingLine";
import { hasAll } from "@/tests/helpers/coloc/components/_helpers-b";

describe("WorkingLine rendering, delay, and copy", () => {
  it("uses a two-second delay, stays empty before elapsed/inactive, and re-times on step alone", () => {
    expect([WORKING_DELAY_MS, renderToStaticMarkup(<WorkingLine active step="propose" />),
      renderToStaticMarkup(<WorkingLine active={false} step="propose" />)]).toEqual([2000, "", ""]);
    const deps = readFileSync(new URL("./WorkingLine.tsx", import.meta.url), "utf8")
      .match(/\}, \[([^\]]*)\]\);/)?.[1] ?? "";
    expect(deps.split(",").map((d) => d.trim())).toEqual(["active", "step", "delayMs"]);
    expect(workingCopy("upload", "voice")).not.toBe(workingCopy("upload", "label"));
    expect(renderToStaticMarkup(<WorkingLineView text={workingCopy("upload", "voice")} />)).toContain("Listening…");
    hasAll(renderToStaticMarkup(<WorkingLineView text="Saving…" />), ['role="status"', 'aria-live="polite"', "Saving…"]);
    expect([isThinkingStep("propose"), isThinkingStep("upload"), isThinkingStep("commit")]).toEqual([true, true, false]);
    hasAll(renderToStaticMarkup(<WorkingLineView text="Finding matches…" thinking />), ['data-thinking="inline"', 'role="status"']);
    expect(renderToStaticMarkup(<WorkingLineView text="Saving…" />)).not.toContain("data-thinking");
  });

  it.each([
    ["upload", undefined, "Sending it…"], ["propose", undefined, "Finding matches…"], ["commit", undefined, "Saving…"],
    ["upload", "label", "Reading the label…"], ["upload", "photo", "Looking at the plate…"], ["upload", "voice", "Listening…"],
    ["commit", "photo", "Saving…"], ["propose", "voice", "Finding matches…"], ["card-visible", undefined, WORKING_COPY["card-visible"]],
  ] as const)("workingCopy(%s, %s) -> %s", (step, method, expected) => expect(workingCopy(step, method)).toBe(expected));

  it("covers every step with calm ellipsis copy", () => {
    for (const line of Object.values(WORKING_COPY)) {
      expect([line.endsWith("…"), line.toLowerCase().includes("sorry"), line.includes("!")]).toEqual([true, false, false]);
    }
  });
});

describe("workingLineController", () => {
  const setup = () => { const seen: boolean[] = []; return { seen, line: workingLineController((s) => seen.push(s)) }; };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits the full delay, resets after stop, cancels pending timers, and re-times on restart", () => {
    const a = setup();
    a.line.start(); vi.advanceTimersByTime(WORKING_DELAY_MS - 1); expect(a.seen).toEqual([]);
    vi.advanceTimersByTime(1); expect(a.seen).toEqual([true]);
    a.line.stop(); expect(a.seen).toEqual([true, false]);
    a.line.start(); vi.advanceTimersByTime(WORKING_DELAY_MS - 1); expect(a.seen).toEqual([true, false]);
    vi.advanceTimersByTime(1); expect(a.seen).toEqual([true, false, true]);
    const b = setup();
    b.line.start(); vi.advanceTimersByTime(WORKING_DELAY_MS - 1); b.line.stop();
    vi.advanceTimersByTime(WORKING_DELAY_MS); expect(b.seen).toEqual([]);
    const c = setup();
    c.line.start(); vi.advanceTimersByTime(WORKING_DELAY_MS - 500); c.line.start();
    vi.advanceTimersByTime(WORKING_DELAY_MS - 1); expect(c.seen).toEqual([]);
    vi.advanceTimersByTime(1); expect(c.seen).toEqual([true]);
  });
});
