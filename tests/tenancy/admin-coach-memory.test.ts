import "./local-only";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, mustInsert, resetRateLimits, rowsOf } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET, POST } from "@/app/api/coach/memory/route";
describe.skipIf(!LOCAL_READY)("the coach's memory (canary)", () => {
  const id = crypto.randomUUID(), canary = `Canary ${id.slice(0, 8)}`;
  const c = localPair("coach-memory", routeAdmin, async ({ admin, a, b }) => {
    for (const [who, body] of [[a, "Trains at noon"], [b, canary]] as const) await mustInsert("coach_memories", { user_id: who.id, id, topic: "life", body, basis: "said" }, admin);
    await mustInsert("coach_memory_settings", { user_id: b.id, learning: true }, admin);
  });
  const PATH = "/api/coach/memory", held = () => Promise.all(["coach_memories", "coach_memory_settings"].map((t) => rowsOf(t, c.b.id, "*", c.admin)));
  const change = async (body: unknown) => { resetRateLimits(); const res = await POST(authReq(c.a, PATH, { method: "POST", body })); return [res.status, await res.json()]; };
  it("every change by A, on an id that B has too, leaves B's rows as they were", async () => {
    const before = await held(), added = crypto.randomUUID();
    expect(await change({ op: "edit", id, rev: 1, text: "Trains at 6 am" })).toMatchObject([200, { status: "kept", memory: { learning: true, facts: [{ id, text: "Trains at 6 am", basis: "typed", rev: 2 }] } }]);
    expect(await change({ op: "add", id: added, text: "Lives in Leeds" })).toMatchObject([200, { status: "kept", memory: { facts: [{ text: "Lives in Leeds" }, { text: "Trains at 6 am" }] } }]);
    expect(await change({ op: "remove", id, rev: 1 })).toMatchObject([200, { status: "changed" }]);
    expect(await change({ op: "remove", id, rev: 2 })).toMatchObject([200, { status: "kept", memory: { facts: [{ text: "Lives in Leeds" }] } }]);
    expect(await change({ op: "pattern", id, key: "train-days:1", keep: true })).toMatchObject([200, { status: "kept", memory: { facts: expect.arrayContaining([expect.objectContaining({ text: "Usually trains on Mondays", basis: "pattern" })]) } }]);
    expect(await change({ op: "pattern", id: crypto.randomUUID(), key: "skips:lunch:5", keep: false })).toMatchObject([200, { status: "kept" }]);
    expect(await change({ op: "learning", on: false })).toMatchObject([200, { memory: { learning: false } }]);
    expect(await change({ op: "clear" })).toMatchObject([200, { memory: { facts: [] } }]);
    expect(await held()).toEqual(before);
    const seen = await (await GET(authReq(c.a, PATH))).text(); expect(seen).not.toContain(canary);
  });
  it("A's session client reads only A's rows and writes none", async () => {
    expect((await c.a.client.from("coach_memories").select("body").eq("user_id", c.b.id)).data).toEqual([]);
    expect((await c.a.client.from("coach_memories").insert({ user_id: c.a.id, id: crypto.randomUUID(), topic: "life", body: "direct", basis: "said" })).error?.code).toBe("42501");
    expect((await c.a.client.rpc("coach_memory_write", { p_user_id: c.b.id, p_ops: [{ op: "remove", id }] })).error).not.toBeNull();
    expect(await rowsOf("coach_memories", c.b.id, "*", c.admin)).toHaveLength(1);
  });
});
