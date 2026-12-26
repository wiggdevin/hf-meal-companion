import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildHistory } from "@/lib/coach/history";
import { askSource, withSource } from "@/lib/coach/source";
import { seqCeiling } from "@/lib/coach/thread-paging";
import {
  ThreadsError, ThreadsUnavailable, cleanTitle, clearThreadMessages, countUnreadThreads, deleteThread,
  renameThread, searchThreads,
} from "@/lib/coach/threads-client";
import type { LogDraftBlockV1 } from "@/lib/coach/ui-blocks";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { HttpError } from "@/lib/server/auth";
import {
  assertChatCapacity, persist, resolveThread, searchChatThreads, storedTurn, threadHistory, type MessageRow,
} from "@/lib/server/coach-threads";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { makeFakeSupabase, routeParams, type Db, type Row } from "./_w4c3_undo_thread_harness";
import { makeFakeSupabase as columnDb } from "@/tests/server/_helpers";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));

const { requireUser } = await import("@/lib/server/auth");
const { DELETE: delRoute, GET: getRoute, PATCH: patchRoute } = await import("@/app/api/coach/threads/[id]/route");
const { DELETE: clearRoute } = await import("@/app/api/coach/threads/[id]/messages/route");
const { GET: listRoute } = await import("@/app/api/coach/threads/route");
const { GET: unreadRoute } = await import("@/app/api/coach/threads/unread/route");

const [OWN_CHAT, OWN_PLAN, FOREIGN_CHAT] = [1, 2, 3].map((n) => `3f1b1a2c-0000-4000-8000-00000000000${n}`);
const [WEEKLY, FOREIGN_WEEKLY, DELETED_WEEKLY] = [4, 5, 6].map((n) => `3f1b1a2c-0000-4000-8000-00000000000${n}`);
const [MSG_1, MSG_2] = ["3f1b1a2c-0000-4000-8000-000000000011", "3f1b1a2c-0000-4000-8000-000000000012"];
const DELIVERED = "2026-10-12T00:30:00.000Z";
const asUser = (userId: string, client: unknown) =>
  vi.mocked(requireUser).mockResolvedValue({ userId, client: client as never });
const unauth = () => vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized", "Sign in."));
const readRows = async (client: unknown, table: string, col: string, id: string) =>
  (await (client as { from: (t: string) => { select: () => { eq: (c: string, v: string) => Promise<{ data: Row[] }> } } })
    .from(table).select().eq(col, id)).data;

