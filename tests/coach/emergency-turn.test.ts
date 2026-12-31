import { describe, expect, it, vi } from "vitest";
import { nextChatState, initialChatState } from "@/lib/coach/chat-state";
import { MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-questions";
import { prependMessages } from "@/lib/coach/thread-history";
import { BY_APP } from "@/lib/provenance";
import { basePorts, makeDb, msgWrites, replayTables, replyOf, stubCoachEnv, TEST_ID, turnReq, uid, type Row } from "@/tests/coach/_w4c3_turn_harness";
import { runTurn } from "@/tests/coach/fixtures/run-turn";

stubCoachEnv({}, () => { vi.spyOn(console, "error").mockImplementation(() => undefined); }, () => { vi.restoreAllMocks(); });

const URGENT = "I took my insulin twice by accident";
const CHAT = uid("77");
const chats = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: uid(`e${i}`), user_id: "u1", kind: "chat", deleted_at: null }));
const chat = { id: CHAT, user_id: "u1", kind: "chat", deleted_at: null };
const run = (fake: ReturnType<typeof makeDb>, over: Row = {}, deps: Row = {}) => {
  const generate = vi.fn();
  return runTurn(fake.client, fake.client, "u1", turnReq(URGENT, over) as never,
    { ports: basePorts() as never, generate: generate as never, generateOpenRouter: generate as never, ...deps })
    .then((res) => { expect(generate).not.toHaveBeenCalled(); return res; });
};

describe("the emergency reply", () => {
  it("comes in a new chat and is saved there", async () => {
    const fake = makeDb({ coach_threads: chats(7) });
    const res = await run(fake);
    expect(replyOf(res)).toBe(MEDICINE_EMERGENCY_REPLY);
    expect(res.threadId).toEqual(expect.any(String));
    expect(msgWrites(fake.writes).map((w) => w.row.content)).toEqual([URGENT, MEDICINE_EMERGENCY_REPLY]);
  });

  it("comes with eight saved chats, and the phone stays in a new chat", async () => {
    const fake = makeDb({ coach_threads: chats(8) });
    const res = await run(fake);
    expect(res).toMatchObject({ threadId: null, deflected: true, actions: [], messages: [
      { id: TEST_ID, role: "user", content: URGENT, seq: 1 }, { role: "assistant", content: MEDICINE_EMERGENCY_REPLY, seq: 2, provenance: BY_APP }] });
    expect(fake.writes).toEqual([]);
    const asked = nextChatState(initialChatState(null), { type: "send", messageId: TEST_ID, text: URGENT });
    const shown = nextChatState(asked, { type: "turn", response: res });
    expect(shown).toMatchObject({ threadId: null, typing: false, error: null });
    expect(shown.messages.map((m) => m.content)).toEqual([URGENT, MEDICINE_EMERGENCY_REPLY]);
  });

  it("still refuses an ordinary message in a ninth chat", async () => {
    await expect(run(makeDb({ coach_threads: chats(8) }), { text: "What is for dinner?" })).rejects.toMatchObject({ status: 409, code: "chat_limit" });
  });

  it("comes when the database refuses the chat", async () => {
    const res = await run(makeDb({}, { insertError: { code: "P0001", message: "coach_chat_limit" } }));
    expect(res.threadId).toBeNull();
    expect(replyOf(res)).toBe(MEDICINE_EMERGENCY_REPLY);
  });

  it("comes at the end of a saved chat that takes no message now", async () => {
    const rows = [{ id: uid("a1"), thread_id: CHAT, user_id: "u1", role: "assistant", content: "Hi", seq: 4 }];
    const res = await run(makeDb({ coach_threads: [chat], coach_messages: rows }, { insertError: { code: "XX000", message: "down" } }), { threadId: CHAT });
    expect(res.threadId).toBe(CHAT);
    expect(res.messages.map((m) => [m.seq, m.content])).toEqual([[5, URGENT], [6, MEDICINE_EMERGENCY_REPLY]]);
  });

  it("comes in seconds when the saved chats cannot be read", async () => {
    const res = await run(makeDb({}, { stall: ["coach_threads:select"] }), { threadId: CHAT }, { replyDeadlineMs: 20 });
    expect(res.threadId).toBe(CHAT);
    expect(replyOf(res)).toBe(MEDICINE_EMERGENCY_REPLY);
  });

  it("is saved after a slow sign-in too", async () => {
    const fake = makeDb({ coach_threads: chats(1) });
    const res = await run(fake, {}, { startedAt: Date.now() - 9_000 });
    expect(res.threadId).toEqual(expect.any(String));
    expect(msgWrites(fake.writes)).toHaveLength(2);
  });

  it("stays above the next question and its answer when it could not be saved", async () => {
    const rows = [{ id: uid("a1"), thread_id: CHAT, user_id: "u1", role: "assistant", content: "Hi", seq: 4 }];
    const unsaved = await run(makeDb({ coach_threads: [chat], coach_messages: rows }, { insertError: { code: "XX000", message: "down" } }), { threadId: CHAT });
    const first = nextChatState(initialChatState(CHAT), { type: "turn", response: unsaved });
    const next = nextChatState(first, { type: "turn", response: { ...unsaved, messages: [
      { id: uid("b1"), role: "user", content: "What can I drink now?", seq: 5 }, { id: uid("b2"), role: "assistant", content: "Water.", seq: 6 }] } });
    expect(prependMessages(next.messages, [{ id: uid("a1"), role: "assistant" as const, content: "Hi", seq: 4 }]).map((m) => m.content))
      .toEqual(["Hi", URGENT, MEDICINE_EMERGENCY_REPLY, "What can I drink now?", "Water."]);
  });

  it("is replayed on a retry, and replaces a first try that stopped halfway", async () => {
    const saved = await run(makeDb(replayTables(CHAT, TEST_ID, URGENT, MEDICINE_EMERGENCY_REPLY)));
    expect(saved).toMatchObject({ threadId: CHAT, messages: [{ id: TEST_ID }, { id: "assistant-1", content: MEDICINE_EMERGENCY_REPLY }] });
    const halfway = await run(makeDb(replayTables(CHAT, TEST_ID, URGENT, "I could not finish that one. Ask me again.")));
    expect(halfway).toMatchObject({ threadId: CHAT, messages: [{ id: TEST_ID, seq: 1 }, { seq: 2, content: MEDICINE_EMERGENCY_REPLY }] });
  });
});
