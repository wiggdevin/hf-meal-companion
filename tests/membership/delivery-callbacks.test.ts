/** Reports from the email provider: signature first, only our own emails, safe to repeat and to reorder. */
import "../tenancy/local-only";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signatureOk } from "@/lib/server/delivery/callbacks";
import { webhookSecrets } from "@/lib/server/delivery/resend";
import { addressHash, isSuppressed } from "@/lib/server/delivery/suppression";
import { HAS_BRANCH, HAS_DB, adminClient as branchAdmin, runSql } from "../helpers/supabase";

const state = vi.hoisted(() => ({ admin: null as SupabaseClient | null, calls: 0 }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { state.calls += 1; return state.admin; } }));
const { POST } = await import("@/app/api/ops/v1/events/delivery/route");

const MARKER = "marker-person";
const [SECRET, OLD, OTHER] = [0, 1, 2].map(() => `whsec_${randomBytes(24).toString("base64")}`) as [string, string, string];
const seconds = (ago = 0) => String(Math.floor(Date.now() / 1000) - ago);
const sign = (body: string, secret = SECRET, timestamp = seconds()) => ({ "svix-id": "msg_1", "svix-timestamp": timestamp,
  "svix-signature": `v1a,xx v1,${createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`msg_1.${timestamp}.${body}`).digest("base64")}` });
const post = (body: string, headers: Record<string, string> = sign(body)) =>
  POST(new Request("https://app.test/api/ops/v1/events/delivery", { method: "POST", body, headers }));
const report = (type: string, delivery: string, to: unknown, over: Record<string, unknown> = {}) => JSON.stringify({ type, created_at: "2040-01-01T00:00:00Z",
  data: { email_id: `msg_${delivery}`, from: "App <app@example.test>", to, subject: `Hi ${MARKER} 🥕`, tags: { app: "membership", delivery }, ...over } });

const logged: unknown[][] = [];
beforeEach(() => {
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args); });
  }
  state.calls = 0;
  state.admin = HAS_BRANCH ? branchAdmin() : null;
  for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "development"], ["RESEND_WEBHOOK_SECRET", SECRET],
    ["OPS_KEY_RELEASE", "k".repeat(40)]]) vi.stubEnv(k!, v!);
});
afterEach(() => {
  const seen = logged.flat().map((v) => (v instanceof Error ? `${v.stack} ${JSON.stringify(v)}` : JSON.stringify(v))).join("\n");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  expect(seen).not.toContain(MARKER);
});

describe("the signature", () => {
  const body = report("email.delivered", randomUUID(), [`${MARKER}@example.test`]);

  it("matches the published example of the signing scheme", () => {
    const headers = new Headers({ "svix-id": "msg_p5jXN8AQM9LWM0D4loKWxJek", "svix-timestamp": "1614265330", "svix-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" });
    expect(signatureOk(Buffer.from('{"test": 2432232314}'), headers, ["whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"], 1614265330_000)).toBe(true);
  });

  it.each([["switched off", { MEMBERSHIP_ENABLED: "" }], ["a preview", { VERCEL_ENV: "preview" }]])("answers 404 when %s, before any query", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect([(await post(body)).status, state.calls]).toEqual([404, 0]);
  });

  it.each<[string, () => [string, Record<string, string>]]>([
    ["no signature", () => [body, {}]],
    ["another secret", () => [body, sign(body, OTHER)]],
    ["a changed body", () => [`${body} `, sign(body)]],
    ["an old signature", () => [body, sign(body, SECRET, seconds(301))]],
    ["one from the future", () => [body, sign(body, SECRET, seconds(-301))]],
    ["another version of the scheme", () => [body, { ...sign(body), "svix-signature": sign(body)["svix-signature"].replace("v1,", "v2,") }]],
    ["an operations key", () => [body, { authorization: `Bearer ${"k".repeat(40)}` }]],
  ])("refuses %s without a query and without repeating the body", async (_name, make) => {
    const res = await post(...make());
    expect([res.status, await res.json(), state.calls]).toEqual([400, { error: "invalid_signature", message: "The signature does not match." }, 0]);
  });

  it("refuses a body over the limit and one that is not JSON", async () => {
    expect([(await post("x".repeat(256 * 1024 + 1))).status, (await post(`{"${MARKER}`)).status]).toEqual([413, 400]);
  });

  it("answers 500 while no secret is set, so that nothing is lost", async () => {
    vi.stubEnv("RESEND_WEBHOOK_SECRET", "");
    expect([(await post(body)).status, state.calls]).toEqual([500, 0]);
  });

  it("takes the previous secret too while it is being replaced", () => {
    const secrets = webhookSecrets({ RESEND_WEBHOOK_SECRET: SECRET, RESEND_WEBHOOK_SECRET_PREVIOUS: OLD });
    const ok = (secret: string) => signatureOk(Buffer.from(body), new Headers(sign(body, secret)), secrets);
    expect([ok(SECRET), ok(OLD), ok(OTHER)]).toEqual([true, true, false]);
    expect(() => webhookSecrets({ RESEND_WEBHOOK_SECRET: SECRET, RESEND_WEBHOOK_SECRET_PREVIOUS: "whsec_short" })).toThrow(/malformed/);
  });
});

