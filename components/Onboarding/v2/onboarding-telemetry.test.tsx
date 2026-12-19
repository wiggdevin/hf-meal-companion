// @vitest-environment jsdom
import { renderHook, act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ events: [] as Record<string, unknown>[], flushes: 0 }));
vi.mock("@/lib/profile/onboarding-events-client", () => ({
  queueOnboardingEvent: (e: Record<string, unknown>) => { sent.events.push(e); },
  flushOnboardingEvents: async () => { sent.flushes += 1; },
}));
import { questionFor, stepForBeat, useOnboardingTelemetry } from "./onboarding-telemetry";
import { OnboardingEvent } from "@/lib/profile/onboarding-events";

afterEach(() => { cleanup(); sent.events = []; sent.flushes = 0; });
const stamp = (e: Record<string, unknown>) => ({
  ...e, clientEventId: crypto.randomUUID(), at: new Date().toISOString(), flowVersion: "onboarding_v2",
});

describe("onboarding telemetry (followups #18)", () => {
  it("maps beats/questions, emits durations only, flushes done, and reports abandoned unmount", async () => {
    expect(["opener", "facts", "week", "safety", "pace", "day", "foods", "reward", "minor"].map(stepForBeat))
      .toEqual(["intro", "facts", "facts", "allergy", "facts", "facts", "foods", "reward", "done"]);
    expect([questionFor("facts", "weightKg"), questionFor("week", null),
      questionFor("facts", "requestedPaceLbPerWeek")]).toEqual(["weightKg", "activity", null]);
    let t = 1_000;
    const { result, rerender } = renderHook(({ beat, field }) => useOnboardingTelemetry(beat, field, () => t),
      { initialProps: { beat: "opener", field: null as string | null } });
    for (const [nt, beat, field] of [
      [2_000, "facts", "birthYear"], [2_500, "facts", "weightKg"], [3_000, "week", null], [3_500, "safety", null], [4_000, "reward", null],
    ] as const) { t = nt; rerender({ beat, field }); }
    await act(async () => { await result.current.finish(); });
    expect(sent.events.map((e) => `${e.kind}:${e.step ?? e.question}`)).toEqual([
      "step_entered:intro", "step_left:intro", "step_entered:facts", "question_entered:birthYear",
      "question_left:birthYear", "question_entered:weightKg", "question_left:weightKg",
      "question_entered:activity", "question_left:activity", "step_left:facts", "step_entered:allergy",
      "step_left:allergy", "step_entered:reward", "step_left:reward", "step_entered:done",
    ]);
    expect(sent.flushes).toBeGreaterThan(0);
    for (const e of sent.events) {
      expect(OnboardingEvent.safeParse(stamp(e)).success).toBe(true);
      expect(Object.keys(e).every((k) => ["kind", "step", "question", "durationMs"].includes(k))).toBe(true);
    }
    cleanup();
    const { unmount } = renderHook(() => useOnboardingTelemetry("foods", null)); unmount();
    expect(sent.events.at(-1)).toMatchObject({ kind: "step_abandoned", step: "foods" });
  });
});
