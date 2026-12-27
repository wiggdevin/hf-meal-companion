/** Payment events: signature first, stored once, nothing of the payload kept, and safe to send again. */
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderEvent } from "@/lib/billing/contracts";
import { acceptEvent, claimEvents, finishEvent, retryEvent, type ClaimedEvent } from "@/lib/server/billing/event-store";
import { receivePaymentEvent } from "@/lib/server/billing/webhook";
import { HAS_BRANCH, HAS_DB, adminClient as branchAdmin, runSql } from "../helpers/supabase";

const SIGNATURE = "good-signature";
const MARKER = "marker-person@example.test";
const event = (over: Partial<ProviderEvent> = {}): ProviderEvent => ({
  ref: `evt_${randomUUID()}`, type: "customer.subscription.updated", objectRef: "sub_1",
  createdAt: "2040-01-01T00:00:00.000Z", live: false, ...over,
});

const state = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(), dbDown: false, configured: true, adminCalls: 0, verified: [] as Uint8Array[],
  /** What the client reports for a 404 with no body (null) or with a list as its body ([]). */
  lost: undefined as null | [] | undefined, readDown: false,
}));
/** The table with its primary key, for the two statements the route sends. The real one is tested below. */
vi.mock("@/lib/server/admin", () => ({
  adminClient: () => {
    state.adminCalls += 1;
    return { from: (table: string) => ({
      upsert: (row: Record<string, unknown>, options: unknown) => ({ select: async () => {
        expect([table, options]).toEqual(["billing_events", { onConflict: "provider,event_ref", ignoreDuplicates: true }]);
        if (state.lost !== undefined) return { data: state.lost, error: null };
        if (state.dbDown) return { data: null, error: { code: "08006", message: `row (${JSON.stringify(row)})` } };
        const key = `${row.provider}:${row.event_ref}`;
        if (state.rows.has(key)) return { data: [], error: null };
        state.rows.set(key, row);
        return { data: [{ event_ref: row.event_ref }], error: null };
      } }),
      select: () => ({ eq: (_p: string, provider: string) => ({ eq: async (_r: string, ref: string) => {
        if (state.readDown) return { data: null, error: { code: "08006", message: ref } };
        if (state.lost !== undefined) return { data: state.lost, error: null };
        return { data: state.rows.has(`${provider}:${ref}`) ? [{ event_ref: ref }] : [], error: null };
      } }) }),
    }) };
  },
}));
/** Checks the signature as the real provider does, and fails with the payload on the error, as its SDK does. */
vi.mock("@/lib/server/billing/stripe", () => ({
  stripeProvider: () => {
    if (!state.configured) throw new Error("provider settings are missing");
    return { verifyEvent: (raw: Uint8Array, signature: string) => {
      state.verified.push(raw);
      const text = Buffer.from(raw).toString("utf8");
      if (signature !== SIGNATURE) throw Object.assign(new Error(`bad signature for ${text}`), { payload: text });
      return (JSON.parse(text) as { event: ProviderEvent }).event;
    } };
  },
}));
const { POST } = await import("@/app/api/billing/webhook/route");

const send = (body: BodyInit, signature: string | null = SIGNATURE, headers: Record<string, string> = {}) =>
  POST(new Request("https://app.test/api/billing/webhook", {
    method: "POST", body, headers: { ...(signature === null ? {} : { "stripe-signature": signature }), ...headers },
  }));
const bodyOf = (e: ProviderEvent) => JSON.stringify({ event: e, customer: { email: MARKER, name: "Zoë 🥕" } });

const logged: unknown[][] = [];
beforeEach(() => {
  Object.assign(state, { dbDown: false, lost: undefined, readDown: false, configured: true, adminCalls: 0, verified: [] });
  state.rows.clear();
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args); });
  }
  vi.stubEnv("MEMBERSHIP_ENABLED", "1");
  vi.stubEnv("VERCEL_ENV", "development");
});
afterEach(() => {
  const seen = logged.flat().map((v) => (v instanceof Error ? `${v.stack} ${JSON.stringify(v)}` : JSON.stringify(v))).join("\n");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  expect(seen).not.toContain(MARKER);
  expect(seen).not.toContain("evt_");
});

