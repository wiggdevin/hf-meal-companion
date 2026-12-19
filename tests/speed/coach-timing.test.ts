/** T0 §1 / AC9 & T7 §1 / AC7 — coach turn timing marks, action apply guard, and dictation hop. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postTurn } from "@/lib/coach-client";
import { TIMING_STEPS, buffered, discardRun, markMs, resetTimings } from "@/lib/timing";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { downFetch, jsonRes } from "./_fixtures";

const REQ = { threadId: null, messageId: "44444444-4444-4444-8444-444444444444", text: "what should I eat" };
const BODY = {
  threadId: "55555555-5555-4555-8555-555555555555", suggestions: [], actions: [], messages: [],
  draft: null, deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "m" },
  timings: { model: 1800, ground: 240 },
};
const slowCoach = (ms: number): typeof fetch =>
  vi.fn(() => new Promise<Response>((r) => { setTimeout(() => r(jsonRes(BODY)), ms); })) as never;
const byStep = () => new Map(buffered().map((row) => [row.step, row.ms]));

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); resetTimings(); vi.useFakeTimers(); });
afterEach(() => { resetTimings(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("coach turn and action timing", () => {
  it("stores first-text and reply-done elapsed from sent plus server model/ground ms", async () => {
    const turn = postTurn(REQ, { fetchImpl: slowCoach(2_000) });
    await vi.advanceTimersByTimeAsync(2_000);
    await turn;
    const steps = byStep();
    expect(steps.get("first-text")).toBeGreaterThanOrEqual(1_900);
    expect(steps.get("first-text")).toBeLessThanOrEqual(2_100);
    expect(steps.get("reply-done")).toBeGreaterThanOrEqual(1_900);
    expect(steps.has("sent")).toBe(true);
    expect([steps.get("model"), steps.get("ground")]).toEqual([1800, 240]);
    expect(new Set(buffered().map((r) => r.run_id)).size).toBe(1);
    expect(new Set(buffered().map((r) => r.path))).toEqual(new Set(["coach-turn"]));
  });
  it("measures nothing for a turn that never answered", async () => {
    const turn = postTurn(REQ, { fetchImpl: downFetch() }).catch(() => null);
    await vi.advanceTimersByTimeAsync(1_000);
    await turn;
    expect(buffered()).toHaveLength(0);
  });
  it("measures at most one action-applied row per apply", async () => {
    const { applyCoachAction } = await import("@/lib/coach/apply-client");
    resetTimings();
    await applyCoachAction({
      actionId: "11111111-1111-4111-8111-111111111111", kind: "move_slot", date: "2026-11-02", from: "meal-1", to: "meal-2",
    } as never, {} as never).catch(() => undefined);
    expect(buffered().filter((r) => r.step === "action-applied").length).toBeLessThanOrEqual(1);
  });
});

describe("the dictation hop", () => {
  const coach = () => vi.fn(async () => jsonRes(BODY)) as unknown as typeof fetch;
  it("is part of the timing vocabulary, before sent", () => {
    expect(TIMING_STEPS).toContain("dictation");
    expect(TIMING_STEPS.indexOf("dictation")).toBeLessThan(TIMING_STEPS.indexOf("sent"));
  });
  it("lands once on coach-turn in the same run, and clears on discardRun", async () => {
    markMs("coach-turn", "dictation", 1_450);
    await postTurn(REQ, { fetchImpl: coach() });
    const rows = buffered();
    expect(rows.filter((r) => r.step === "dictation")).toHaveLength(1);
    expect(rows.find((r) => r.step === "dictation")).toMatchObject({ ms: 1_450, path: "coach-turn" });
    expect(new Set(rows.map((r) => r.run_id)).size).toBe(1);
    expect(rows.map((r) => r.step)).toContain("sent");

    resetTimings();
    markMs("coach-turn", "dictation", 700);
    discardRun("coach-turn");
    await postTurn(REQ, { fetchImpl: coach() });
    expect(buffered().some((r) => r.step === "dictation")).toBe(false);
  });
});
