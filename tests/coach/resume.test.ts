import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cachedCoachThread, rememberCoachThread, resumeChat, subscribeCoachResume } from "@/app/coach/CoachScreen";
import { initialChatState, nextChatState, threadRestoreFailure } from "@/components/CoachChat";
import { CoachError } from "@/lib/coach-client";

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), list: vi.fn(), unsubscribe: vi.fn(),
  authChanged: null as null | ((e: string, s: { user: { id: string } } | null) => void) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: { getSession: mocks.getSession,
  onAuthStateChange: (cb: typeof mocks.authChanged) => {
    mocks.authChanged = cb; return { data: { subscription: { unsubscribe: mocks.unsubscribe } } };
  } } }) }));
vi.mock("@/lib/coach-client", async (orig) => ({ ...await orig<typeof import("@/lib/coach-client")>(), listThreads: mocks.list }));
vi.mock("@/components/CaptureSheet", () => ({ default: () => null }));
const session = (id: string) => ({ user: { id } });
const thread = (id: string, kind = "chat", lastMessageAt: string | null = "2026-09-15T12:00:00Z") =>
  ({ id, kind, lastMessageAt, title: "Synthetic" });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const deferred = <T,>() => { let resolve!: (v: T) => void; return { promise: new Promise<T>((d) => { resolve = d; }), resolve }; };
const cleanup: (() => void)[] = [], sub = (fn = vi.fn()) => { cleanup.push(subscribeCoachResume(fn)); return fn; };
const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.lastCall?.[0];
const auth = (ev: string, uid: string | null) => mocks.authChanged!(ev, uid ? session(uid) : null);
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear();
  mocks.getSession.mockResolvedValue({ data: { session: session("a") } }); mocks.list.mockResolvedValue([]);
});
afterEach(() => cleanup.splice(0).forEach((stop) => stop()));
it("resumes latest owned chat across remounts, skipping empty and weekly threads", async () => {
  mocks.list.mockResolvedValue([thread("weekly", "weekly_review"), thread("recent"), thread("older"), thread("empty", "chat", null)]);
  const c = vi.fn(), stop = subscribeCoachResume(c); await flush();
  expect([last(c), cachedCoachThread("a")]).toEqual([{ userId: "a", threadId: "recent", loading: false, error: null }, "recent"]);
  stop(); sub(c); await flush(); expect([mocks.list.mock.calls.length, last(c).threadId]).toEqual([2, "recent"]);
});
it.each<[string, string | null]>([["fresh", "fresh"], ["null", null]])("keeps choice %s during initial load", async (_l, choice) => {
  const first = deferred<ReturnType<typeof thread>[]>(); mocks.list.mockReturnValueOnce(first.promise);
  const c = sub(); await flush(); rememberCoachThread("a", choice);
  first.resolve([thread("recent"), thread("older")]); await flush();
  expect([last(c), cachedCoachThread("a")]).toEqual([{ userId: "a", threadId: choice, loading: false, error: null }, choice]);
});
it("validates resume pointers and keeps failed first turn threadless", async () => {
  const chats = [thread("plan", "plan"), thread("new"), thread("old"), thread("empty", "chat", null)];
  expect([resumeChat(chats, "old"), resumeChat(chats, "empty"), resumeChat(chats, "plan"),
    resumeChat(chats, "deleted"), resumeChat([thread("draft", "chat", null)], null)]).toEqual(["old", "empty", "new", "new", "draft"]);
  const c = sub(); await flush(); expect(last(c).threadId).toBeNull();
  const s = nextChatState(initialChatState(null), { type: "send", messageId: "m", text: "snack" });
  const f = nextChatState(s, { type: "error", status: 503, code: "coach_unavailable", message: "Try again", messageId: "m" });
  expect([f.threadId, f.messages, cachedCoachThread("a")]).toEqual([null, [], null]);
});
it("clears view on account switch and ignores old account late response", async () => {
  const pending = deferred<ReturnType<typeof thread>[]>();
  mocks.list.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([thread("b-thread")]);
  const c = sub(); await flush(); auth("SIGNED_IN", "b");
  expect(last(c)).toEqual({ userId: "b", threadId: null, loading: true, error: null });
  await flush(); pending.resolve([thread("a-private")]); await flush();
  expect([last(c).threadId, cachedCoachThread("a")]).toEqual(["b-thread", null]);
  auth("SIGNED_OUT", null); expect(last(c)).toEqual({ userId: null, threadId: null, loading: false, error: null });
});
it("ignores late initial session after newer auth event", async () => {
  const pending = deferred<{ data: { session: ReturnType<typeof session> } }>();
  mocks.getSession.mockReturnValue(pending.promise); mocks.list.mockResolvedValue([thread("b-thread")]);
  const c = sub(); auth("SIGNED_IN", "b"); await flush(); pending.resolve({ data: { session: session("a") } }); await flush();
  expect([last(c).userId, mocks.list.mock.calls.length]).toEqual(["b", 1]);
});
it("uses own pointer offline, clears on auth denial, retries on refresh", async () => {
  rememberCoachThread("a", "a-private"); mocks.list.mockRejectedValue(new TypeError("offline"));
  const c = sub(); await flush(); expect(last(c).threadId).toBe("a-private");
  auth("SIGNED_IN", "b"); await flush(); expect(last(c).threadId).toBeNull();
  mocks.list.mockRejectedValue(new CoachError(401, "unauthorized", "Sign in")); auth("SIGNED_IN", "a"); await flush();
  expect(last(c)).toMatchObject({ userId: null, threadId: null });
  mocks.list.mockResolvedValueOnce([thread("restored")]); auth("TOKEN_REFRESHED", "a"); await flush();
  expect(last(c)).toMatchObject({ userId: "a", threadId: "restored", error: null });
});
it("discards late thread result after unsubscribe and classifies restore errors/reset", async () => {
  const pending = deferred<ReturnType<typeof thread>[]>(); mocks.list.mockReturnValue(pending.promise);
  const c = vi.fn(), stop = subscribeCoachResume(c); await flush(); stop();
  const count = c.mock.calls.length; pending.resolve([thread("late")]); await flush();
  expect([c.mock.calls.length, mocks.unsubscribe.mock.calls.length]).toEqual([count, 1]);
  expect([401, 403, 404, 410, 503].map((s) => threadRestoreFailure(new CoachError(s, "c", "m"))))
    .toEqual(["denied", "denied", "missing", "missing", "transient"]);
  expect(threadRestoreFailure(new TypeError("Failed to fetch"))).toBe("transient");
  const reset = nextChatState({ ...initialChatState("deleted"), composerDisabled: true,
    messages: [{ id: "old", seq: 1, role: "assistant", content: "Previous account" }] }, { type: "reset" });
  expect([reset.threadId, reset.messages, reset.composerDisabled]).toEqual([null, [], true]);
});
