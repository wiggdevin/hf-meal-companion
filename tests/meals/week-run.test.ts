/** The search runs in a worker. When that worker fails or hangs, the person still gets an answer. */
import { afterEach, expect, it, vi } from "vitest";
import { runWeekSearch, SEARCH_WAIT_MS } from "@/lib/meals/week-run";
import { searchWeek, type WeekProblem } from "@/lib/meals/week-search";

vi.mock("@/lib/meals/week-search", () => ({ searchWeek: vi.fn(() => [7]) }));
const PROBLEM = {} as WeekProblem, ended = vi.fn();
const worker = (post: (w: { onmessage?: (e: { data: number[] }) => void; onerror?: () => void }) => void) =>
  vi.stubGlobal("Worker", class { onmessage?: (e: { data: number[] }) => void; onerror?: () => void; terminate = ended; postMessage() { post(this); } });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.clearAllMocks(); });

it("takes the worker's answer, and searches here when the worker breaks", async () => {
  worker((w) => w.onmessage?.({ data: [1, 2] }));
  expect([await runWeekSearch(PROBLEM), vi.mocked(searchWeek).mock.calls.length]).toEqual([[1, 2], 0]);
  worker((w) => w.onerror?.());
  expect([await runWeekSearch(PROBLEM), ended.mock.calls.length]).toEqual([[7], 2]);
});

it("says so when the search itself fails, and when the worker never answers", async () => {
  worker((w) => w.onerror?.()); vi.mocked(searchWeek).mockImplementationOnce(() => { throw new Error("broken"); });
  await expect(runWeekSearch(PROBLEM)).rejects.toThrow("broken");
  vi.useFakeTimers(); worker(() => undefined);
  const wait = expect(runWeekSearch(PROBLEM)).rejects.toThrow("took too long");
  await vi.advanceTimersByTimeAsync(SEARCH_WAIT_MS); await wait;
  expect(ended).toHaveBeenCalledTimes(2);
});
