/**
 * F-031 (audit L3-2): a gut check-in had readers and no writer. The coach tool
 * `get_recent_gut_log`, the week summary and the Week page all read a check-in, and nothing in the
 * app could make one. The fix is a coach card: the `gut_checkin` block offers Good / Iffy / Flare,
 * and one tap applies a `log_gut` action through the usual ledger.
 *
 * Here the tap runs end to end on a real local database: the card's tap, the action's apply, the
 * outbox, the real POST /api/sync/ops route, then each reader. A fresh user per run, so the shared
 * local database never sees two runs collide.
 *
 * The node environment, with one JSDOM window for the phone (card, store, local storage): the
 * server code refuses to load where a `window` exists, so `asServer` takes it away while the route
 * and the readers run, the way they run on a server.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { execSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { POST as postOps } from "@/app/api/sync/ops/route";
import { GET as getChanges } from "@/app/api/sync/changes/route";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, undoCoachAction } from "@/lib/coach/apply-client";
import { makeExecutors } from "@/lib/coach/executors";
import type { AccountHandle } from "@/lib/device/account";
import { defaultPorts } from "@/lib/server/coach-ports";
import { __resetStoreCache, getDay, loadStore } from "@/lib/store";
import { computeWeekStats } from "@/lib/summary";
import { cookieJar, createRequestClient } from "@/lib/supabase/server";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allOps, allRows } from "@/lib/sync/idb";
import { resolveStripDay } from "@/lib/today/resolve-strip-day";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { resetTestAccount } from "@/tests/helpers/account";
import { adminClient, anonClient, HAS_BRANCH } from "@/tests/helpers/supabase";

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);

const run = HAS_BRANCH ? describe : describe.skip;
const TZ = "UTC";
type JsdomModule = {
  JSDOM: new (html: string, options: { url: string }) => { window: Window & typeof globalThis };
};
// @ts-expect-error jsdom ships no types here; JsdomModule is the one constructor the test uses.
const { JSDOM } = (await import("jsdom")) as JsdomModule;
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://app.test/" });
const PHONE = { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage };
type Rtl = typeof import("@testing-library/react");
type Blocks = typeof import("@/components/coach/blocks");

/** Run server code with no `window`, as on a server; the phone's globals come back after. */
async function asServer<T>(work: () => Promise<T>): Promise<T> {
  for (const key of Object.keys(PHONE)) delete (globalThis as Record<string, unknown>)[key];
  try { return await work(); }
  finally { Object.assign(globalThis, PHONE); }
}

/** Sign in on a seed request and return the session as a Cookie header (tests/sync/cross-user-http). */
async function cookieHeaderFor(client: SupabaseClient): Promise<string> {
  const { data } = await client.auth.getSession();
  const session = data.session!;
  const seed = new Request("https://app.test/seed");
  await createRequestClient(seed).auth.setSession({
    access_token: session.access_token, refresh_token: session.refresh_token,
  });
  return cookieJar(seed).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
}