describe.skipIf(!HAS_BRANCH || !HAS_DB)("a report on the migrated schema", () => {
  const sent: { user: string; id: string; email: string }[] = [];
  function delivery(from = "sent") {
    const user = randomUUID();
    const email = `${MARKER}-${user}@example.test`;
    runSql(`insert into auth.users (id, email) values ('${user}', '${email}')`);
    const id = runSql(`insert into public.email_deliveries (user_id, template, notice_key, state, lease_until)
      values ('${user}', 'payment_failed', 't-${user}', '${from}', now()) returning id`).split("\n")[0]!;
    const d = { user, id, email };
    sent.push(d);
    return d;
  }
  const stateOf = (d: { id: string }) => runSql(`select state from public.email_deliveries where id = '${d.id}'`);
  const stop = (d: { email: string }) => runSql(`select reason from public.email_suppressions where address_hash = '${addressHash(d.email)}'`);
  afterEach(() => {
    if (sent.length === 0) return;
    runSql(`delete from public.email_suppressions where address_hash in (${sent.map((d) => `'${addressHash(d.email)}'`).join(",")});
      delete from auth.users where id in (${sent.map((d) => `'${d.user}'`).join(",")})`);
    sent.length = 0;
  });

  it.each([
    ["email.delivered", {}, "delivered", ""], ["email.failed", {}, "failed", ""],
    ["email.bounced", { bounce: { type: "Permanent", message: MARKER } }, "bounced", "bounce"], ["email.bounced", {}, "bounced", "bounce"],
    ["email.bounced", { bounce: { type: "Temporary" } }, "sent", ""], ["email.complained", {}, "complained", "complaint"],
    ["email.suppressed", {}, "suppressed", "bounce"], ["email.opened", {}, "sent", ""],
  ])("%s %j gives %s and suppresses %j, also when it repeats", async (type, over, wanted, reason) => {
    const d = delivery();
    for (let i = 0; i < 2; i += 1) {
      const res = await post(report(type, d.id, [d.email], over));
      expect([res.status, await res.json(), stateOf(d), stop(d)]).toEqual([200, { received: true }, wanted, reason]);
    }
  });

  it("ends the same way in any order, and a complaint stays", async () => {
    const reports = ["email.delivered", "email.bounced", "email.complained"];
    for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0]]) {
      const d = delivery("sending");
      for (const i of order) expect((await post(report(reports[i]!, d.id, [d.email]))).status).toBe(200);
      expect([stateOf(d), stop(d)]).toEqual(["complained", "complaint"]);
    }
  });

  it("settles a send that never got an answer, so that it is not repeated", async () => {
    for (const from of ["sending", "unknown"]) {
      const d = delivery(from);
      await post(report("email.delivered", d.id, [d.email]));
      expect(stateOf(d)).toBe("delivered");
    }
  });

  it("leaves an email of another product alone, and takes tags as a list too", async () => {
    const d = delivery();
    for (const tags of [undefined, {}, { app: "other", delivery: d.id }, { delivery: d.id }, { app: "membership", delivery: "1" }]) {
      expect((await post(report("email.complained", d.id, [d.email], { tags }))).status).toBe(200);
    }
    expect([stateOf(d), stop(d)]).toEqual(["sent", ""]);
    await post(report("email.complained", d.id, [d.email], { tags: [{ name: "app", value: "membership" }, { name: "delivery", value: d.id }] }));
    expect([stateOf(d), stop(d)]).toEqual(["complained", "complaint"]);
  });

  it("suppresses the address after its account was deleted", async () => {
    const d = delivery();
    runSql(`delete from auth.users where id = '${d.user}'`);
    expect((await post(report("email.bounced", d.id, d.email))).status).toBe(200);
    expect(await isSuppressed(branchAdmin(), d.email)).toBe(true);
  });

  it("answers 500 when the address cannot be read or the suppression not stored, and works when it is sent again", async () => {
    const d = delivery();
    expect((await post(report("email.bounced", d.id, [d.email, "b@example.test"]))).status).toBe(500);
    const real = branchAdmin();
    state.admin = { from: (table: string) => (table === "email_suppressions"
      ? { upsert: async () => ({ error: { code: "08006", message: d.email }, status: 0 }) } : real.from(table)) } as never;
    expect([(await post(report("email.bounced", d.id, [d.email]))).status, stateOf(d)]).toEqual([500, "sent"]);
    state.admin = real;
    expect([(await post(report("email.bounced", d.id, [d.email]))).status, stateOf(d), stop(d)]).toEqual([200, "bounced", "bounce"]);
  });
});
