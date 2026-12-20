// Coach thread management (clear, rename, delete, search) against the real database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import { clearChatThread, deleteChatThread, renameChatThread, searchChatThreads } from "@/lib/server/coach-threads";

const run = HAS_BRANCH ? describe : describe.skip;
const seed = async (c: SupabaseClient, table: string, row: Record<string, unknown>) => {
  const { data, error } = await c.from(table).insert(row).select("id").single();
  if (error) throw error;
  return (data as { id: string }).id;
};
const thread = (c: SupabaseClient, user_id: string, title: string, kind = "chat") =>
  seed(c, "coach_threads", { user_id, title, kind });
const message = (c: SupabaseClient, user_id: string, thread_id: string, seq: number, content: string, ai_call_id: string | null = null) =>
  seed(c, "coach_messages", { thread_id, user_id, role: "user", content, seq, ai_call_id });

run("coach thread management against the real database", () => {
  let cA: SupabaseClient; let cB: SupabaseClient; let admin: SupabaseClient; let uA = ""; let uB = "";
  beforeAll(async () => {
    const u = await createTestUsers();
    cA = u.a.client; uA = u.a.userId; cB = u.b.client; uB = u.b.userId; admin = u.admin;
    await resetUser(uA); await resetUser(uB);
  });
  afterAll(async () => { if (uA) await resetUser(uA); if (uB) await resetUser(uB); });
  const assertBlocked = async (op: (id: string) => Promise<unknown>, tag: string) => {
    await expect(op(await thread(admin, uA, `Plan-${tag}`, "plan"))).rejects.toMatchObject({ status: 404 });
    await expect(op(await thread(cB, uB, `B-${tag}`))).rejects.toMatchObject({ status: 404 });
  };
  it("clear deletes messages, nulls summary/last_message_at, and preserves ai_calls", async () => {
    const id = await thread(cA, uA, "Tofu notes");
    const callId = await seed(admin, "ai_calls", {
      purpose: "coach-turn", user_id: uA, provider: "gemini", model_id: "gemini-3.8-flash", sdk_version: "test" });
    await message(admin, uA, id, 1, "I had tofu for lunch", callId); await message(cA, uA, id, 2, "Sounds great!");
    const patch = await admin.from("coach_threads")
      .update({ summary: "s", last_message_at: new Date().toISOString() }).eq("id", id);
    expect(patch.error).toBeNull(); await clearChatThread(cA, uA, id);
    expect((await cA.from("coach_messages").select("id").eq("thread_id", id)).data).toEqual([]);
    expect((await cA.from("coach_threads").select("summary, last_message_at, title").eq("id", id).single()).data)
      .toMatchObject({ summary: null, last_message_at: null, title: "Tofu notes" });
    expect((await admin.from("ai_calls").select("id").eq("id", callId)).data).toHaveLength(1);
  });
  it("rename and delete affect owned chats only; plan and foreign chats 404", async () => {
    const r = await thread(cA, uA, "Original title");
    expect(await renameChatThread(cA, uA, r, "New title")).toMatchObject({ id: r, title: "New title", kind: "chat" });
    expect((await cA.from("coach_threads").select("title").eq("id", r).single()).data).toMatchObject({ title: "New title" });
    await assertBlocked((id) => renameChatThread(cA, uA, id, "Nope"), "rename");
    const d = await thread(cA, uA, "Deletable"); await deleteChatThread(cA, uA, d);
    const { data } = await cA.from("coach_threads").select("deleted_at").eq("id", d).single();
    expect((data as { deleted_at: string | null } | null)?.deleted_at).not.toBeNull();
    await assertBlocked((id) => deleteChatThread(cA, uA, id), "delete");
  });
  it("search finds title and message matches for the owner only", async () => {
    const mine = await thread(cA, uA, "Avocado toast ideas");
    await message(cA, uA, mine, 1, "I want avocado toast with chili flakes for brunch");
    const other = await thread(cA, uA, "Weekly groceries"); await message(cA, uA, other, 1, "Buy milk and bread");
    const foreign = await thread(cB, uB, "Avocado toast ideas"); await message(cB, uB, foreign, 1, "I want avocado toast too");
    const byId = new Map((await searchChatThreads(cA, uA, "avocado")).map((r) => [r.threadId, r]));
    expect(byId.get(mine)?.matches[0]?.snippet).toContain("avocado");
    expect([byId.has(other), byId.has(foreign)]).toEqual([false, false]);
  });
});
