import "./local-only";
import { describe, expect, it } from "vitest";
import { buildCoachContext, renderCoachContext } from "@/lib/server/coach-context";
import { fetchOwnedObject } from "@/lib/server/media";
import { registerCoachTools } from "@/lib/mcp/coach-tools";
import { registerExpenditureTools } from "@/lib/mcp/expenditure-tools";
import { registerHealthTools } from "@/lib/mcp/health-tools";
import { HAS_BRANCH, HAS_DB, accountSnapshot, adminClient, must, mustInsert, pair } from "./_admin-canary-helpers";
const CANARY = `canary-${crypto.randomUUID()}`, STEPS = 424_242, DATE = "2041-03-14";
const READS = ["get_body_data", "list_training_sessions", "get_workouts", "get_sleep", "get_dynamic_nutrition",
  "get_expenditure_status", "get_targets", "get_constraints", "list_coach_messages"];
const WRITES = ["set_constraints", "log_workout", "log_sleep"];
type Handler = (args: never) => Promise<{ content: { text: string }[] }>;
async function seedB(b: string): Promise<void> {
  const [foodId, refId, threadId, sourceId] = Array.from({ length: 4 }, () => crypto.randomUUID());
  const rows: [string, Record<string, unknown>][] = [
    ["user_foods", { id: foodId, user_id: b, name: `${CANARY} food`, kind: "custom" }],
    ["food_refs", { id: refId, kind: "user", user_food_id: foodId }],
    ["user_food_prefs", { user_id: b, food_ref_id: refId, status: "eats", note: CANARY }],
    ["recipes", { user_id: b, name: `${CANARY} recipe`, servings: 1 }],
    ["log_entries", { id: crypto.randomUUID(), user_id: b, title: CANARY, note: CANARY,
      eaten_at: `${DATE}T12:00:00Z`, tz: "UTC", local_date: DATE, slot: "meal-1", method: "text" }],
    ["coach_threads", { id: threadId, user_id: b, title: CANARY }],
    ["coach_messages", { thread_id: threadId, user_id: b, role: "user", seq: 1, content: CANARY }],
    ["health_sources", { id: sourceId, user_id: b, kind: "health_auto_export", device_label: CANARY }],
    ["health_samples", { user_id: b, source_id: sourceId, type: "step_count", value: STEPS, unit: "count",
      start_time: `${DATE}T12:00:00Z`, end_time: `${DATE}T12:00:00Z`, tz: "UTC" }],
  ];
  for (const [table, row] of rows) await mustInsert(table, row);
  await must(adminClient().from("constraint_profiles").delete().eq("user_id", b));
  await mustInsert("constraint_profiles", { user_id: b, notes: CANARY });
}
function mcpTools(userId: string): Map<string, Handler> {
  const tools = new Map<string, Handler>(), ctx = { userId, admin: adminClient() };
  const server = { registerTool: (name: string, _cfg: unknown, handler: Handler) => tools.set(name, handler) };
  registerHealthTools(server as never, ctx); registerExpenditureTools(server as never, ctx);
  registerCoachTools(server as never, ctx);
  return tools;
}
async function readAllTools(userId: string): Promise<string> {
  const tools = mcpTools(userId), range = { from: DATE, to: DATE };
  const args: Record<string, unknown> = { get_body_data: range, get_workouts: range, get_sleep: range,
    get_dynamic_nutrition: { date: DATE } };
  expect([...tools.keys()].sort()).toEqual([...READS, ...WRITES].sort());
  return (await Promise.all(READS.map(async (n) =>
    (await tools.get(n)!((args[n] ?? {}) as never)).content.map((c) => c.text).join("\n")))).join("\n");
}
describe.skipIf(!HAS_BRANCH || !HAS_DB)("admin-client entry points answer only for their account", () => {
  const c = pair({ purge: true, clients: true, setup: async ({ b }) => { await seedB(b.id); } });
  it("coach context: no canary of B's reaches A's prompt block", async () => {
    const clock = { now: `${DATE}T13:00:00Z`, tz: "UTC", date: DATE };
    const intent = { intent: "update_profile" as const, message: "" }, before = accountSnapshot(c.b.id);
    expect(renderCoachContext(await buildCoachContext(adminClient(), c.asB, c.b.id, clock, intent))).toContain(CANARY);
    expect(renderCoachContext(await buildCoachContext(adminClient(), c.asA, c.a.id, clock, intent))).not.toContain(CANARY);
    expect(accountSnapshot(c.b.id)).toEqual(before);
  });
  it("list_coach_messages: a chat that was deleted is not in it, and the others are", async () => {
    const list = mcpTools(c.a.id).get("list_coach_messages")!, read = async () => (await list({} as never)).content[0].text;
    const [kept, gone] = [crypto.randomUUID(), crypto.randomUUID()];
    for (const id of [kept, gone]) {
      await mustInsert("coach_threads", { id, user_id: c.a.id, title: "chat" });
      await mustInsert("coach_messages", { thread_id: id, user_id: c.a.id, role: "user", seq: 1, content: `words-${id}` });
    }
    expect(await read()).toContain(`words-${gone}`);
    await must(adminClient().from("coach_threads").update({ deleted_at: new Date().toISOString() }).eq("id", gone));
    const after = await read();
    expect(after).toContain(`words-${kept}`); expect(after).not.toContain(`words-${gone}`); expect(after).not.toContain("coach_threads");
  });
  it("MCP tools: no canary of B's in any read tool bound to A", async () => {
    const before = accountSnapshot(c.b.id), forB = await readAllTools(c.b.id), forA = await readAllTools(c.a.id);
    for (const needle of [CANARY, String(STEPS)]) { expect(forB).toContain(needle); expect(forA).not.toContain(needle); }
    expect(accountSnapshot(c.b.id)).toEqual(before);
  });
  it("MCP set_constraints bound to A writes A's profile and leaves every row of B's", async () => {
    const tools = mcpTools(c.a.id), before = accountSnapshot(c.b.id), note = `a-note-${crypto.randomUUID()}`;
    const cur = JSON.parse((await tools.get("get_constraints")!({} as never)).content[0].text) as { rev: number };
    expect((await tools.get("set_constraints")!({ baseRev: cur.rev, notes: note } as never)).content[0].text).toContain('"ok"');
    const own = await adminClient().from("constraint_profiles").select("notes").eq("user_id", c.a.id).single();
    expect([own.error, own.data?.notes]).toEqual([null, note]);
    expect(accountSnapshot(c.b.id)).toEqual(before);
  });
  it("media: A cannot fetch B's canary object through the server", async () => {
    const key = `${c.b.id}/${crypto.randomUUID()}.jpg`, path = `media/${key}`, bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const up = await adminClient().storage.from("media")
      .upload(key, new Blob([bytes], { type: "image/jpeg" }), { contentType: "image/jpeg" });
    expect(up.error).toBeNull();
    expect((await fetchOwnedObject(adminClient(), c.b.id, path)).bytes).toEqual(bytes);
    await expect(fetchOwnedObject(adminClient(), c.a.id, path)).rejects.toMatchObject({ status: 403 });
  });
});
