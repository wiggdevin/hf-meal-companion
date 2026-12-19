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
// @ts-expect-error jsdom ships no types here.
const { JSDOM } = (await import("jsdom")) as { JSDOM: new (h: string, o: { url: string }) => { window: Window & typeof globalThis } };
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://app.test/" });
const PHONE = { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage };
async function asServer<T>(work: () => Promise<T>): Promise<T> {
  for (const key of Object.keys(PHONE)) delete (globalThis as Record<string, unknown>)[key];
  try { return await work(); } finally { Object.assign(globalThis, PHONE); }
}
const cookieHeaderFor = async (client: SupabaseClient) => {
  const s = (await client.auth.getSession()).data.session!;
  const seed = new Request("https://app.test/seed");
  await createRequestClient(seed).auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
  return cookieJar(seed).map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ");
};

run("gut check-in through the coach card (F-031)", () => {
  const date = new Date().toISOString().slice(0, 10);
  let admin: SupabaseClient; let client: SupabaseClient; let h: AccountHandle;
  let userId = ""; let cookie = "";
  let rtl: typeof import("@testing-library/react");
  let blocks: typeof import("@/components/coach/blocks");

  const apiFetch = (fn: (req: Request) => Promise<Response>) => (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers); headers.set("cookie", cookie);
    for (const [k, v] of Object.entries(accountHeaderFromCookie(cookie))) headers.set(k, v);
    return asServer(() => fn(new Request(new URL(String(input), "https://app.test"), { ...init, headers })));
  }) as typeof fetch;
  const syncFetch = apiFetch(postOps); const pullFetch = apiFetch(getChanges);
  const noUndoServer = (async () => new Response(JSON.stringify({ error: "not_found" }),
    { status: 404, headers: { "content-type": "application/json" } })) as typeof fetch;
  const pushAll = async () => {
    for (let i = 0; i < 5 && (await allOps(h)).length > 0; i++) await pushOutbox(h, { fetchFn: syncFetch });
    expect(await allOps(h), "the outbox drained").toEqual([]);
  };
  const serverRow = () => asServer(async () => {
    const { data, error } = await admin.from("gut_log").select("id, state, local_date, deleted_at")
      .eq("user_id", userId).eq("local_date", date).maybeSingle();
    if (error) throw error; return data;
  });
  const seedLegacy = (deletedAt?: string) => asServer(async () => {
    const { error } = await admin.from("gut_log").insert({ id: crypto.randomUUID(), user_id: userId,
      local_date: date, tz: TZ, state: "good", ...(deletedAt ? { deleted_at: deletedAt } : {}) });
    if (error) throw error;
  });
  const coachSees = () => asServer(() => makeExecutors(
    defaultPorts(client, admin, () => crypto.randomUUID(), { tz: TZ, date })).get_recent_gut_log(userId, { days: 7 }));
  const weekGut = () => computeWeekStats([resolveStripDay(loadStore(), date)], date).gut;
  const tapAndApply = async (label: RegExp) => {
    const queued: CoachAction[] = [];
    const card = blocks.renderBlock({ kind: "gut_checkin", v: 1, id: `gut-${crypto.randomUUID()}`, date },
      blockContext({ tz: TZ, applyAction: (a) => { queued.push(a); } }));
    expect(card, "the coach's gut_checkin block renders a card").not.toBeNull();
    const view = rtl.render(card!);
    rtl.fireEvent.click(view.getByRole("button", { name: label }));
    for (const btn of view.queryAllByRole("button")) rtl.fireEvent.click(btn);
    expect(queued).toHaveLength(1);
    const res = await applyCoachAction(queued[0], { owner: h.userId, rules: STAMP, tz: TZ, fetchImpl: noUndoServer });
    if (res.status !== "applied") throw new Error(res.reason);
    return { action: queued[0], token: res.token };
  };
  const undo = (id: string, tok: Awaited<ReturnType<typeof tapAndApply>>["token"]) =>
    undoCoachAction(id, tok, { fetchImpl: noUndoServer });

  beforeAll(async () => {
    admin = adminClient();
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.SUPABASE_TEST_URL;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_TEST_ANON_KEY;
    Object.assign(globalThis, PHONE);
    rtl = await import("@testing-library/react"); blocks = await import("@/components/coach/blocks");
  });
  beforeEach(async () => {
    await asServer(async () => {
      const email = `gut-checkin-${crypto.randomUUID()}@meal-companion.test`;
      const password = `pw-${crypto.randomUUID()}`;
      const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (created.error || !created.data.user) throw created.error ?? new Error("no user");
      userId = created.data.user.id; client = anonClient();
      const signed = await client.auth.signInWithPassword({ email, password });
      if (signed.error) throw signed.error; cookie = await cookieHeaderFor(client);
    });
    localStorage.clear(); globalThis.indexedDB = new IDBFactory();
    h = await resetTestAccount(userId); __resetStoreCache();
  });
  afterEach(async () => { rtl.cleanup(); if (userId) await asServer(() => admin.auth.admin.deleteUser(userId)); });

  it("has a producer in the app (the audit's repro)", () => {
    const pat = `enqueue\\([^)]*gut_log|entity: *\\"gut_log\\"|from\\(\\"gut_log\\"\\)\\.(insert|upsert)|logGut|saveGut|GutCheck`;
    expect(execSync(`grep -rnE "${pat}" app components lib --include=*.ts --include=*.tsx || true`,
      { encoding: "utf8" }).trim(), "no producer found").not.toBe("");
  });
  it("logs a tapped check-in across gut_log, day, coach tool, summary, and Week page", async () => {
    expect((await tapAndApply(/iffy/i)).action).toMatchObject({ kind: "log_gut", date, state: "iffy" });
    expect(getDay(date)?.gut).toBe("iffy"); await pushAll();
    expect(await serverRow()).toMatchObject({ state: "iffy", local_date: date, deleted_at: null });
    expect(await coachSees()).toEqual([{ local_date: date, state: "iffy", note: null }]);
    expect(weekGut()).toEqual({ good: 0, iffy: 1, flare: 0 });
  });
  it("Undo removes it everywhere and allows logging again", async () => {
    const first = await tapAndApply(/good/i); await pushAll();
    expect(await serverRow()).toMatchObject({ state: "good", deleted_at: null });
    await undo(first.action.actionId, first.token); expect(getDay(date)?.gut).toBeUndefined(); await pushAll();
    expect((await serverRow())?.deleted_at).not.toBeNull(); expect(await coachSees()).toEqual([]); expect(weekGut()).toBeNull();
    await tapAndApply(/flare/i); await pushAll();
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });
    expect(await coachSees()).toEqual([{ local_date: date, state: "flare", note: null }]);
    expect(weekGut()).toEqual({ good: 0, iffy: 0, flare: 1 });
  });
  it("replaces a check-in same day and Undo restores the first", async () => {
    await tapAndApply(/good/i); const second = await tapAndApply(/flare/i); await pushAll();
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });
    await undo(second.action.actionId, second.token); expect(getDay(date)?.gut).toBe("good"); await pushAll();
    expect(await serverRow()).toMatchObject({ state: "good", deleted_at: null });
  });
  it("can log again after Undo and a normal pull", async () => {
    const first = await tapAndApply(/good/i); await pushAll();
    await undo(first.action.actionId, first.token); await pushAll();
    expect((await serverRow())?.deleted_at).not.toBeNull();
    await pullChanges(h, undefined, { fetchFn: pullFetch }); expect(await allRows(h, "gut_log")).toEqual([]);
    await tapAndApply(/flare/i); await pushAll();
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });
  });
  it("updates or revives existing legacy-id rows in one push", async () => {
    await seedLegacy(); await tapAndApply(/flare/i);
    expect((await pushOutbox(h, { fetchFn: syncFetch })).errored).toBe(0);
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });
    await pullChanges(h, undefined, { fetchFn: pullFetch });
    const legacy = (await serverRow())?.id;
    expect((await allRows(h, "gut_log")).map((r) => r.id)).toEqual([legacy]);
    expect(getDay(date)?.gut).toBe("flare");
    await tapAndApply(/iffy/i); expect((await pushOutbox(h, { fetchFn: syncFetch })).errored).toBe(0);
    expect(await serverRow()).toMatchObject({ id: legacy, state: "iffy", deleted_at: null });
    expect(await allOps(h)).toEqual([]);
  });
  it("revives a deleted legacy-id row for the day in one push", async () => {
    await seedLegacy(new Date().toISOString()); await tapAndApply(/flare/i);
    expect((await pushOutbox(h, { fetchFn: syncFetch })).errored).toBe(0);
    expect(await serverRow()).toMatchObject({ state: "flare", deleted_at: null });
  });
});
