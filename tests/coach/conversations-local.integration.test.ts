/** Local-only real Postgres/RLS proof; never points at a hosted branch or a real account. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recallSavedMessages } from "@/lib/server/coach-history-recall";
import { adminClient, ensureUser, resetUser, userClient, type TestUser } from "@/tests/helpers/supabase";

const localStack = () => {
  try {
    const [api, db] = [new URL(process.env.SUPABASE_TEST_URL ?? ""), new URL(process.env.SUPABASE_TEST_DB_URL ?? "")];
    return [api.hostname, db.hostname].every((h) => h === "127.0.0.1" || h === "localhost")
      && api.port === "54321" && db.port === "54322";
  } catch { return false; }
};
const insThread = (c: Awaited<ReturnType<typeof userClient>>, user_id: string, kind: "chat" | "plan", title: string) =>
  c.from("coach_threads").insert({ user_id, kind, title });

describe.skipIf(!localStack())("saved Coach chats in existing local Supabase", () => {
  let a: TestUser; let b: TestUser;
  beforeAll(async () => { [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await Promise.all([resetUser(a.id), resetUser(b.id)]); });
  afterAll(async () => { await Promise.all([a && resetUser(a.id), b && resetUser(b.id)]); });

  it("caps concurrent chat inserts at 8 without deleting transcripts", async () => {
    const c = await userClient(a);
    const writes = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      insThread(c, a.id, "chat", `Synthetic conversation ${i}`).select("id").single()));
    expect(writes.filter((w) => !w.error)).toHaveLength(8);
    expect(writes.filter((w) => w.error).every((w) => w.error?.message.includes("coach_chat_limit"))).toBe(true);
    const { data: chats } = await c.from("coach_threads").select("id").eq("kind", "chat").is("deleted_at", null);
    expect(chats).toHaveLength(8);
    const first = writes.find((w) => w.data)?.data?.id as string;
    const msg = { user_id: a.id, thread_id: first, role: "user", content: "My breakfast includes tofu", seq: 1 };
    expect((await c.from("coach_messages").insert(msg)).error).toBeNull();
    expect((await insThread(c, a.id, "chat", "Ninth")).error?.message).toContain("coach_chat_limit");
    const { data: transcript } = await c.from("coach_messages").select("content").eq("thread_id", first);
    expect(transcript?.map((r) => r.content)).toEqual(["My breakfast includes tofu"]);
  });

  it("keeps plan threads outside the cap and denies direct client plan forgery", async () => {
    const c = await userClient(a);
    expect((await insThread(c, a.id, "plan", "Forged plan")).error).not.toBeNull();
    const created = await insThread(adminClient(), a.id, "plan", "Synthetic Plan sheet").select("id").single();
    expect(created.error).toBeNull();
    const { data: plans } = await c.from("coach_threads").select("id").eq("kind", "plan");
    expect(plans?.map((r) => r.id)).toContain(created.data!.id);
  });

  it("searches an old message in the same account and refuses another account", async () => {
    const [aC, bC] = await Promise.all([userClient(a), userClient(b)]);
    const { data: source } = await aC.from("coach_threads").select("id")
      .eq("kind", "chat").order("created_at", { ascending: true }).limit(1).single();
    expect(source?.id).toBeTruthy();
    const rows = Array.from({ length: 130 }, (_, i) => ({ user_id: a.id, thread_id: source!.id, role: "user", seq: i + 2,
      content: i === 0 ? "I prefer tempeh at breakfast" : `Synthetic note ${i + 2}` }));
    expect((await adminClient().from("coach_messages").insert(rows)).error).toBeNull();
    const found = await recallSavedMessages(aC, a.id, source!.id, "What did I say about tempeh?");
    expect(found.sources[0]).toMatchObject({ seq: 2, content: "I prefer tempeh at breakfast" });
    await expect(recallSavedMessages(bC, b.id, source!.id, "tempeh")).rejects.toMatchObject({ status: 404 });
  });
});
