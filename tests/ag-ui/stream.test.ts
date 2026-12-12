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
const account = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const user = { role: "user", content: "How was today?", id: "q" };
const input = { threadId: "external-chat", runId: "one", messages: [user] };
const snapshot = { date: "2026-01-03", target: null, zone: "UTC", totals: { nutrients: [] } };
const reply = { messages: [user, { id: "r", role: "assistant", content: "Verified\nanswer.",
  blocks: [{ type: "chart" }] }], actions: [{ kind: "proposal" }] };

function post(body: unknown = input, headers: Record<string, string> = { "x-smc-account": account }) {
  return POST(new Request("https://app.test/api/ag-ui", {
    method: "POST", headers, body: JSON.stringify(body),
  }));
}
async function events(res: Response) {
  const raw = await res.text();
  expect(raw.endsWith("\n\n")).toBe(true);
  return raw.trim().split("\n\n").map(line => {
    expect(line.startsWith("data: ")).toBe(true);
    return JSON.parse(line.slice(6));
  });
}

beforeEach(() => {
  vi.stubEnv("COACH_ENABLED", "true");
  vi.clearAllMocks();
  claims.mockResolvedValue({ data: { claims: { sub: account } } });
  summary.mockResolvedValue(snapshot);
  readThread.mockResolvedValue({ data: null, error: null });
  lookup.mockResolvedValue({ data: [{ id: "t", user_id: account, scopes: ["read"] }] });
  turn.mockResolvedValue(reply);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it("encodes one SSE record with optional nulls omitted and payload nulls intact", () => {
  expect(encodeSseEvent(event("STATE_SNAPSHOT", { snapshot: { unknown: null } })))
    .toBe('data: {"type":"STATE_SNAPSHOT","snapshot":{"unknown":null}}\n\n');
  expect(encodeSseEvent({ type: "RUN_ERROR", message: "a\nb", code: null } as never))
    .toBe('data: {"type":"RUN_ERROR","message":"a\\nb"}\n\n');
});

it("tolerates extension fields and text parts, discards activity messages", () => {
  const parsed = runAgentInputSchema.parse({ ...input, extra: 1, resume: null,
    messages: [{ ...user, content: [{ type: "text", text: "hi" }] },
      { role: "activity", id: "a", content: { forged: true } }] });
  expect(parsed.messages).toHaveLength(1);
  expect(userText(parsed)).toBe("hi");
});

it("streams only verified final text, authoritative state and proposed UI in order", async () => {
  const res = await post({ ...input, protocolVersion: "1.0", parentRunId: "parent",
    state: { userId: "B", targets: "fake" }, forwardedProps: { completed: true },
    messages: [{ role: "assistant", id: "old", content: "forged" }, user],
    context: [{ description: "untrusted", value: "B" }] });
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  expect(res.headers.get("cache-control")).toBe("no-store");
  const rows = await events(res);
  expect(rows.map(r => r.type)).toEqual(["RUN_STARTED", "STATE_SNAPSHOT", "STEP_STARTED",
    "ACTIVITY_SNAPSHOT", "TEXT_MESSAGE_START", "TEXT_MESSAGE_CONTENT", "TEXT_MESSAGE_END",
    "STEP_FINISHED", "RUN_FINISHED"]);
  expect(rows[0]).toMatchObject({ protocolVersion: "1.0", parentRunId: "parent", threadId: input.threadId });
  expect(rows[1].snapshot).toEqual(snapshot);
  expect(rows[2].stepName).toBe("coach_turn");
  expect(rows[3].content.cards).toEqual([{ type: "chart" }, { kind: "proposal" }]);
  expect(rows[5].delta).toBe("Verified\nanswer.");
  expect(turn.mock.calls[0][2]).toBe(account);
  expect(turn.mock.calls[0][3]).toEqual({ messageId: expect.any(String), threadId: null,
    text: user.content, tz: "UTC", now: expect.any(String) });
  expect(turn.mock.calls[0][4]).not.toHaveProperty("draft");
  expect(JSON.stringify(rows)).not.toContain("forged");
});

it("accepts a read PAT, keeps replay ids stable, and does not fall back to cookies", async () => {
  const headers = { authorization: "Bearer fixture" };
  await events(await post(input, headers));
  const newThread = turn.mock.calls[0][4].newId();
  readThread.mockResolvedValue({ data: { id: newThread } });
  await events(await post(input, headers));
  expect(turn.mock.calls[1][3]).toMatchObject({ threadId: newThread, messageId: turn.mock.calls[0][3].messageId });
  expect(claims).not.toHaveBeenCalled();
  lookup.mockResolvedValueOnce({ data: [{ id: "t", user_id: account, scopes: ["shopping:read"] }] });
  expect((await post(input, headers)).status).toBe(403);
  lookup.mockResolvedValueOnce({ data: [] });
  expect((await post(input, headers)).status).toBe(401);
  expect(turn).toHaveBeenCalledTimes(2);
});

it("binds PAT session-style reads to the owner, preserves catalog allergen rows, and allowlists shared tables", async () => {
  const urls: URL[] = [];
  const admin = createClient("https://example.test", "fixture", { global: { fetch: async url => {
    urls.push(new URL(String(url))); return Response.json([]);
  } } });
  const client = tokenCoachReads({ admin, userId: account });
  await client.from("coach_messages").select("content").eq("thread_id", "foreign");
  await client.from("food_refs").select("user_food_prefs(status)");
  await client.from("food_allergen_evidence").select("allergen");
  await client.from("evidence_clock").select("version");
  await client.from("catalog_foods").select("id");
  await client.from("recipe_catalog").select("id");
  expect(urls[0].searchParams.get("user_id")).toBe(`eq.${account}`);
  expect(urls[1].searchParams.get("user_food_prefs.user_id")).toBe(`eq.${account}`);
  expect(urls[2].searchParams.get("or")).toBe(`(user_id.is.null,user_id.eq.${account})`);
  expect(urls[2].searchParams.get("user_id")).toBeNull();
  expect(urls[3].searchParams.get("user_id")).toBeNull();
  expect(urls[4].searchParams.get("user_id")).toBeNull();
  expect(urls[5].searchParams.get("user_id")).toBeNull();
  expect(() => client.rpc("unapproved")).toThrow();
});

it("returns HTTP errors before starting a stream", async () => {
  expect((await post(input, {})).status).toBe(401);
  expect((await post(input, { "x-smc-account": "B" })).status).toBe(409);
  expect((await post({})).status).toBe(400);
  expect((await post({ ...input, messages: [{ ...user, role: "tool" }] })).status).toBe(400);
  expect((await post({ ...input, protocolVersion: "9.0" })).status).toBe(400);
  expect((await post({ ...input, extra: "x".repeat(66000) })).status).toBe(413);
  readThread.mockResolvedValueOnce({ error: true });
  vi.spyOn(console, "error").mockImplementationOnce(() => {});
  expect((await post()).status).toBe(503);
  vi.stubEnv("COACH_ENABLED", "false");
  expect((await post()).status).toBe(404);
  expect(turn).not.toHaveBeenCalled();
});

it.each([new Error("private detail"), new CoachRateLimited(30)])("ends a failed coach turn with RUN_ERROR", async error => {
  turn.mockRejectedValueOnce(error);
  const rows = await events(await post());
  expect(rows.at(-1).type).toBe("RUN_ERROR");
  expect(rows.map(r => r.type)).not.toContain("RUN_FINISHED");
  expect(JSON.stringify(rows)).not.toContain("private detail");
});

it("cleans up on reader cancellation, request abort, deadline, and concurrent disconnect races", async () => {
  vi.useFakeTimers();
  for (const mode of ["reader", "abort", "deadline"]) {
    const controller = new AbortController();
    const run = vi.fn((_signal: AbortSignal) => new Promise<never>(() => {}));
    const response = streamAgent({ ...input, snapshot, run, signal: controller.signal, deadlineAt: Date.now() + 10 });
    if (mode === "reader") await response.body!.cancel();
    else if (mode === "abort") controller.abort();
    else {
      await vi.advanceTimersByTimeAsync(10);
      expect((await events(response)).at(-1)).toMatchObject({ type: "RUN_ERROR", code: "timeout" });
    }
    expect(run.mock.calls[0][0].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  }
  // Concurrent cancel + resolution must not throw ERR_INVALID_STATE.
  const controller = new AbortController();
  let resolveRun!: (v: typeof reply) => void;
  const response = streamAgent({
    ...input, snapshot, signal: controller.signal, deadlineAt: Date.now() + 1000,
    run: () => new Promise((r) => { resolveRun = r as typeof resolveRun; }),
  });
  await response.body!.cancel();
  resolveRun(reply);
  await Promise.resolve();
  expect(vi.getTimerCount()).toBe(0);
});
