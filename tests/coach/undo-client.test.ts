// @vitest-environment jsdom
/**
 * Phone half of server-recorded coach Undo (audit 2026-10-04 P1 #6, t4 BLOCK 1/2).
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction } from "@/lib/coach/actions";
import type { UndoToken } from "@/lib/coach/apply-client";

const mocks = vi.hoisted(() => ({ apply: vi.fn(), undo: vi.fn(), syncOnce: vi.fn(), flushOutboxNow: vi.fn() }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/coach/actions/apply", () => ({ applyBindingFor: () => ({ apply: mocks.apply, undo: mocks.undo }) }));
vi.mock("@/lib/sync/client", () => ({
  syncOnce: mocks.syncOnce, flushOutboxNow: mocks.flushOutboxNow, SYNCED_EVENT: "meal-companion:synced", syncedAnnouncements: () => 0,
}));

const { accountHandle, accountKey, bindAccount, unbindAccount } = await import("@/lib/device/account");
const { applyCoachAction, resetApplyState, undoCoachAction } = await import("@/lib/coach/apply-client");
const {
  UNDO_UNCONFIRMED_REASON, flushPendingUndos, isUndoneHere, listCoachUndos, listCoachUndosPage, noteUndoneHere, undoViaServer,
} = await import("@/lib/coach/undo-client");
const { DEADLINES } = await import("@/lib/fetch-with-deadline");
const { addExtra, getDay } = await import("@/lib/store");
const { startAccountSync } = await import("@/lib/sync/account-sync");

const [USER, RECORD] = ["aaaaaaaa-0000-4000-8000-00000000000a", "3f1b1a2c-0000-4000-8000-0000000000d1"];
const FOR_ACCOUNT = expect.objectContaining({ account: expect.objectContaining({ userId: USER }) });
const token = { kind: "log_water", date: "2026-10-05", cups: 2, after: 6 } as UndoToken;
const action = { kind: "log_water", actionId: "act-1", flagged: [], ml: 500 } as unknown as CoachAction;
const [POST_URL, GET_URL, UNDO] = ["POST /api/coach/undo", "GET /api/coach/undo", `POST /api/coach/undo/${RECORD}`];
const CURSOR = "2026-10-05T12:00:00.000Z,3f1b1a2c-0000-4000-8000-0000000000d1";

type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
type Handler = (body: Record<string, unknown> | undefined) => [number, unknown] | Promise<[number, unknown]> | "drop";
function server(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    calls.push({ url: input, method, body });
    const h = routes[`${method} ${input.split("?")[0]}`];
    const ans = h ? await h(body) : [404, { error: "not_found", message: "none" }] as [number, unknown];
    if (ans === "drop") throw new TypeError("network connection lost");
    return new Response(JSON.stringify(ans[1]), { status: ans[0], headers: { "content-type": "application/json" } });
  });
  return { calls, routesOf: () => calls.map((c) => `${c.method} ${c.url}`), fetchImpl: fetchImpl as unknown as typeof fetch };
}
const view = (over: Record<string, unknown> = {}) => ({
  id: RECORD, actionId: "act-1", kind: "log_water", threadId: null, messageId: null,
  createdAt: "2026-10-05T12:00:00.000Z", expiresAt: "2026-10-12T12:00:00.000Z",
  undoneAt: null, expired: false, serverUndoable: true, ...over,
});
const listRes = (undos: unknown[], next: string | null = null): [number, unknown] => [200, { next, undos }];
const okUndo = (over: Record<string, unknown> = {}): [number, unknown] => [200, { undo: view(over) }];
const undoDone = (over: Record<string, unknown> = {}): [number, unknown] =>
  [200, { undo: view({ undoneAt: "now", ...over }), performed: "server" }];
const fresh = () => {
  localStorage.clear(); resetApplyState(); bindAccount(USER);
  mocks.apply.mockReset().mockResolvedValue({ status: "applied", token });
  mocks.undo.mockReset().mockResolvedValue(undefined);
  mocks.syncOnce.mockReset().mockResolvedValue(undefined);
  mocks.flushOutboxNow.mockReset().mockResolvedValue(true);
};
const applyOne = (api: ReturnType<typeof server>, extra: Record<string, unknown> = {}) =>
  applyCoachAction(action, { owner: USER, rules: STAMP, tz: "UTC", fetchImpl: api.fetchImpl, ...extra });
const undoAct = (api: ReturnType<typeof server>, tok: UndoToken | null = token, id = "act-1") =>
  undoCoachAction(id, tok, { fetchImpl: api.fetchImpl });
const expectRefused = async (
  api: ReturnType<typeof server>, msg: string | RegExp = UNDO_UNCONFIRMED_REASON, tok: UndoToken | null = token,
) => { await expect(undoAct(api, tok)).rejects.toThrow(msg); expect(mocks.undo).not.toHaveBeenCalled(); };
const never = () => new Promise<never>(() => {});
const getOnly = (over?: Record<string, unknown>, extra: Record<string, Handler> = {}) =>
  server({ [GET_URL]: () => listRes(over ? [view(over)] : []), ...extra });
const waitStored = () => vi.waitFor(() =>
  expect(Object.keys(localStorage).some((k) => k.endsWith("coach-undo:stored"))).toBe(true));
beforeEach(fresh);
afterEach(() => { unbindAccount(); });
describe("recording", () => {
  it("posts token with threadId, waits for in-flight post, re-reads lost posts, and flushes on sync", async () => {
    const tid = "3f1b1a2c-0000-4000-8000-000000000001";
    const postApi = server({ [POST_URL]: () => okUndo() });
    expect(await applyOne(postApi, { threadId: tid })).toEqual({ status: "applied", token });
    await vi.waitFor(() => expect(postApi.calls).toHaveLength(1));
    expect(postApi.calls[0]).toMatchObject({ method: "POST", url: "/api/coach/undo",
      body: { actionId: "act-1", kind: "log_water", token, threadId: tid } });
    fresh(); let release!: () => void; const held = new Promise<void>((r) => { release = r; });
    const race = getOnly({}, { [POST_URL]: async () => { await held; return okUndo(); }, [UNDO]: () => undoDone() });
    await applyOne(race); const pending = undoAct(race); await Promise.resolve();
    expect(race.routesOf()).toEqual([POST_URL]);
    release(); await pending;
    expect(race.routesOf()).toEqual([POST_URL, `${GET_URL}?actionId=act-1`, UNDO]);
    expect(mocks.undo).not.toHaveBeenCalled();
    fresh(); const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const off = server({ [POST_URL]: () => "drop", [GET_URL]: () => "drop" });
    await applyOne(off); await undoAct(off);
    expect(mocks.undo).toHaveBeenCalledWith(token, FOR_ACCOUNT); onLine.mockRestore();
    const on = server({ [POST_URL]: () => okUndo({ undoneAt: "now" }) });
    await flushPendingUndos(accountHandle(), { fetchImpl: on.fetchImpl });
    expect(on.calls.map((c) => c.body?.undone)).toEqual([true]);
    fresh(); let stored = false;
    const lost = server({ [POST_URL]: () => { stored = true; return "drop"; },
      [GET_URL]: () => listRes(stored ? [view({ undoneAt: "elsewhere" })] : []) });
    await applyOne(lost); await undoAct(lost);
    expect(mocks.undo).not.toHaveBeenCalled();
    expect(lost.routesOf()).toContain(`${GET_URL}?actionId=act-1`);
    const flushUndos = vi.fn(async () => undefined);
    const stop = startAccountSync(accountHandle(), { run: async () => undefined, win: window, flushUndos });
    await vi.waitFor(() => expect(flushUndos).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(flushUndos).toHaveBeenCalledTimes(2)); stop();
  });
  it.each<[string, Handler]>([["dropped post", () => "drop"], ["5xx post", () => [502, { error: "x", message: "x" }]],
  ])("%s with unreadable server keeps the local token", async (_l, h) => {
    const api = server({ [POST_URL]: h, [GET_URL]: () => "drop" });
    await applyOne(api); await expectRefused(api);
  });
});
describe("undoCoachAction", () => {
  it("prefers server (with or without token), flushes outbox, syncs, and reports already=true on races", async () => {
    const api = getOnly({}, { [UNDO]: () => undoDone() });
    expect(await undoAct(api, null)).toBeUndefined();
    expect(api.routesOf()).toEqual([`${GET_URL}?actionId=act-1`, UNDO]);
    await vi.waitFor(() => expect(mocks.syncOnce).toHaveBeenCalledTimes(1));
    fresh(); await undoAct(api);
    expect(mocks.flushOutboxNow).toHaveBeenCalledTimes(1); expect(mocks.undo).not.toHaveBeenCalled();
    for (const srv of [getOnly({ undoneAt: "x" }),
      getOnly({}, { [UNDO]: () => [409, { error: "undo_already_undone", message: "Already." }] })]) {
      fresh(); expect(await undoAct(srv)).toEqual({ already: true }); expect(mocks.undo).not.toHaveBeenCalled();
    }
  });
  it.each<[string, Record<string, unknown>, Handler | null]>([
    ["not synced non-water", { kind: "skip_slot" }, () => [409, { error: "undo_not_synced", message: "not yet" }]],
    ["phone-only non-water", { kind: "skip_slot", serverUndoable: false }, null],
  ])("undoes %s locally and marks server before settling", async (_l, over, uh) => {
    const api = getOnly(over, { [POST_URL]: () => okUndo({ undoneAt: "now" }), ...(uh ? { [UNDO]: uh } : {}) });
    await undoAct(api); expect(mocks.undo).toHaveBeenCalledWith(token, FOR_ACCOUNT);
    expect(api.calls.at(-1)).toMatchObject({ url: "/api/coach/undo",
      body: { actionId: "act-1", kind: "log_water", token, undone: true } });
  });
  it.each<[number, string, string, string]>([
    [409, "undo_conflict", "Water has changed since, so Undo left it alone.", "Water has changed since"],
    [409, "undo_not_synced", "Water has not reached the server yet.", "not reached the server"],
    [409, "undo_receipt_mismatch", "server wording", "That no longer matches what the coach changed"],
    [409, "undo_receipt_record", "server wording", "This was recorded by the server. Undo it from the list."],
    [422, "undo_receipt_inconsistent", "server wording", "This change can only be undone on the phone that made it."],
    [422, "undo_source_mismatch", "server wording", "This change can only be undone on the phone that made it."],
  ])("surfaces %i %s with expected wording and skips local undo", async (status, error, serverMsg, shown) => {
    await expectRefused(getOnly({}, { [UNDO]: () => [status, { error, message: serverMsg }] }), shown);
  });
  it.each<[string, Record<string, Handler>, boolean, boolean]>([
    ["stored record, unreadable server", { [POST_URL]: () => okUndo(), [GET_URL]: () => "drop" }, true, false],
    ["stored record, missing from server", { [POST_URL]: () => okUndo(), [GET_URL]: () => listRes([]) }, true, false],
    ["never stored, unreadable server", { [GET_URL]: () => "drop", [POST_URL]: () => "drop" }, false, true],
    ["no server record", { [GET_URL]: () => listRes([]), [POST_URL]: () => [404, { error: "unknown_action" }] }, false, true],
  ])("handles %s safely", async (_l, routes, storeFirst, local) => {
    const api = server(routes);
    if (storeFirst) { await applyOne(api); await waitStored(); resetApplyState(); }
    if (local) { await undoAct(api); expect(mocks.undo).toHaveBeenCalledWith(token, FOR_ACCOUNT); }
    else await expectRefused(api);
  });
  it("handles phone-only water, missing record/token, 5xx/dropped retries, repeat taps, expiry, and tombstones", async () => {
    await expectRefused(getOnly({ serverUndoable: false }), "Edit the count on Today");
    await expectRefused(getOnly(), "only be undone on the phone", null);
    let reads = 0;
    await undoAct(server({ [GET_URL]: () => listRes([view(reads++ ? { undoneAt: "now" } : {})]),
      [UNDO]: () => [502, { error: "undo_failed", message: "lost" }] }));
    expect(mocks.undo).not.toHaveBeenCalled();
    fresh(); let attempt = 0;
    const dropped = getOnly({}, { [UNDO]: () => (attempt++ === 0 ? "drop" : [409, { error: "undo_already_undone", message: "done" }]) });
    await expectRefused(dropped); await undoAct(dropped); expect(mocks.undo).not.toHaveBeenCalled();
    for (const api of [getOnly({ kind: "skip_slot", serverUndoable: false }, { [POST_URL]: () => "drop" }),
      getOnly(undefined, { [POST_URL]: () => [404, { error: "unknown_action" }] })]) {
      fresh(); await undoAct(api); resetApplyState(); await undoAct(api); expect(mocks.undo).toHaveBeenCalledTimes(1);
    }
    fresh(); let marked = false;
    const exp = server({
      [GET_URL]: () => listRes([view({ kind: "skip_slot", expired: true, serverUndoable: false, undoneAt: marked ? "now" : null })]),
      [POST_URL]: (b) => { marked = b?.undone === true; return okUndo({ expired: true, undoneAt: "now" }); },
    });
    await undoAct(exp); expect(marked).toBe(true); await undoAct(exp); expect(mocks.undo).toHaveBeenCalledTimes(1);
    fresh();
    const tomb = getOnly({ undoneAt: "elsewhere", expired: true, serverUndoable: false }, { [POST_URL]: () => okUndo() });
    await applyOne(tomb); await waitStored(); resetApplyState();
    await undoAct(tomb); expect(mocks.undo).not.toHaveBeenCalled();
    fresh(); let closed = false;
    const tabs = server({ [GET_URL]: () => listRes([view({ serverUndoable: false, undoneAt: closed ? "other tab" : null })]) });
    await listCoachUndos(accountHandle(), { actionId: "act-1" }, { fetchImpl: tabs.fetchImpl });
    closed = true; await undoAct(tabs); expect(mocks.undo).not.toHaveBeenCalled();
  });
  it("dedupes flushes, keeps marks permanently, removes local meals, preserves source, and enforces deadlines", async () => {
    const h = accountHandle();
    const off = getOnly(undefined, { [POST_URL]: () => "drop" });
    await undoAct(off); await undoAct(off, { ...token } as UndoToken, "act-2");
    const posted: string[] = [];
    const on = getOnly(undefined, { [POST_URL]: (b) => { posted.push(String(b?.actionId)); return okUndo(); } });
    await Promise.all([flushPendingUndos(h, { fetchImpl: on.fetchImpl }), flushPendingUndos(h, { fetchImpl: on.fetchImpl })]);
    expect(posted.sort()).toEqual(["act-1", "act-2"]);
    noteUndoneHere(h, "first");
    for (let i = 0; i < 600; i += 1) noteUndoneHere(h, `later-${i}`);
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3 * 365 * 86_400_000);
    noteUndoneHere(h, "much-later"); expect(isUndoneHere(h, "first")).toBe(true); later.mockRestore();
    addExtra("2026-10-05", { id: "entry-1", foodId: "meal", name: "Eggs", slot: "meal-1", qty: 1,
      grams: 100, macros: { kcal: 150, protein: 12, carbs: 1, fat: 10 } } as never);
    const meal = view({ actionId: "act-meal", kind: "log_meal", target: { date: "2026-10-05", entryId: "entry-1" } });
    const mealApi = server({ [GET_URL]: () => listRes([meal]),
      [UNDO]: () => [200, { undo: { ...meal, undoneAt: "now" }, performed: "server" }] });
    await undoAct(mealApi, null, "act-meal");
    expect(getDay("2026-10-05")?.extras ?? []).toHaveLength(0);
    fresh(); const source = { messageId: "3f1b1a2c-0000-4000-8000-000000000011", cardIndex: 0 };
    const flaky = getOnly(undefined, { [POST_URL]: () => [503, { error: "x", message: "x" }] });
    await applyOne(flaky, { source }); await vi.waitFor(() => expect(flaky.calls).toHaveLength(1));
    expect(flaky.calls[0].body).toMatchObject({ source }); await undoAct(flaky);
    const sent = server({ [POST_URL]: () => okUndo({ undoneAt: "now" }) });
    await flushPendingUndos(accountHandle(), { fetchImpl: sent.fetchImpl });
    expect(sent.calls[0].body).toMatchObject({ source, undone: true });
    const saved = DEADLINES.undo; DEADLINES.undo = 30;
    try {
      fresh(); const hang = server({ [POST_URL]: never, [GET_URL]: never });
      await applyOne(hang); await expectRefused(hang);
      const back = getOnly({}, { [POST_URL]: () => okUndo(), [UNDO]: () => undoDone() });
      await undoAct(back); expect(back.routesOf()).toContain(UNDO);
      fresh();
      const stalled = vi.fn(async () => new Response(new ReadableStream({ start() {} }),
        { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
      await expect(undoCoachAction("act-1", null, { fetchImpl: stalled })).rejects.toThrow();
      expect(mocks.undo).not.toHaveBeenCalled();
    } finally { DEADLINES.undo = saved; }
    fresh(); const cur = accountHandle();
    localStorage.setItem(accountKey(cur, "coach-undo:pending"), JSON.stringify(
      ["x", "y", "z"].map((id) => ({ actionId: `act-${id}`, kind: "log_water", token: { kind: "log_water" }, undone: false }))));
    const fast = getOnly({}, { [POST_URL]: never, [UNDO]: () => undoDone() });
    const t0 = Date.now(); await undoAct(fast);
    expect(Date.now() - t0).toBeLessThan(2_000); expect(fast.routesOf()).not.toContain(POST_URL);
    fresh();
    await expect(undoViaServer(accountHandle(), "act-1", true, { fetchImpl: server({ [GET_URL]: never }).fetchImpl, totalMs: 40 }))
      .rejects.toThrow(UNDO_UNCONFIRMED_REASON);
    expect(mocks.undo).not.toHaveBeenCalled();
  }, 5_000);
});
describe("a change that another phone made", () => {
  const left = { kind: "move_slot", date: "2026-10-05", slot: "meal-1", time: "09:00", previousTime: null }, stamp = { ...STAMP };
  const other = (over: Record<string, unknown> = {}) => getOnly({ kind: "move_slot", serverUndoable: false, phoneUndoable: true, token: { ...left, appliedUnder: stamp }, ...over }, { [POST_URL]: () => okUndo({ undoneAt: "now" }) });
  beforeEach(() => { mocks.syncOnce.mockResolvedValue({ pull: { hasMore: false, projectionError: null } }); });
  it("is undone with the token that it left, under the rules of then, after the newest data", async () => {
    const api = other(); mocks.undo.mockImplementation(async () => { expect(mocks.syncOnce).toHaveBeenCalledTimes(1); });
    await undoAct(api, null); expect(mocks.undo).toHaveBeenCalledWith(left, expect.objectContaining({ account: expect.objectContaining({ userId: USER }), rules: STAMP }));
    await vi.waitFor(() => expect(api.calls.at(-1)).toMatchObject({ method: "POST", url: "/api/coach/undo", body: { actionId: "act-1", kind: "move_slot", token: left, undone: true } }));
    expect(await undoAct(api, null)).toEqual({ already: true }); expect(mocks.undo).toHaveBeenCalledTimes(1);
  });
  it("uses the token of this phone where there is one", async () => {
    await undoAct(other()); expect(mocks.undo).toHaveBeenCalledWith(token, FOR_ACCOUNT);
  });
  it("stays open when nothing was there to take back, and when the Undo refuses", async () => {
    const api = other(); mocks.undo.mockResolvedValueOnce({ already: true }); await expect(undoAct(api, null)).rejects.toThrow("This phone shows nothing to take back.");
    mocks.undo.mockRejectedValueOnce(new Error("Meal 1 has another time since.")); await expect(undoAct(api, null)).rejects.toThrow("another time since");
    expect(api.routesOf()).not.toContain(POST_URL); expect(isUndoneHere(accountHandle(), "act-1")).toBe(false); await undoAct(api, null); expect(mocks.undo).toHaveBeenCalledTimes(3);
  });
  it("refuses without the newest data, without a token, and with one of another kind", async () => {
    mocks.syncOnce.mockRejectedValue(new Error("offline")); await expectRefused(other(), "could not read your newest data", null);
    for (const over of [{ token: undefined }, { token: { ...left, kind: "add_slot_item" } }, { phoneUndoable: undefined }]) await expectRefused(other(over), "only be undone on the phone", null);
  });
});
describe("paging", () => {
  it("carries cursor, follows pages, handles 51x100 records, and rejects missing next or runaway pages", async () => {
    const h = accountHandle(); const one = server({ [GET_URL]: () => listRes([view()], CURSOR) });
    expect(await listCoachUndosPage(h, { threadId: "t", before: "b0" }, { fetchImpl: one.fetchImpl }))
      .toMatchObject({ next: CURSOR, undos: [expect.any(Object)] });
    expect(new URL(one.calls[0].url, "http://x").searchParams.get("before")).toBe("b0");
    let n = 0;
    const two = server({ [GET_URL]: () => ++n === 1 ? listRes([view({ actionId: "a1" })], CURSOR) : listRes([view({ actionId: "a2" })]) });
    expect((await listCoachUndos(h, { threadId: "t" }, { fetchImpl: two.fetchImpl })).map((u) => u.actionId)).toEqual(["a1", "a2"]);
    expect(new URL(two.calls[1].url, "http://x").searchParams.get("before")).toBe(CURSOR);
    const bulk = vi.fn(async (input: string) => {
      const b = new URL(input, "http://x").searchParams.get("before");
      const idx = b === null ? 0 : Number(b.split(":")[1]);
      return new Response(JSON.stringify({
        undos: Array.from({ length: 100 }, (_, i) => view({ actionId: `bulk-${idx}-${i}` })),
        next: idx + 1 < 51 ? `cursor:${idx + 1}` : null,
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const all = await listCoachUndos(h, { threadId: "t" }, { fetchImpl: bulk as unknown as typeof fetch });
    expect([all.length, new Set(all.map((u) => u.actionId)).size, bulk.mock.calls.length]).toEqual([5100, 5100, 51]);
    await expect(listCoachUndos(h, { threadId: "t" }, { fetchImpl: server({ [GET_URL]: () => [200, { undos: [view()] }] }).fetchImpl }))
      .rejects.toThrow("Could not read the undo records.");
    await expect(listCoachUndos(h, { threadId: "t" }, { fetchImpl: server({ [GET_URL]: () => listRes([view()], CURSOR) }).fetchImpl }))
      .rejects.toThrow("Too many undo records");
  });
});
