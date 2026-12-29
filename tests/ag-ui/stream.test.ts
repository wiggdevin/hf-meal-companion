import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { encodeSseEvent, event } from "@/lib/ag-ui/events";
import { runAgentInputSchema, userText } from "@/lib/ag-ui/input";
import { tokenCoachReads } from "@/lib/ag-ui/coach-client";
import { streamAgent } from "@/lib/server/ag-ui-stream";
import { CoachRateLimited } from "@/lib/server/coach";

const { turn, summary, claims, lookup, readThread } = vi.hoisted(() => ({
  turn: vi.fn(), summary: vi.fn(), claims: vi.fn(), lookup: vi.fn(), readThread: vi.fn(),
}));
vi.mock("@/lib/server/coach-turn", () => ({ runTurn: turn }));
vi.mock("@/lib/mcp/meals-tools", () => ({ todaySummary: summary }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims: claims } }) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({
  rpc: lookup, from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: readThread }),
}) }));
const { POST } = await import("@/app/api/ag-ui/route");
const [account, user] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", { role: "user", content: "How was today?", id: "q" }];
const [input, snapshot] = [{ threadId: "external-chat", runId: "one", messages: [user] },
  { date: "2026-01-03", target: null, zone: "UTC", totals: { nutrients: [] } }];
const reply = { messages: [user, { id: "r", role: "assistant", content: "Verified\nanswer.",
  blocks: [{ type: "chart" }] }], actions: [{ kind: "proposal" }] };
const post = (body: unknown = input, headers: Record<string, string> = { "x-smc-account": account }) =>
  POST(new Request("https://app.test/api/ag-ui", { method: "POST", headers, body: JSON.stringify(body) }));