describe("POST /api/billing/webhook", () => {
  it.each([["switched off", { MEMBERSHIP_ENABLED: "" }], ["a preview", { VERCEL_ENV: "preview" }]])(
    "answers 404 in %s, before it checks or queries anything", async (_name, env) => {
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
      const res = await send(bodyOf(event()));
      expect([res.status, state.verified.length, state.adminCalls]).toEqual([404, 0, 0]);
      expect(await res.json()).toMatchObject({ error: "not_available" });
    });

  it("stores the reduced event and nothing else of the payload", async () => {
    const e = event();
    const res = await send(bodyOf(e));
    expect([res.status, await res.json(), res.headers.get("cache-control")]).toEqual([200, { received: true }, "no-store"]);
    expect([...state.rows.values()]).toEqual([{ provider: "stripe", event_ref: e.ref, event_type: e.type,
      object_ref: "sub_1", mode: "test", occurred_at: e.createdAt }]);
  });

  it("checks the signature over exactly the bytes that arrived", async () => {
    const body = `${bodyOf(event())}\r\n `;
    await send(body);
    expect(Buffer.compare(state.verified[0], Buffer.from(body, "utf8"))).toBe(0);
  });

  it.each([["wrong", "bad"], ["empty", ""], ["missing", null]])(
    "refuses a %s signature without a query and without repeating the payload", async (_name, signature) => {
      const res = await send(bodyOf(event()), signature);
      expect([res.status, state.adminCalls]).toEqual([400, 0]);
      expect(await res.json()).toEqual({ error: "invalid_signature", message: "The signature does not match." });
    });

  it("refuses a body over the limit, declared or not, before the signature check", async () => {
    const big = "x".repeat(256 * 1024 + 1);
    const stream = new Response(big).body!;
    const undeclared = await POST(new Request("https://app.test/api/billing/webhook", {
      method: "POST", body: stream, headers: { "stripe-signature": SIGNATURE }, duplex: "half",
    } as RequestInit));
    const declared = await send("{}", SIGNATURE, { "content-length": String(big.length) });
    expect([undeclared.status, declared.status, state.verified.length, state.adminCalls]).toEqual([413, 413, 0, 0]);
  });

  it("stores an event once, however often and however parallel it arrives, and answers 200 each time", async () => {
    const e = event();
    const answers = await Promise.all([1, 2, 3].map(() => send(bodyOf(e))));
    answers.push(await send(bodyOf(e)));
    expect([answers.map((r) => r.status), state.rows.size]).toEqual([[200, 200, 200, 200], 1]);
  });

  it.each([["production", false], ["development", true]])(
    "in %s takes note of an event with live=%s and does not store it", async (environment, live) => {
      vi.stubEnv("VERCEL_ENV", environment);
      expect((await send(bodyOf(event({ live })))).status).toBe(200);
      expect(state.adminCalls).toBe(0);
      await send(bodyOf(event({ live: !live })));
      expect([...state.rows.values()].map((r) => r.mode)).toEqual([live ? "test" : "live"]);
    });

  it("answers 500 when the event could not be stored, and stores it when it is sent again", async () => {
    const e = event();
    state.dbDown = true;
    expect((await send(bodyOf(e))).status).toBe(500);
    state.dbDown = false;
    expect((await send(bodyOf(e))).status).toBe(200);
    expect(state.rows.size).toBe(1);
  });

  it.each([["no body", null], ["a list as its body", [] as []]])(
    "answers 500 when the database answer was lost as a 404 with %s, and stores the event when it is sent again", async (_name, lost) => {
      const e = event();
      state.lost = lost;
      expect((await send(bodyOf(e))).status).toBe(500);
      state.lost = undefined;
      expect([(await send(bodyOf(e))).status, state.rows.size]).toEqual([200, 1]);
    });

  it("answers 500 when it cannot tell whether an event is a duplicate, and 200 once it can", async () => {
    const e = event();
    await send(bodyOf(e));
    state.readDown = true;
    expect((await send(bodyOf(e))).status).toBe(500);
    state.readDown = false;
    expect((await send(bodyOf(e))).status).toBe(200);
  });

  it("answers 500, not a refusal, when the provider is not set up", async () => {
    state.configured = false;
    expect([(await send(bodyOf(event()))).status, state.adminCalls]).toEqual([500, 0]);
  });
});

describe("receivePaymentEvent with the real provider", () => {
  const secret = `whsec_${"t".repeat(32)}`;
  const e = event({ ref: "evt_real", objectRef: "sub_real" });
  const payload = JSON.stringify({ id: e.ref, object: "event", type: e.type, livemode: false,
    created: Date.parse(e.createdAt) / 1000, data: { object: { id: e.objectRef, object: "subscription", email: MARKER } } });
  const receive = async (body: string, options: { secret?: string; timestamp?: number } = {}) => {
    const { stripeProvider } = await vi.importActual<typeof import("@/lib/server/billing/stripe")>("@/lib/server/billing/stripe");
    const accept = vi.fn(async (_event: ProviderEvent) => "stored" as const);
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret, ...options });
    const { verifyEvent } = stripeProvider({ STRIPE_SECRET_KEY: "sk_test_key1", STRIPE_WEBHOOK_SECRET: secret });
    return { result: await receivePaymentEvent(Buffer.from(body), signature, { verifyEvent, accept }), accept };
  };

  it("accepts a genuine event, reduced to its five fields", async () => {
    const { result, accept } = await receive(payload);
    expect([result, accept.mock.calls]).toEqual(["stored", [[e]]]);
  });

  it("refuses a changed body, another secret and an old signature", async () => {
    const old = Math.floor(Date.now() / 1000) - 3600;
    const tries = [await receive(`${payload} `), await receive(payload, { secret: `whsec_${"x".repeat(32)}` }),
      await receive(payload, { timestamp: old })];
    expect(tries.map((t) => [t.result, t.accept.mock.calls.length])).toEqual([["refused", 0], ["refused", 0], ["refused", 0]]);
  });
});