run("gut check-in through the coach card (F-031)", () => {
  let admin: SupabaseClient;
  const date = new Date().toISOString().slice(0, 10);
  let userId = "";
  let client: SupabaseClient;
  let cookie = "";
  let h: AccountHandle;

  /** The phone's outbox posts to the real sync route, signed in as this run's user. */
  const syncFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("cookie", cookie);
    for (const [name, value] of Object.entries(accountHeaderFromCookie(cookie))) headers.set(name, value);
    return asServer(() => postOps(new Request(new URL(String(input), "https://app.test"), { ...init, headers })));
  }) as typeof fetch;
  /** No server Undo record in this test: the phone's own token performs the Undo. */
  const noUndoServer = (async () => new Response(JSON.stringify({ error: "not_found" }),
    { status: 404, headers: { "content-type": "application/json" } })) as typeof fetch;

  let rtl: Rtl;
  let blocks: Blocks;

  beforeAll(async () => {
    admin = adminClient();
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_TEST_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_TEST_ANON_KEY;
    Object.assign(globalThis, PHONE);
    // After the window exists, so React DOM and Testing Library see a browser.
    rtl = await import("@testing-library/react");
    blocks = await import("@/components/coach/blocks");
  });

  // A fresh user and a fresh phone for every test: nothing one test logs is seen by the next.
  beforeEach(async () => asServer(async () => {
    const email = `gut-checkin-${crypto.randomUUID()}@meal-companion.test`;
    const password = `pw-${crypto.randomUUID()}`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("no user");
    userId = created.data.user.id;
    client = anonClient();
    const signedIn = await client.auth.signInWithPassword({ email, password });
    if (signedIn.error) throw signedIn.error;
    cookie = await cookieHeaderFor(client);
  }).then(async () => {
    localStorage.clear();
    globalThis.indexedDB = new IDBFactory();
    h = await resetTestAccount(userId);
    __resetStoreCache();
  }));

  afterEach(async () => {
    rtl.cleanup();
    if (userId) await asServer(() => admin.auth.admin.deleteUser(userId));
  });

  /** Render the card the coach sent, tap one state, and return the action the tap queued. */
  function tapCard(label: RegExp): CoachAction {
    const queued: CoachAction[] = [];
    const ctx = blockContext({ tz: TZ, applyAction: (action) => { queued.push(action); } });
    const card = blocks.renderBlock({ kind: "gut_checkin", v: 1, id: `gut-${crypto.randomUUID()}`, date }, ctx);
    expect(card, "the coach's gut_checkin block renders a card").not.toBeNull();
    const view = rtl.render(card!);
    rtl.fireEvent.click(view.getByRole("button", { name: label }));
    // One tap, one action: a second tap on the spent card queues nothing.
    for (const button of view.queryAllByRole("button")) rtl.fireEvent.click(button);
    expect(queued).toHaveLength(1);
    return queued[0];
  }

  /** The outbox sends one op per row per push (A165): push until the phone has nothing queued. */
  async function pushAll(): Promise<void> {
    for (let pass = 0; pass < 5 && (await allOps(h)).length > 0; pass++) await pushOutbox(h, { fetchFn: syncFetch });
    expect(await allOps(h), "the outbox drained").toEqual([]);
  }

  const serverRow = () => asServer(async () => {
    const { data, error } = await admin.from("gut_log").select("id, state, local_date, deleted_at")
      .eq("user_id", userId).eq("local_date", date).maybeSingle();
    if (error) throw error;
    return data;
  });

  const coachSees = () => asServer(() => makeExecutors(
    defaultPorts(client, admin, () => crypto.randomUUID(), { tz: TZ, date }),
  ).get_recent_gut_log(userId, { days: 7 }));

  const weekGut = () => computeWeekStats([resolveStripDay(loadStore(), date)], date).gut;

  it("has a producer in the app (the audit's repro)", () => {
    const out = execSync(
      `grep -rnE "enqueue\\([^)]*gut_log|entity: *\\"gut_log\\"|from\\(\\"gut_log\\"\\)\\.(insert|upsert)|logGut|saveGut|GutCheck" app components lib --include=*.ts --include=*.tsx || true`,
      { encoding: "utf8" });
    expect(out.trim(), "no producer found").not.toBe("");
  });

  it("logs a tapped check-in: gut_log, the day's gut, the coach tool, the summary and the Week page", async () => {
    const action = tapCard(/iffy/i);
    expect(action).toMatchObject({ kind: "log_gut", date, state: "iffy" });

    const applied = await applyCoachAction(action, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer });
    expect(applied.status).toBe("applied");
    expect(getDay(date)?.gut).toBe("iffy");

    await pushAll();
    expect(await serverRow()).toMatchObject({ state: "iffy", local_date: date, deleted_at: null });
    expect(await coachSees()).toEqual([{ local_date: date, state: "iffy", note: null }]);
    expect(weekGut()).toEqual({ good: 0, iffy: 1, flare: 0 });
  });

  it("Undo takes it back everywhere, and a later check-in for the same day logs again", async () => {
    const first = tapCard(/good/i);
    const applied = await applyCoachAction(first, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer });
    if (applied.status !== "applied") throw new Error(applied.reason);
    await pushAll();
    expect(await serverRow()).toMatchObject({ state: "good", deleted_at: null });

    await undoCoachAction(first.actionId, applied.token, { fetchImpl: noUndoServer });
    expect(getDay(date)?.gut).toBeUndefined();
    await pushAll();
    expect((await serverRow())?.deleted_at).not.toBeNull();
    expect(await coachSees()).toEqual([]);
    expect(weekGut()).toBeNull();

    const again = tapCard(/flare/i);
    expect((await applyCoachAction(again, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer })).status).toBe("applied");
    await pushAll();
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });
    expect(await coachSees()).toEqual([{ local_date: date, state: "flare", note: null }]);
    expect(weekGut()).toEqual({ good: 0, iffy: 0, flare: 1 });
  });

  it("a second check-in the same day replaces the first, and its Undo brings the first back", async () => {
    const first = tapCard(/good/i);
    expect((await applyCoachAction(first, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer })).status).toBe("applied");
    const second = tapCard(/flare/i);
    const applied = await applyCoachAction(second, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer });
    if (applied.status !== "applied") throw new Error(applied.reason);
    await pushAll();
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });

    await undoCoachAction(second.actionId, applied.token, { fetchImpl: noUndoServer });
    expect(getDay(date)?.gut).toBe("good");
    await pushAll();
    expect(await serverRow()).toMatchObject({ state: "good", deleted_at: null });
  });

  // The real GET /api/sync/changes, as this test's user.
  const pullFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("cookie", cookie);
    for (const [name, value] of Object.entries(accountHeaderFromCookie(cookie))) headers.set(name, value);
    return asServer(() => getChanges(new Request(new URL(String(input), "https://app.test"), { ...init, headers })));
  }) as typeof fetch;

  it("can log again after Undo and a normal pull", async () => {
    const first = tapCard(/good/i);
    const applied = await applyCoachAction(first, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer });
    if (applied.status !== "applied") throw new Error(applied.reason);
    await pushAll();
    await undoCoachAction(first.actionId, applied.token, { fetchImpl: noUndoServer });
    await pushAll();
    const tombstone = await serverRow();
    expect(tombstone?.deleted_at).not.toBeNull();

    // The real sync_changes feed returns current:null for a deleted row.
    await pullChanges(h, undefined, { fetchFn: pullFetch });
    expect(await allRows(h, "gut_log")).toEqual([]);
    const second = tapCard(/flare/i);
    expect((await applyCoachAction(second, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer })).status).toBe("applied");
    await pushAll();
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });
  });

  it("first tap updates an existing legacy-id row, even before this phone's initial pull", async () => {
    await asServer(async () => {
      const { error } = await admin.from("gut_log").insert({
        id: crypto.randomUUID(), user_id: userId, local_date: date, tz: TZ, state: "good"
      });
      if (error) throw error;
    });
    const action = tapCard(/flare/i);
    expect((await applyCoachAction(action, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer })).status).toBe("applied");
    const pushed = await pushOutbox(h, { fetchFn: syncFetch });
    expect(pushed.errored).toBe(0);
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });

    // After a pull the phone holds the server's row only, and the next tap updates it in one push.
    await pullChanges(h, undefined, { fetchFn: pullFetch });
    const legacy = (await serverRow())?.id;
    expect((await allRows(h, "gut_log")).map((row) => row.id)).toEqual([legacy]);
    expect(getDay(date)?.gut).toBe("flare");
    const again = tapCard(/iffy/i);
    expect((await applyCoachAction(again, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer })).status).toBe("applied");
    expect((await pushOutbox(h, { fetchFn: syncFetch })).errored).toBe(0);
    expect(await serverRow()).toMatchObject({ id: legacy, state: "iffy", deleted_at: null });
    expect(await allOps(h)).toEqual([]);
  });

  it("first tap revives a deleted legacy-id row for the day in one push", async () => {
    await asServer(async () => {
      const { error } = await admin.from("gut_log").insert({
        id: crypto.randomUUID(), user_id: userId, local_date: date, tz: TZ, state: "good",
        deleted_at: new Date().toISOString(),
      });
      if (error) throw error;
    });
    const action = tapCard(/flare/i);
    expect((await applyCoachAction(action, { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer })).status).toBe("applied");
    expect((await pushOutbox(h, { fetchFn: syncFetch })).errored).toBe(0);
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });
  });
});