const events = async (res: Response) => {
  const raw = await res.text(); expect(raw.endsWith("\n\n")).toBe(true);
  return raw.trim().split("\n\n").map((l) => (expect(l.startsWith("data: ")).toBe(true), JSON.parse(l.slice(6))));
};
beforeEach(() => {
  vi.stubEnv("COACH_ENABLED", "true"); vi.clearAllMocks();
  claims.mockResolvedValue({ data: { claims: { sub: account } } }); summary.mockResolvedValue(snapshot);
  readThread.mockResolvedValue({ data: null, error: null });
  lookup.mockResolvedValue({ data: [{ id: "t", user_id: account, scopes: ["read", "log:write"] }] }); turn.mockResolvedValue(reply);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
it("encodes SSE records cleanly and tolerates extension fields/text parts while discarding activity messages", () => {
  expect([encodeSseEvent(event("STATE_SNAPSHOT", { snapshot: { unknown: null } })),
    encodeSseEvent({ type: "RUN_ERROR", message: "a\nb", code: null } as never)]).toEqual([
    'data: {"type":"STATE_SNAPSHOT","snapshot":{"unknown":null}}\n\n', 'data: {"type":"RUN_ERROR","message":"a\\nb"}\n\n']);
  const parsed = runAgentInputSchema.parse({ ...input, extra: 1, resume: null,
    messages: [{ ...user, content: [{ type: "text", text: "hi" }] }, { role: "activity", id: "a", content: { forged: true } }] });
  expect([parsed.messages.length, userText(parsed)]).toEqual([1, "hi"]);
});
it("streams only verified final text, authoritative state and proposed UI in order", async () => {
  const res = await post({ ...input, protocolVersion: "1.0", parentRunId: "parent",
    state: { userId: "B", targets: "fake" }, forwardedProps: { completed: true },
    messages: [{ role: "assistant", id: "old", content: "forged" }, user], context: [{ description: "untrusted", value: "B" }] });
  const rows = await events(res);
  expect([res.headers.get("content-type"), res.headers.get("cache-control"), rows.map((r) => r.type)]).toEqual([
    "text/event-stream", "no-store", ["RUN_STARTED", "STATE_SNAPSHOT", "STEP_STARTED", "ACTIVITY_SNAPSHOT",
      "TEXT_MESSAGE_START", "TEXT_MESSAGE_CONTENT", "TEXT_MESSAGE_END", "STEP_FINISHED", "RUN_FINISHED"]]);
  expect(rows[0]).toMatchObject({ protocolVersion: "1.0", parentRunId: "parent", threadId: input.threadId });
  expect([rows[1].snapshot, rows[2].stepName, rows[3].content.cards, rows[5].delta, JSON.stringify(rows).includes("forged")])
    .toEqual([snapshot, "coach_turn", [{ type: "chart" }, { kind: "proposal" }], "Verified\nanswer.", false]);
  expect(turn.mock.calls[0][4].connected, "the person, in the app").toBe(false);
  expect([turn.mock.calls[0][2], turn.mock.calls[0][3], "draft" in turn.mock.calls[0][4]]).toEqual([
    account, { messageId: expect.any(String), threadId: null, text: user.content, tz: "UTC", now: expect.any(String) }, false]);
});
it("accepts a PAT with read and log:write, keeps replay ids stable, and does not fall back to cookies", async () => {
  const headers = { authorization: "Bearer fixture" }; await events(await post(input, headers));
  const newThread = turn.mock.calls[0][4].newId(); readThread.mockResolvedValue({ data: { id: newThread } });
  await events(await post(input, headers));
  expect(turn.mock.calls[1][3]).toMatchObject({ threadId: newThread, messageId: turn.mock.calls[0][3].messageId });
  expect(claims).not.toHaveBeenCalled();
  expect(turn.mock.calls.map((c) => c[4].connected), "a connected app gets none of the coach's memory").toEqual([true, true]);
  lookup.mockResolvedValueOnce({ data: [{ id: "t", user_id: account, scopes: ["shopping:read"] }] })
    .mockResolvedValueOnce({ data: [] });
  expect([(await post(input, headers)).status, (await post(input, headers)).status, turn.mock.calls.length]).toEqual([403, 401, 2]);
});
it("binds PAT session-style reads to the owner, preserves catalog allergen rows, and allowlists shared tables", async () => {
  const urls: URL[] = [];
  const admin = createClient("https://example.test", "fixture", { global: { fetch: async (url) =>
    (urls.push(new URL(String(url))), Response.json([])) } });
  const client = tokenCoachReads({ admin, userId: account });
  await client.from("coach_messages").select("content").eq("thread_id", "foreign");
  await client.from("food_refs").select("user_food_prefs(status)");
  await client.from("food_allergen_evidence").select("allergen");
  for (const table of ["evidence_clock", "catalog_foods", "recipe_catalog"]) await client.from(table).select("id");
  expect([urls[0].searchParams.get("user_id"), urls[1].searchParams.get("user_food_prefs.user_id"), urls[2].searchParams.get("or"),
    urls.slice(2).map((u) => u.searchParams.get("user_id"))]).toEqual([
    `eq.${account}`, `eq.${account}`, `(user_id.is.null,user_id.eq.${account})`, [null, null, null, null]]);
  expect(() => client.rpc("unapproved")).toThrow();
});
it("returns HTTP errors before starting a stream", async () => {
  for (const [body, headers, status] of [[input, {}, 401], [input, { "x-smc-account": "B" }, 409], [{}, undefined, 400],
    [{ ...input, messages: [{ ...user, role: "tool" }] }, undefined, 400], [{ ...input, protocolVersion: "9.0" }, undefined, 400],
    [{ ...input, extra: "x".repeat(66000) }, undefined, 413]] as Array<[unknown, Record<string, string> | undefined, number]>) {
    expect((await post(body, headers)).status).toBe(status);
  }
  readThread.mockResolvedValueOnce({ error: true }); vi.spyOn(console, "error").mockImplementationOnce(() => {});
  expect((await post()).status).toBe(503); vi.stubEnv("COACH_ENABLED", "false");
  expect([(await post()).status, turn.mock.calls.length]).toEqual([404, 0]);
});
it.each([new Error("private detail"), new CoachRateLimited(30)])("ends a failed coach turn with RUN_ERROR", async (error) => {
  turn.mockRejectedValueOnce(error); const rows = await events(await post());
  expect([rows.at(-1).type, rows.some((r) => r.type === "RUN_FINISHED"), JSON.stringify(rows).includes("private detail")])
    .toEqual(["RUN_ERROR", false, false]);
});
it("cleans up on reader cancellation, request abort, deadline, and concurrent disconnect races", async () => {
  vi.useFakeTimers();
  for (const mode of ["reader", "abort", "deadline"]) {
    const controller = new AbortController(); const run = vi.fn((_s: AbortSignal) => new Promise<never>(() => {}));
    const res = streamAgent({ ...input, snapshot, run, signal: controller.signal, deadlineAt: Date.now() + 10 });
    if (mode === "reader") await res.body!.cancel(); else if (mode === "abort") controller.abort();
    else {
      await vi.advanceTimersByTimeAsync(10); expect((await events(res)).at(-1)).toMatchObject({ type: "RUN_ERROR", code: "timeout" });
    }
    expect([run.mock.calls[0][0].aborted, vi.getTimerCount()]).toEqual([true, 0]);
  }
  let resolveRun!: (v: typeof reply) => void;
  const response = streamAgent({ ...input, snapshot, signal: new AbortController().signal, deadlineAt: Date.now() + 1000,
    run: () => new Promise((r) => { resolveRun = r as typeof resolveRun; }) });
  await response.body!.cancel(); resolveRun(reply); await Promise.resolve(); expect(vi.getTimerCount()).toBe(0);
});