const mkThread = (id: string, user_id: string, kind: string, title: string, over: Row = {}): Row => ({
  id, user_id, kind, title, last_message_at: "2026-10-01T12:00:00Z", deleted_at: null, summary: null, unread_at: null, ...over,
});
const baseSeed = (): Db => ({
  coach_threads: [
    mkThread(OWN_CHAT, "u1", "chat", "Tofu plans", { summary: "a running summary" }),
    mkThread(OWN_PLAN, "u1", "plan", "Plan sheet", { last_message_at: "2026-10-01T10:00:00Z" }),
    mkThread(FOREIGN_CHAT, "u2", "chat", "Someone else's chat", { last_message_at: "2026-10-01T09:00:00Z" }),
  ],
  coach_messages: [
    { id: MSG_1, thread_id: OWN_CHAT, user_id: "u1", role: "user", content: "I really enjoy tofu for breakfast",
      seq: 1, created_at: "2026-10-01T12:00:00Z" },
    { id: MSG_2, thread_id: OWN_PLAN, user_id: "u1", role: "user", content: "tofu stir fry for dinner",
      seq: 1, created_at: "2026-10-01T10:00:00Z" },
  ],
});
const reviewDb = (unreadAt: string | null = DELIVERED): Db => ({
  coach_threads: [
    mkThread(OWN_CHAT, "u1", "chat", "Tofu plans"),
    mkThread(OWN_PLAN, "u1", "plan", "Plan sheet", { last_message_at: null }),
    mkThread(WEEKLY, "u1", "weekly_review", "Weekly review", { last_message_at: DELIVERED, unread_at: unreadAt, summary: "s" }),
    mkThread(DELETED_WEEKLY, "u1", "weekly_review", "Weekly review",
      { last_message_at: DELIVERED, deleted_at: DELIVERED, unread_at: DELIVERED }),
    mkThread(FOREIGN_WEEKLY, "u2", "weekly_review", "Weekly review", { last_message_at: DELIVERED, unread_at: DELIVERED }),
  ],
  coach_messages: [{ id: MSG_1, thread_id: WEEKLY, user_id: "u1", role: "assistant",
    content: "Based on your logged week, logging was the strongest pattern.", seq: 1,
    created_at: DELIVERED, tool_calls: [], review_week: "2026-10-05" }],
});
const delReq = (id: string) => new Request(`https://app.test/api/coach/threads/${id}`, { method: "DELETE" });
const clrReq = (id: string) => new Request(`https://app.test/api/coach/threads/${id}/messages`, { method: "DELETE" });
const patchReq = (id: string, body: unknown) => new Request(`https://app.test/api/coach/threads/${id}`,
  { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const qReq = (q?: string) => new Request(`https://app.test/api/coach/threads${q !== undefined ? `?q=${encodeURIComponent(q)}` : ""}`);
const openReq = (id: string, qs = "") => getRoute(new Request(`https://app.test/api/coach/threads/${id}${qs}`), routeParams(id));
const unreadReq = () => new Request("https://app.test/api/coach/threads/unread");

describe("thread management routes", () => {
  beforeEach(() => { resetRateLimits(); vi.stubEnv("COACH_ENABLED", "1"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  it("DELETE, clear, PATCH work on owned chats; enforce plan/foreign 404 and signed-out 401", async () => {
    const client = makeFakeSupabase(baseSeed()); asUser("u1", client);
    const patched = await patchRoute(patchReq(OWN_CHAT, { title: "New title" }), routeParams(OWN_CHAT));
    expect([patched.status, await patched.json()])
      .toEqual([200, expect.objectContaining({ id: OWN_CHAT, title: "New title", kind: "chat" })]);
    expect([(await patchRoute(patchReq(OWN_CHAT, { title: "" }), routeParams(OWN_CHAT))).status,
      (await patchRoute(patchReq(OWN_CHAT, { title: "x".repeat(81) }), routeParams(OWN_CHAT))).status]).toEqual([400, 400]);
    expect((await clearRoute(clrReq(OWN_CHAT), routeParams(OWN_CHAT))).status).toBe(204);
    expect((await readRows(client, "coach_threads", "id", OWN_CHAT))[0])
      .toMatchObject({ title: "New title", summary: null, last_message_at: null });
    expect(await readRows(client, "coach_messages", "thread_id", OWN_CHAT)).toHaveLength(0);
    const del = await delRoute(delReq(OWN_CHAT), routeParams(OWN_CHAT));
    expect([del.status, await del.json()]).toEqual([200, { ok: true }]);
    for (const call of [
      (id: string) => delRoute(delReq(id), routeParams(id)),
      (id: string) => clearRoute(clrReq(id), routeParams(id)),
      (id: string) => patchRoute(patchReq(id, { title: "Nope" }), routeParams(id)),
    ]) {
      asUser("u1", makeFakeSupabase(baseSeed()));
      expect([(await call(OWN_PLAN)).status, (await call(FOREIGN_CHAT)).status]).toEqual([404, 404]);
      unauth(); expect((await call(OWN_CHAT)).status).toBe(401);
    }
  });
  it("searches active owned chats, handles title-only, validates query length, and lists without q", async () => {
    asUser("u1", makeFakeSupabase(baseSeed()));
    const { results } = await (await listRoute(qReq("tofu"))).json() as
      { results: { threadId: string; matches: { messageId: string }[] }[] };
    expect([results.length, results[0].threadId, results[0].matches[0]?.messageId]).toEqual([1, OWN_CHAT, MSG_1]);
    const tOnly = await (await listRoute(qReq("Tofu plans"))).json() as { results: { threadId: string; matches: unknown[] }[] };
    expect(tOnly.results.find((r) => r.threadId === OWN_CHAT)?.matches).toEqual([]);
    expect([(await listRoute(qReq("ab"))).status, (await listRoute(qReq("x".repeat(101)))).status]).toEqual([400, 400]);
    expect(((await (await listRoute(qReq())).json()) as { id: string }[]).map((r) => r.id)).toEqual([OWN_CHAT, OWN_PLAN]);
  });
  it("tracks weekly-review unread across list/open/paging/accounts and GET /threads/unread", async () => {
    const listed = async () => (await (await listRoute(qReq())).json()) as { id: string; unread: boolean }[];
    const count = async () => {
      const r = await unreadRoute(unreadReq()); expect(r.status).toBe(200);
      return ((await r.json()) as { unread: number }).unread;
    };
    const client = makeFakeSupabase(reviewDb()); asUser("u1", client);
    expect(Object.fromEntries((await listed()).map((r) => [r.id, r.unread])))
      .toEqual({ [WEEKLY]: true, [OWN_CHAT]: false, [OWN_PLAN]: false });
    expect([await count(), (await openReq(WEEKLY, "?before=5&limit=20")).status]).toEqual([1, 200]);
    expect([(await listed()).find((r) => r.id === WEEKLY)?.unread, (await openReq(FOREIGN_WEEKLY)).status]).toEqual([true, 404]);
    asUser("u3", client); expect(await count()).toBe(0);
    asUser("u1", client); const opened = await openReq(WEEKLY, "?limit=50");
    expect(opened.status).toBe(200);
    expect(((await opened.json()) as { thread: Row }).thread).not.toHaveProperty("unread_at");
    expect([(await listed()).find((r) => r.id === WEEKLY)?.unread, await count()]).toEqual([false, 0]);
    asUser("u2", client);
    expect([(await listed()).map((r) => [r.id, r.unread]), await count()]).toEqual([[[FOREIGN_WEEKLY, true]], 1]);
    resetRateLimits(); asUser("u1", makeFakeSupabase(reviewDb()));
    for (let i = 0; i < 60; i += 1) expect((await unreadRoute(unreadReq())).status).toBe(200);
    expect((await unreadRoute(unreadReq())).status).toBe(429);
    resetRateLimits(); asUser("u1", makeFakeSupabase({}, { failing: new Set(["coach_threads"]) }));
    expect((await unreadRoute(unreadReq())).status).toBe(500);
    unauth(); expect((await unreadRoute(unreadReq())).status).toBe(401);
    vi.stubEnv("COACH_ENABLED", "0"); expect((await unreadRoute(unreadReq())).status).toBe(404);
  });
  it("manages weekly-review thread like a chat while 404ing plan and foreign threads", async () => {
    const client = makeFakeSupabase(reviewDb()); asUser("u1", client);
    expect(await (await patchRoute(patchReq(WEEKLY, { title: "Sunday notes" }), routeParams(WEEKLY))).json())
      .toMatchObject({ id: WEEKLY, title: "Sunday notes", kind: "weekly_review" });
    expect((await clearRoute(clrReq(WEEKLY), routeParams(WEEKLY))).status).toBe(204);
    expect((await readRows(client, "coach_threads", "id", WEEKLY))[0])
      .toMatchObject({ title: "Sunday notes", summary: null, last_message_at: null, unread_at: null });
    expect(await readRows(client, "coach_messages", "thread_id", WEEKLY)).toHaveLength(0);
    expect((await delRoute(delReq(WEEKLY), routeParams(WEEKLY))).status).toBe(200);
    expect((await readRows(client, "coach_threads", "id", WEEKLY))[0].deleted_at).toEqual(expect.any(String));
    const fresh = makeFakeSupabase(reviewDb());
    for (const [uid, id] of [["u1", OWN_PLAN], ["u2", WEEKLY]] as const) {
      asUser(uid, fresh);
      for (const call of [patchRoute(patchReq(id, { title: "x" }), routeParams(id)),
        clearRoute(clrReq(id), routeParams(id)), delRoute(delReq(id), routeParams(id))])
        expect((await call).status).toBe(404);
    }
  });
  it.each<[string, string | null, boolean, string, boolean]>([
    ["cleared", DELIVERED, false, "", true], ["nothing to clear", null, false, "", true],
    ["older page", DELIVERED, true, "?before=5", true], ["write failure", DELIVERED, true, "", false],
  ])("GET /threads/[id] cleared=%s", async (_l, unreadAt, failUpdate, qs, expected) => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    asUser("u1", makeFakeSupabase(reviewDb(unreadAt), failUpdate ? { failUpdate: new Set(["coach_threads"]) } : {}));
    const body = await (await openReq(WEEKLY, qs)).json() as { cleared: boolean; messages?: unknown[] };
    expect(body.cleared).toBe(expected); if (!expected) expect(body).toHaveProperty("messages");
    spy.mockRestore();
  });
});
describe("saved chat cap, seqCeiling, pending draft, and searchChatThreads", () => {
  const rows: MessageRow[] = [{ id: "m1", thread_id: OWN_CHAT, user_id: "u1", role: "user", content: "hi",
    seq: 1, tool_calls: [], policy_checks: [], deflected: false, model_id: null, ai_call_id: null }];
  const model = { provider: "gemini" as const, modelId: "" };
  const INT4_MAX = 2_147_483_647;
  it("enforces chat capacity, atomic cap RPC mapping, plan persistence, and kind guards", async () => {
    const filters: Row = {};
    const chain = { select: () => chain, eq: (k: string, v: unknown) => { filters[k] = v; return chain; },
      is: (k: string, v: unknown) => { filters[k] = v; return chain; },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ count: 9, error: null }).then(res) };
    await expect(assertChatCapacity({ from: () => chain } as never, "u1")).rejects.toMatchObject({ status: 409, code: "chat_limit" });
    expect(filters).toEqual({ user_id: "u1", kind: "chat", deleted_at: null });
    const calls: { fn: string; args: Row }[] = [];
    const mkAdmin = (error: unknown, data: unknown) =>
      ({ rpc: async (fn: string, args: Row) => { calls.push({ fn, args }); return { data, error }; } }) as never;
    await expect(persist({} as never, OWN_CHAT, rows, "hi", undefined, "chat",
      mkAdmin({ code: "P0001", message: "coach_chat_limit" }, null))).rejects.toMatchObject({ status: 409, code: "chat_limit" });
    expect(calls.map((c) => c.fn)).toEqual(["coach_save_turn"]); calls.length = 0;
    await persist({} as never, OWN_CHAT, rows, "Meal ideas", null, "plan", mkAdmin(null, [{ id: "m1", seq: 1 }]));
    expect(calls).toEqual([{ fn: "coach_save_turn", args: { p_user_id: "u1", p_thread_id: OWN_CHAT,
      p_kind: "plan", p_new_title: "Meal ideas", p_rows: rows, p_summary: null } }]);
    const turnDb = (kind: string | null, role: "user" | "assistant" = "user") => makeFakeSupabase({
      coach_threads: kind ? [{ id: OWN_CHAT, user_id: "u1", kind, deleted_at: null }] : [],
      coach_messages: [{ id: "m1", thread_id: OWN_CHAT, user_id: "u1", role, content: "why?", seq: 2, tool_calls: [] },
        { id: "m2", thread_id: OWN_CHAT, user_id: "u1", role: "assistant", content: "Because…", seq: 3, tool_calls: [] }],
    });
    const plan = turnDb("plan");
    await expect(resolveThread(plan, "u1", OWN_CHAT, () => "new", "chat")).rejects.toMatchObject({ status: 404 });
    await expect(resolveThread(plan, "u1", OWN_CHAT, () => "new", "plan")).resolves.toBe(OWN_CHAT);
    for (const src of [plan, turnDb(null), turnDb("chat", "assistant")])
      await expect(storedTurn(src, src, "u1", "m1", model, { threadId: null, kind: "chat" })).rejects.toMatchObject({ status: 404 });
    await expect(storedTurn(turnDb("chat"), turnDb("chat"), "u1", "m1", model,
      { threadId: "3f1b1a2c-0000-4000-8000-000000000099", kind: "chat" })).rejects.toMatchObject({ status: 404 });
    const weekly = turnDb("weekly_review");
    expect([await resolveThread(weekly, "u1", OWN_CHAT, () => "new", "chat"),
      await resolveThread(weekly, "u1", OWN_CHAT, () => "new")]).toEqual([OWN_CHAT, OWN_CHAT]);
    await expect(resolveThread(weekly, "u1", OWN_CHAT, () => "new", "plan")).rejects.toMatchObject({ status: 404 });
    const replay = await storedTurn(weekly, weekly, "u1", "m1", model, { threadId: OWN_CHAT, kind: "chat" });
    expect([replay?.threadId, replay?.messages.map((m) => m.id)]).toEqual([OWN_CHAT, ["m1", "m2"]]);
    await expect(storedTurn(weekly, weekly, "u1", "m1", model, { threadId: OWN_CHAT, kind: "plan" }))
      .rejects.toMatchObject({ status: 404 });
  });
  it.each<[string | null, number]>([
    [null, INT4_MAX], ["100", 100], ["1", 1], [String(INT4_MAX + 1), INT4_MAX], [String(Number.MAX_SAFE_INTEGER), INT4_MAX],
    ["not-a-number", INT4_MAX], ["", INT4_MAX], ["Infinity", INT4_MAX], ["-5", INT4_MAX], ["0", INT4_MAX],
  ])("seqCeiling(%j) -> %i", (input, expected) => expect(seqCeiling(input)).toBe(expected));
  it("reads the refusal mark, and marks a refused question with its reply", async () => {
    const said = (role: string, seq: number, deflected = false): Row => ({ thread_id: OWN_CHAT, role, content: `m${seq}`, seq, tool_calls: [], deflected });
    let columns = "";
    const db = columnDb({ coach_threads: [{ id: OWN_CHAT, summary: null }], coach_messages: [said("assistant", 2), said("user", 3), said("assistant", 4, true), said("user", 5)] },
      { onQuery: (q) => { if (q.table === "coach_messages") columns += q.selectCols; return undefined; } });
    expect((await threadHistory(db, OWN_CHAT)).messages.map((m) => [m.content, m.refused ?? false])).toEqual([["m2", false], ["m3", true], ["m4", true], ["m5", false]]);
    expect(columns).toContain("deflected");
  });
  it("tells the next turn what a card asked", async () => {
    const card = { kind: "ui", v: 1, id: "c", root: { type: "card", children: [{ type: "question", ask: "Which look good?", pick: "many", options: ["Tofu", "Eggs"] }] } };
    const { messages } = await threadHistory(makeFakeSupabase({ coach_threads: [{ id: OWN_CHAT, summary: null }], coach_messages: [
      { thread_id: OWN_CHAT, role: "assistant", content: "Pick a few.", seq: 2, tool_calls: { blocks: [card] } },
      { thread_id: OWN_CHAT, role: "user", content: "Tofu", seq: 3, tool_calls: [] }] }), OWN_CHAT);
    const [asked, answered] = buildHistory(null, messages);
    expect(asked).toContain("[asked on a card: Which look good? (Tofu / Eggs)]");
    expect(answered).not.toContain("asked on a card");
  });
  it("handles pending drafts and ranks searchChatThreads per thread before capping", async () => {
    const di = (seq: number, label: string, grams: number) => ({ seq, label, foodRefId: null, catalogFoodRevisionId: null,
      grams, qty: grams, unit: "g", portionId: null, confidence: 0.8, policy: { verdict: "unverified" as const },
      alternatives: [], autoResolved: true });
    const draft = (status: "pending" | "dismissed" = "pending"): LogDraftBlockV1 => ({
      kind: "log_draft", v: 1, id: "draft-1", source: "capture", method: "photo", localDate: "2026-09-20", slot: "coffee",
      policy: { blocked: false }, status, draft: { draftId: "draft-1", method: "photo", notes: [],
        spend: { usedToday: 0, softCap: 10 }, items: [di(0, "Toast with butter and jam", 60),
          di(1, "Scrambled eggs", 120), di(2, "Sausage patty", 85), di(3, "Sauteed mushrooms", 50)] },
    });
    const mi = (name: string, grams: number, ref: string, rev: number | null = null) => ({ name, grams,
      foodRefId: `3f1b1a2c-0000-4000-8000-0000000000${ref}`, catalogFoodRevisionId: rev,
      kcalPer100g: 150, proteinPer100g: 12, carbsPer100g: 10, fatPer100g: 6, verdict: "allowed" });
    const dDb = (msgs: Row[]) => makeFakeSupabase({ coach_threads: [{ id: OWN_CHAT, summary: null }], coach_messages: msgs });
    const turn = (status: "pending" | "dismissed" = "pending"): Row => ({
      thread_id: OWN_CHAT, role: "assistant", content: "Found.", seq: 2, tool_calls: { blocks: [draft(status)] } });
    const after = async (action: Row) => (await threadHistory(dDb([turn(),
      { thread_id: OWN_CHAT, role: "assistant", content: "Done.", seq: 4, tool_calls: { actions: [action] } }]), OWN_CHAT)).pendingDraft;
    const open = await threadHistory(dDb([turn()]), OWN_CHAT);
    for (const txt of ["Sausage patty, 85 g", "Scrambled eggs, 120 g", "coffee"]) expect(open.pendingDraft).toContain(txt);
    expect(await after({ actionId: "a1", kind: "log_meal", date: "2026-09-20", slot: "coffee", flagged: [],
      items: [mi("Toast with butter and jam", 60, "11"), mi("Scrambled eggs", 120, "12"),
        mi("bison patty", 85, "2a"), mi("Sauteed mushrooms", 50, "13")] })).toBeNull();
    expect(await after({ actionId: "a2", kind: "log_meal", date: "2026-09-20", slot: "snack", flagged: [],
      items: [mi("Banana, raw", 118, "3b", 12)] })).toContain("Sausage patty, 85 g");
    expect(await after({ kind: "log_weight", actionId: "a2", kg: 81.6, flagged: [] })).toContain("Sausage patty, 85 g");
    expect((await threadHistory(dDb([turn("dismissed")]), OWN_CHAT)).pendingDraft).toBeNull();
    expect(await threadHistory(dDb([]), null)).toMatchObject({ pendingDraft: null, messages: [] });
    const searchDb = (): Db => ({
      coach_threads: [mkThread("busy", "account", "chat", "Daily log", { last_message_at: "2026-10-10T00:00:00Z" }),
        mkThread("quiet", "account", "chat", "Dinner ideas", { last_message_at: "2026-09-01T00:00:00Z" })],
      coach_messages: [
        ...Array.from({ length: 300 }, (_, i) => ({ id: `b-${String(i).padStart(3, "0")}`, user_id: "account",
          thread_id: "busy", content: "chicken again",
          created_at: `2026-10-0${1 + (i % 9)}T00:00:${String(i % 60).padStart(2, "0")}Z` })),
        ...[1, 2].map((n) => ({ id: `q-${n}`, user_id: "account", thread_id: "quiet",
          content: "a chicken curry", created_at: `2026-08-0${n}T00:00:00Z` })),
      ],
    });
    const ranked = await searchChatThreads(makeFakeSupabase(searchDb()), "account", "chicken");
    expect([ranked.map((r) => r.threadId), ranked[0].matches.length, ranked[1].matches.map((m) => m.messageId)])
      .toEqual([["busy", "quiet"], 3, ["q-2", "q-1"]]);
    const asked = searchDb(); asked.coach_messages = [{ id: "a-1", user_id: "account", thread_id: "quiet", role: "user", created_at: "2026-08-01T00:00:00Z",
      content: withSource("Is this for me?", askSource("Curry", "I am allergic to chicken", "swap")) }];
    expect((await searchChatThreads(makeFakeSupabase(asked), "account", "chicken"))[0].matches[0].snippet).toBe("Is this for me?");
    expect(await searchChatThreads(makeFakeSupabase(searchDb()), "account", "Dinner"))
      .toEqual([{ threadId: "quiet", title: "Dinner ideas", matches: [] }]);
    await expect(searchChatThreads(makeFakeSupabase(searchDb(), { failing: new Set(["coach_messages"]) }), "account", "chicken"))
      .rejects.toMatchObject({ status: 503, code: "history_unavailable" });
  });
});
describe("threads-client", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const reply = (status: number, body?: unknown, ct = "application/json") => {
    const fn = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => new Response(
      body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body),
      { status, headers: { "content-type": ct } }));
    return fn as unknown as typeof fetch & typeof fn;
  };
  beforeEach(() => { unbindAccount(); bindAccount(A); });
  afterEach(() => { unbindAccount(); });
  it("handles delete, clear, rename, search, and unread count client contracts", async () => {
    const del = reply(204);
    expect(await deleteThread("t 1", { fetchImpl: del })).toBe("deleted");
    expect([del.mock.calls[0][0], del.mock.calls[0][1]?.method, new Headers(del.mock.calls[0][1]?.headers).get("x-smc-account")])
      .toEqual(["/api/coach/threads/t%201", "DELETE", A]);
    expect(await deleteThread("t1", { fetchImpl: reply(404, { error: "not_found" }) })).toBe("missing");
    for (const bad of [reply(405, ""), reply(404, "<html>", "text/html")])
      await expect(deleteThread("t1", { fetchImpl: bad })).rejects.toBeInstanceOf(ThreadsUnavailable);
    await expect(deleteThread("t1", { fetchImpl: reply(429, { error: "rate_limited", message: "Slow down." }) }))
      .rejects.toMatchObject({ name: "ThreadsError", status: 429, message: "Slow down." });
    const drop = vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
    await expect(deleteThread("t1", { fetchImpl: drop })).rejects.toMatchObject({ message: "No connection. Try again." });
    const clr = reply(204);
    expect(await clearThreadMessages("t1", { fetchImpl: clr })).toBe("cleared");
    expect([clr.mock.calls[0][0], clr.mock.calls[0][1]?.method]).toEqual(["/api/coach/threads/t1/messages", "DELETE"]);
    await expect(clearThreadMessages("t1", { fetchImpl: reply(404, "Not found", "text/plain") }))
      .rejects.toBeInstanceOf(ThreadsUnavailable);
    const ren = reply(200, { id: "t1", title: "Dinner ideas", kind: "chat", lastMessageAt: null });
    expect(await renameThread("t1", "  Dinner   ideas ", { fetchImpl: ren }))
      .toEqual({ id: "t1", title: "Dinner ideas", kind: "chat", lastMessageAt: null });
    expect([ren.mock.calls[0][1]?.method, JSON.parse(String(ren.mock.calls[0][1]?.body))])
      .toEqual(["PATCH", { title: "Dinner ideas" }]);
    const unused = reply(200, {});
    for (const bad of ["   ", "x".repeat(81)])
      await expect(renameThread("t1", bad, { fetchImpl: unused })).rejects.toBeInstanceOf(ThreadsError);
    expect(cleanTitle("x".repeat(80))).toHaveLength(80);
    await expect(renameThread("t1", "New", { fetchImpl: reply(404, { error: "not_found" }) }))
      .rejects.toMatchObject({ status: 404 });
    const results = [{ threadId: "t1", title: "Salmon",
      matches: [{ messageId: "m1", snippet: "…grilled salmon…", at: "2026-10-01T12:00:00Z" }] }];
    const srch = reply(200, { results });
    expect(await searchThreads(" salm ", { fetchImpl: srch })).toEqual(results);
    expect(srch.mock.calls[0][0]).toBe("/api/coach/threads?q=salm");
    for (const bad of ["sa", "x".repeat(101)]) expect(await searchThreads(bad, { fetchImpl: unused })).toEqual([]);
    expect(unused).not.toHaveBeenCalled();
    await expect(searchThreads("salmon", { fetchImpl: reply(200, [{ id: "t1" }]) }))
      .rejects.toBeInstanceOf(ThreadsUnavailable);
    expect(await searchThreads("salmon", { fetchImpl: reply(200, { results: [...results, { title: "no id" }, null] }) }))
      .toEqual(results);
    const cnt = reply(200, { unread: 2 });
    expect(await countUnreadThreads({ fetchImpl: cnt })).toBe(2);
    expect([cnt.mock.calls[0][0], cnt.mock.calls[0][1]?.cache, new Headers(cnt.mock.calls[0][1]?.headers).get("x-smc-account")])
      .toEqual(["/api/coach/threads/unread", "no-store", A]);
    expect(await countUnreadThreads({ fetchImpl: reply(404, { error: "not_found" }) })).toBeNull();
    for (const bad of [reply(429, { error: "rate_limited" }), reply(200, { unread: "2" }), reply(200, { unread: -1 })])
      await expect(countUnreadThreads({ fetchImpl: bad })).rejects.toBeInstanceOf(ThreadsError);
  });
});
