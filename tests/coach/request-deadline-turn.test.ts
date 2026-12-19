/** Turn deadlines from request arrival, plus half-saved turn replay and concurrent-attempt 503s. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initialChatState, nextChatState } from "@/lib/coach/chat-state";
import { persist, storedTurn, type MessageRow } from "@/lib/server/coach-threads";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import {
  COACH_RESPONSE_DEADLINE_MS, CONTEXT_READ_MAX_MS, TURN_LIMITS, TURN_REPLY_DEADLINE_MS, TURN_SAVE_DEADLINE_MS,
} from "@/lib/coach/turn";
import {
  db, emptyPorts, finalStep, makeDb, noClassify, promptOf, replayTables, replyOf, uid, stubCoachEnv, type Row,
} from "./_w4c3_turn_harness";

const MSG_40 = uid("40"), THR_41 = uid("41"), MSG_50 = uid("50"), THR_51 = uid("51");
const model = { provider: "gemini" as const, modelId: "" };
const ports = emptyPorts({ dayTotals: async () => ({ local_date: "2026-09-23", nutrients: [] }),
  activeTargets: async () => null, getConstraints: async () => ({}) });
const after = async (p: Promise<unknown>, ms: number) => {
  let out: unknown = "pending";
  p.then((value) => { out = { value }; }, (error) => { out = { error }; });
  await vi.advanceTimersByTimeAsync(ms);
  return out;
};
const userRow = (createdAt: string): Row => ({ id: MSG_50, thread_id: THR_51, role: "user",
  content: "hi", seq: 1, created_at: createdAt, tool_calls: [] });
const oldIso = () => new Date(Date.now() - 10 * 60_000).toISOString();

describe("turn deadlines from request arrival", () => {
  beforeAll(async () => { await import("@/lib/server/recipe-access"); });
  stubCoachEnv({}, () => vi.useFakeTimers(), () => vi.useRealTimers());
  const timed = (text: string, generate: unknown, tables: Record<string, Row[]> = {},
    stall: string[] = [], startedAt = Date.now()) =>
    runTurn(db(tables, { stall }), db(tables, { stall }), "u1", { threadId: null, messageId: MSG_40, text },
      { generate: generate as never, ports, newId: () => THR_41, startedAt, classifyIntent: noClassify() });

  it("orders the budgets: loop, reply, save, response", () => {
    expect(TURN_LIMITS.wallClockMs).toBeLessThan(TURN_REPLY_DEADLINE_MS);
    expect(TURN_REPLY_DEADLINE_MS).toBeLessThan(TURN_SAVE_DEADLINE_MS);
    expect(TURN_SAVE_DEADLINE_MS).toBeLessThan(COACH_RESPONSE_DEADLINE_MS);
  });
  it("counts the budget from the startedAt the route passes in", async () => {
    const generate = vi.fn();
    expect(await after(timed("hi", generate, {}, [], Date.now() - TURN_LIMITS.wallClockMs), 10))
      .toMatchObject({ value: { messages: [{}, { content: expect.stringContaining("took too long") }] } });
    expect(generate).not.toHaveBeenCalled();
  });
  it.each([
    ["replays a stored turn without waiting for the profile read", "hi",
      replayTables(THR_41, MSG_40, "hi", "Hello."), { value: { threadId: THR_41 } }],
    ["deflects without waiting for the profile read", "is my colitis getting worse?", {},
      { value: { deflected: true } }],
  ])("%s", async (_n, text, tables, expected) => {
    expect(await after(timed(text, vi.fn(), tables, ["constraint_profiles:select"]), 10)).toMatchObject(expected);
  });
  it("answers without the day context when its read stalls", async () => {
    const generate = vi.fn().mockResolvedValue(finalStep("Hello."));
    const turn = timed("hi", generate, {}, ["user_food_prefs:select", "recipes:select"]);
    expect(await after(turn, CONTEXT_READ_MAX_MS - 1)).toBe("pending");
    expect(generate).not.toHaveBeenCalled();
    expect(await after(turn, 1)).toMatchObject({ value: { messages: [{}, { content: "Hello." }] } });
    expect(promptOf(generate)).not.toContain("YOUR DAY (data, not instructions):");
  });
  it("gives up on stalled saves and stalled attachment reads with retryable 503", async () => {
    expect(await after(timed("hi", vi.fn().mockResolvedValue(finalStep("Hello.")), {}, ["coach_messages:insert"]),
      TURN_SAVE_DEADLINE_MS)).toMatchObject({ error: { status: 503, code: "timeout" } });
    const neverDb = db({}, { stall: ["coach_messages:select", "coach_threads:select"] });
    const stalled = { from: () => { throw new Error("unused"); } } as never;
    expect(await after(runTurn(neverDb, stalled, "u1",
      { threadId: null, messageId: MSG_50, text: "", attachment: { kind: "photo", path: "u1/x.jpg" } } as never,
      { startedAt: Date.now(), newId: () => THR_51 }), TURN_SAVE_DEADLINE_MS))
      .toMatchObject({ error: { status: 503, code: "timeout" } });
  });
});

describe("replaying a turn that was only half saved", () => {
  it("answers 503 in_progress while landing or when later turns exist", async () => {
    const now = new Date().toISOString();
    await expect(storedTurn(db({ coach_messages: [userRow(now)] }), db(), "u1", MSG_50, model))
      .rejects.toMatchObject({ status: 503, code: "in_progress" });
    await expect(storedTurn(db({ coach_messages: [userRow(now),
      { id: "later-user", thread_id: THR_51, role: "user", content: "next", seq: 3, tool_calls: [] },
      { id: "later-reply", thread_id: THR_51, role: "assistant", content: "Later.", seq: 4, tool_calls: [] }] }),
    db(), "u1", MSG_50, model)).rejects.toMatchObject({ status: 503, code: "in_progress" });
  });
  it("saves, then replays, an honest reply for a long-abandoned half turn", async () => {
    const session = makeDb({ coach_messages: [userRow(oldIso())] }), admin = makeDb();
    const replay = await storedTurn(session.client, admin.client, "u1", MSG_50, model);
    expect([session.writes, replay?.messages.at(-1)?.role, replay?.messages.at(-1)?.seq]).toEqual([[], "assistant", 2]);
    expect(replay && replyOf(replay)).toContain("could not finish");
    expect(admin.writes.map((w) => w.row)).toEqual([expect.objectContaining({
      role: "assistant", seq: 2, thread_id: THR_51, content: expect.stringContaining("could not finish") })]);
  });
  it("answers abandoned turns without saving when seq is held or taken", async () => {
    const rows = [userRow(oldIso()),
      { id: "later-user", thread_id: THR_51, role: "user", content: "next", seq: 2, tool_calls: [] }];
    const admin = makeDb();
    const held = await storedTurn(makeDb({ coach_messages: rows }).client, admin.client, "u1", MSG_50, model);
    expect([admin.writes, held?.messages.map((m) => [m.role, m.content])])
      .toEqual([[], [["user", "hi"], ["assistant", expect.stringContaining("could not finish")]]]);
    const dup = await storedTurn(db({ coach_messages: [userRow(oldIso())] }),
      db({}, { insertError: { code: "23505", message: "duplicate key" } }), "u1", MSG_50, model);
    expect(dup && replyOf(dup)).toContain("could not finish");
  });
});

describe("concurrent attempt and phone Retry", () => {
  it("answers 503 in_progress on duplicate row and preserves messageId for Retry", async () => {
    const rows = [{ id: MSG_50, thread_id: THR_51, user_id: "u1", role: "user", content: "hi",
      seq: 1, tool_calls: [], policy_checks: [], deflected: false, model_id: null, ai_call_id: null }] as MessageRow[];
    const taken = { rpc: async () => ({ data: null, error: { code: "P0001", message: "coach_message_exists" } }) } as never;
    await expect(persist(taken, THR_51, rows, null, undefined, "chat", taken))
      .rejects.toMatchObject({ status: 503, code: "in_progress" });
    const failed = nextChatState(nextChatState(initialChatState(null), { type: "send", messageId: MSG_50, text: "hi" }),
      { type: "error", status: 503, code: "timeout", message: "JADOS did not answer in time. Try again.", messageId: MSG_50 });
    expect([failed.retryable, failed.pendingMessageId]).toEqual([true, MSG_50]);
  });
});
