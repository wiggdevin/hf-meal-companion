import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntentFallbackReason, IntentResult } from "@/lib/coach/intent";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { intentEvent, recordCoachIntentEvent, type CoachIntentEvent } from "@/lib/server/coach-intent-telemetry";
import { fakeTurnDb, type Writes } from "./_w4c3_reply_harness";

const cls = <I extends IntentResult["intent"]>(intent: I, args: Extract<IntentResult, { intent: I }>["args"],
  confidence: number, argConfidence: Record<string, number>) =>
  ({ intent, args, confidence, argConfidence, raw: {} as never }) as unknown as Extract<IntentResult, { intent: I }>;
const shift = (c: number, missing?: "minutes"[]) => cls("shift_schedule",
  missing ? { direction: "later", scope: "remaining", missing } : { minutes: 30, direction: "later", scope: "remaining" },
  c, missing ? { direction: 0.98, scope: 0.96 } : { minutes: 1, direction: 0.98, scope: 0.96 });
async function telemetryRow(result: IntentResult | null, opts: { text?: string; ports?: Record<string, unknown> } = {}) {
  const writes: Writes = { rows: [] };
  await runTurn(fakeTurnDb({}, writes), fakeTurnDb({}, writes), "user-1", {
    threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000010", text: opts.text ?? "please help with this",
    now: "2026-09-19T10:00:00-06:00", tz: "America/Denver" }, {
    classifyIntent: vi.fn().mockResolvedValue(result) as never,
    generate: vi.fn().mockResolvedValue({ kind: "final", text: "I can help with that." }) as never,
    ...(opts.ports ? { ports: opts.ports as never } : {}),
    now: () => Date.parse("2026-09-19T16:00:00.000Z"), newId: () => "id-1" });
  const events = writes.rows.filter((w) => w.table === "coach_intent_events");
  expect(events).toHaveLength(1);
  return events[0].row as Record<string, unknown>;
}
describe("coach intent telemetry", () => {
  beforeEach(() => vi.stubEnv("COACH_ENABLED", "1"));
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  it("records fallback reasons, omits sensitive fields, toggles fast_path_taken, and throttles warnings", async () => {
    for (const [result, reason, intent, win, minArg, opts] of [
      [shift(0.94), "below_threshold", "shift_schedule", 0.94, 0.96],
      [shift(0.97, ["minutes"]), "missing_arg", "shift_schedule", 0.97, 0.96],
      [cls("add_to_eats", { name: "moon melon" }, 0.97, { name: 1 }), "grounding", "add_to_eats", 0.97, 1,
        { text: "add moon melon to my Eats list", ports: { searchFoods: async () => [] } }],
      [null, "jev_down", null, null, null],
      [cls("question", {}, 0.99, {}), "clarifying", "question", 0.99, null],
    ] as [IntentResult | null, IntentFallbackReason, IntentResult["intent"] | null, number | null, number | null,
      { text?: string; ports?: Record<string, unknown> }?][]) {
      expect(await telemetryRow(result, opts)).toEqual({ user_id: "user-1", intent, winning_confidence: win,
        min_argument_confidence: minArg, fast_path_taken: false, fallback_reason: reason, latency_ms: expect.any(Number) });
    }
    const writes: Writes = { rows: [] };
    const sensitive: IntentResult<"add_to_eats"> = { intent: "add_to_eats", confidence: 0.97,
      args: { name: "private food token" }, argConfidence: { name: 1 },
      raw: { utterance: "private utterance token", healthField: "private health token" } as never };
    await recordCoachIntentEvent(fakeTurnDb({}, writes), "user-1", intentEvent(sensitive, false, "grounding", 12));
    expect(JSON.stringify(writes.rows.find((w) => w.table === "coach_intent_events")?.row))
      .not.toMatch(/private utterance token|private food token|private health token/);
    expect([await telemetryRow(shift(0.97), { text: "move my meals later by 30 minutes" }), await telemetryRow(shift(0.94))]).toEqual([
      expect.objectContaining({ fast_path_taken: true, fallback_reason: "none" }),
      expect.objectContaining({ fast_path_taken: false, fallback_reason: "below_threshold" })]);
    let now = 1_000; vi.spyOn(Date, "now").mockImplementation(() => now);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const insert = vi.fn().mockResolvedValue({ error: { code: "42P01" } });
    const event: CoachIntentEvent = { intent: "question", winningConfidence: 0.99, minArgumentConfidence: null,
      fastPathTaken: false, fallbackReason: "clarifying", latencyMs: 10 };
    const failing = { from: () => ({ insert }) } as never;
    for (const dt of [0, 30_000, 30_001]) {
      now += dt; await expect(recordCoachIntentEvent(failing, "user-1", event)).resolves.toBeUndefined();
    }
    expect([insert.mock.calls.length, warn.mock.calls]).toEqual([3,
      [["[coach] intent telemetry insert failed: 42P01"], ["[coach] intent telemetry insert failed: 42P01"]]]);
  });
});
