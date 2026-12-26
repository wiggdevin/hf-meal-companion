// W088 / W126: persist saves through coach_save_turn RPC and maps refusals cleanly.
import { describe, expect, it } from "vitest";
import { persist, type MessageRow } from "@/lib/server/coach-threads";

const row = (id: string, role: "user" | "assistant", seq: number): MessageRow => ({
  id, thread_id: "t1", user_id: "u1", role, content: id, seq, tool_calls: [], policy_checks: [],
  deflected: false, model_id: null, ai_call_id: null });
const admin = (ans: { data?: unknown; error?: { code?: string; message: string } | null }) => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  return { calls, client: { rpc: async (fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args }); return { data: ans.data ?? null, error: ans.error ?? null }; } } as never };
};
const session = { from: () => { throw new Error("no session-client write"); } } as never;

describe("persist through coach_save_turn (W088, W126)", () => {
  it("returns saved seqs and trims new thread titles to 80 chars", async () => {
    const db = admin({ data: [{ id: "mine", seq: 7 }, { id: "mine-reply", seq: 8 }] });
    const saved = await persist(session, "t1", [row("mine", "user", 5), row("mine-reply", "assistant", 6)],
      null, "a summary", "chat", db.client);
    expect(saved.map((r) => [r.id, r.seq])).toEqual([["mine", 7], ["mine-reply", 8]]);
    expect(db.calls).toEqual([{ fn: "coach_save_turn", args: { p_user_id: "u1", p_thread_id: "t1", p_kind: "chat",
      p_new_title: null, p_rows: [row("mine", "user", 5), row("mine-reply", "assistant", 6)], p_summary: "a summary" } }]);
    const create = admin({ data: [{ id: "mine", seq: 1 }] });
    await persist(session, "t1", [row("mine", "user", 1)], "x".repeat(120), undefined, "chat", create.client);
    expect(create.calls[0].args).toMatchObject({ p_new_title: "x".repeat(80), p_summary: null });
  });

  it("saves the facts with the turn, and puts what became of them on the reply", async () => {
    const op = { op: "remove", id: "f1", rev: 2 } as const, note = { id: "f1", op: "remove", status: "kept", rev: 3, body: "Trains at noon" };
    const rows = [row("mine", "user", 5), { ...row("mine-reply", "assistant", 6), tool_calls: { memoryTried: true } }], seqs = [{ id: "mine", seq: 5 }, { id: "mine-reply", seq: 6 }];
    const db = admin({ data: { memory: [note], rows: seqs } }), saved = await persist(session, "t1", rows, null, undefined, "chat", db.client, [op]);
    expect(db.calls).toMatchObject([{ fn: "coach_save_turn_memory", args: { p_user_id: "u1", p_rows: rows, p_ops: [op] } }]);
    expect(saved.map((r) => r.tool_calls)).toEqual([[], { memoryTried: true, memory: [note] }]);
    const failed = await persist(session, "t1", rows, null, undefined, "chat", admin({ data: { memory: null, rows: seqs } }).client, [op]);
    expect(failed.map((r) => r.tool_calls), "the turn stays, the write failed").toEqual([[], { memoryTried: true }]);
  });

  it.each([
    [{ code: "P0001", message: "coach_thread_deleted" }, null, { status: 404, code: "not_found" }],
    [{ code: "P0001", message: "coach_message_exists" }, null, { status: 503, code: "in_progress" }],
    [{ code: "P0001", message: "coach_seq_busy" }, null, { status: 503, code: "in_progress" }],
    [{ code: "P0001", message: "coach_thread_exists" }, "hi", { status: 500, message: "Could not start a thread." }],
    [{ code: "XX000", message: "boom" }, "hi", { status: 500, message: "Could not save the turn." }],
    [{ code: "XX000", message: "boom" }, null, { status: 500, message: "Could not save the turn." }],
  ])("maps %o (title=%j) -> %o", async (error, title, expected) => {
    await expect(persist(session, "t1", [row("mine", "user", 1)], title, undefined, "chat", admin({ error }).client))
      .rejects.toMatchObject(expected);
  });

  it("answers 500 when RPC response omits a row", async () => {
    await expect(persist(session, "t1", [row("mine", "user", 1), row("mine-reply", "assistant", 2)],
      null, undefined, "chat", admin({ data: [{ id: "mine", seq: 1 }] }).client)).rejects.toMatchObject({ status: 500 });
  });
});
