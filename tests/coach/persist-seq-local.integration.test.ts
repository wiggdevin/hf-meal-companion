// W018 + W035 local-stack Postgres/RLS proof for persist seq retry.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { persist, type MessageRow } from "@/lib/server/coach-threads";
import { adminClient, ensureUser, resetUser, userClient, type TestUser } from "@/tests/helpers/supabase";

function localStack(): boolean {
  try {
    const api = new URL(process.env.SUPABASE_TEST_URL ?? "");
    const db = new URL(process.env.SUPABASE_TEST_DB_URL ?? "");
    return [api.hostname, db.hostname].every((h) => h === "127.0.0.1" || h === "localhost")
      && api.port === "54321" && db.port === "54322";
  } catch { return false; }
}

describe.skipIf(!localStack())("persist seq retry on local stack (W018, W035)", () => {
  let a: TestUser;
  beforeAll(async () => { a = await ensureUser("a"); await resetUser(a.id); });
  afterAll(async () => { if (a) await resetUser(a.id); });

  it("removes landed question and saves pair after new last seq", async () => {
    const [session, admin, thread, q, r] = [await userClient(a), adminClient(), randomUUID(), randomUUID(), randomUUID()];
    expect((await session.from("coach_threads").insert({ id: thread, user_id: a.id, kind: "chat", title: "Seq race" })).error).toBeNull();
    expect((await admin.from("coach_messages").insert({ id: randomUUID(), thread_id: thread,
      user_id: a.id, role: "assistant", content: "Other", seq: 2 })).error).toBeNull();
    const row = (id: string, role: "user" | "assistant", seq: number): MessageRow => ({
      id, thread_id: thread, user_id: a.id, role, content: `Synthetic ${role}`, seq,
      tool_calls: role === "user" ? [] : { provenance: { ai: false, source: "app" } },
      policy_checks: [], deflected: false, model_id: null, ai_call_id: null });
    expect((await persist(session, thread, [row(q, "user", 1), row(r, "assistant", 2)], null, undefined, "chat", admin))
      .map((x) => [x.id, x.seq])).toEqual([[q, 3], [r, 4]]);
    const { data } = await admin.from("coach_messages").select("id, role, seq").eq("thread_id", thread).order("seq", { ascending: true });
    expect((data ?? []).map((x) => [x.seq, x.role])).toEqual([[2, "assistant"], [3, "user"], [4, "assistant"]]);
    expect((data ?? []).find((x) => x.id === q)?.seq).toBe(3);
  });
});