describe("outcomes", () => {
  it.each(["", "Applied", "no such customer", MARKER, "x".repeat(65)])("refuse %j, which is not a short code", async (outcome) => {
    await expect(finishEvent(null as never, {} as ClaimedEvent, outcome)).rejects.toThrow(/short code/);
  });
});

describe.skipIf(!HAS_BRANCH || !HAS_DB)("the event store on the migrated schema", () => {
  const PROVIDER = `t-${randomUUID()}`;
  const admin = HAS_BRANCH ? branchAdmin() : (null as never);
  const row = (e: ProviderEvent) => runSql(`select coalesce(outcome, '-') || ',' || attempts || ',' || (processed_at is not null)
    || ',' || (lease_until is not null) from public.billing_events where provider = '${PROVIDER}' and event_ref = '${e.ref}'`);
  /** Other suites leave events behind, so claim a full batch and keep our own. */
  const claim = async () => (await claimEvents(admin, { limit: 100, leaseSeconds: 60 })).filter((c) => c.provider === PROVIDER);
  const endLease = (e: ProviderEvent) =>
    runSql(`update public.billing_events set lease_until = now() - interval '1 second' where event_ref = '${e.ref}'`);
  const stored = async () => { const e = event(); await acceptEvent(admin, PROVIDER, e); return e; };
  afterEach(() => { runSql(`delete from public.billing_events where provider = '${PROVIDER}'`); });

  it("accepts an event once, and a repeat changes nothing about a finished one", async () => {
    const e = event();
    const results = await Promise.all([1, 2, 3].map(() => acceptEvent(admin, PROVIDER, e)));
    expect(results.sort()).toEqual(["duplicate", "duplicate", "stored"]);
    const [claimed] = await claim();
    expect(claimed).toEqual({ ...e, provider: PROVIDER, attempts: 1 });
    expect(await finishEvent(admin, claimed, "applied")).toBe(true);
    expect(await acceptEvent(admin, PROVIDER, { ...e, objectRef: "sub_2" })).toBe("duplicate");
    expect([row(e), await claim()]).toEqual(["applied,1,true,false", []]);
  });

  it("gives an event to one of two callers, and again once an unfinished lease ends", async () => {
    const e = await stored();
    const both = await Promise.all([claim(), claim()]);
    expect(both.flat().map((c) => c.attempts)).toEqual([1]);
    expect(await claim()).toEqual([]);
    endLease(e);
    expect((await claim()).map((c) => c.attempts)).toEqual([2]);
  });

  it("lets a caller whose event was handed out again neither finish nor delay it", async () => {
    const e = await stored();
    const [late] = await claim();
    endLease(e);
    const [current] = await claim();
    expect([await finishEvent(admin, late, "late"), await retryEvent(admin, late, new Date())]).toEqual([false, false]);
    expect(row(e)).toBe("-,2,false,true");
    expect([await finishEvent(admin, current, "applied"), await finishEvent(admin, current, "again")]).toEqual([true, false]);
    expect(await retryEvent(admin, current, new Date(0))).toBe(false);
    expect([row(e), await claim()]).toEqual(["applied,2,true,false", []]);
  });

  it("holds a delayed event back until its time", async () => {
    const e = await stored();
    const [first] = await claim();
    expect(await retryEvent(admin, first, new Date(Date.now() + 3_600_000))).toBe(true);
    expect([row(e), await claim()]).toEqual(["-,1,false,false", []]);
    runSql(`update public.billing_events set retry_at = now() - interval '1 second' where event_ref = '${e.ref}'`);
    const [second] = await claim();
    expect([second.attempts, await finishEvent(admin, second, "applied")]).toEqual([2, true]);
  });

  it("reports a failed call by its code only", async () => {
    const failed = await acceptEvent(admin, PROVIDER, event({ createdAt: MARKER })).catch((e: unknown) => e as Error);
    expect(failed).toMatchObject({ status: 500, cause: { code: "22007" } });
    expect(JSON.stringify([(failed as Error).message, (failed as Error).cause])).not.toContain(MARKER);
    await expect(claimEvents(admin, { limit: 0, leaseSeconds: 60 })).rejects.toMatchObject({ status: 500 });
  });
});
