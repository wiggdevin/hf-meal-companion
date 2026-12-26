/** Membership emails: suppression first, one email per notice, and no address in a log or an error. */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noticeEmail, sendDueNotices } from "@/lib/server/delivery/notices";
import { createResendSender, resendSender, type Email, type EmailSender, type SendOutcome } from "@/lib/server/delivery/resend";
import { addressHash, isSuppressed, suppress } from "@/lib/server/delivery/suppression";
import { HAS_BRANCH, HAS_DB, adminClient, runSql } from "../helpers/supabase";
import { readDown, readMig } from "../migrations/_sql-read";

const MARKER = "marker-person";
const DAY = 86_400_000;
const at = (days: number) => new Date(Math.floor(Date.now() / 1000) * 1000 + days * DAY).toISOString();
const ENV = { MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "development" };

const logged: unknown[][] = [];
beforeEach(() => {
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args); });
  }
});
afterEach(() => {
  const seen = logged.flat().map((v) => (v instanceof Error ? `${v.stack} ${JSON.stringify(v)}` : JSON.stringify(v))).join("\n");
  vi.restoreAllMocks();
  expect(seen).not.toContain(MARKER);
});

describe("the email provider", () => {
  const email: Email = { deliveryId: randomUUID(), to: `${MARKER}@example.test`, subject: "Hello", text: "Text" };
  const answer = (status: number, body: unknown) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
  const send = (call: typeof fetch, over: Partial<Email> = {}, signal = new AbortController().signal) =>
    createResendSender({ apiKey: "re_test", from: "App <app@example.test>", replyTo: "help@example.test", fetch: call })
      .send({ ...email, ...over }, signal);

  it("sends one email with the delivery id as idempotency key and as tag", async () => {
    const call = answer(200, { id: "msg_1" });
    expect(await send(call)).toEqual({ status: "accepted", ref: "msg_1" });
    const [url, init] = call.mock.calls[0]!;
    expect([url, init?.redirect]).toEqual(["https://api.resend.com/emails", "error"]);
    expect(init?.headers).toMatchObject({ authorization: "Bearer re_test", "idempotency-key": email.deliveryId });
    expect(JSON.parse(String(init?.body))).toEqual({ from: "App <app@example.test>", to: [email.to], subject: "Hello", text: "Text",
      reply_to: "help@example.test", tags: [{ name: "app", value: "membership" }, { name: "delivery", value: email.deliveryId }] });
  });

  it.each([
    [422, "validation_error", "refused"], [400, "validation_error", "retry"], [401, "missing_api_key", "retry"],
    [403, "suspended_api_key", "retry"], [409, "concurrent_idempotent_requests", "retry"], [429, "daily_quota_exceeded", "retry"], [500, "application_error", "retry"],
  ] as const)("turns %i %s into %s, without the provider's text", async (status, name, wanted) => {
    expect(await send(answer(status, { name, message: `bad ${MARKER}` }))).toEqual({ status: wanted, code: `resend_${status}_${name}` });
  });

  it("does not take an unreadable success, a lost connection or a timeout for an answer", async () => {
    const lost = vi.fn<typeof fetch>(async () => { throw new Error(`no route for ${MARKER}`); });
    expect([await send(answer(200, {})), await send(lost), await send(lost, {}, AbortSignal.abort())]).toEqual([
      { status: "retry", code: "resend_unreadable_answer" }, { status: "retry", code: "resend_network" }, { status: "retry", code: "resend_timeout" }]);
  });

  it.each(["a@example.test,b@example.test", "A <a@example.test>", "a@example.test\r\nBcc: b@example.test", "nobody"])(
    "refuses the recipient %j without a call", async (to) => {
      const call = answer(200, { id: "msg_1" });
      expect([await send(call, { to }), call.mock.calls.length]).toEqual([{ status: "refused", code: "invalid_recipient" }, 0]);
    });

  it("is off without settings, and refuses a setup with a part missing or malformed", () => {
    const whole = { RESEND_API_KEY: "re_x", MEMBERSHIP_EMAIL_FROM: "a@example.test", RESEND_WEBHOOK_SECRET: `whsec_${"A".repeat(32)}` };
    expect([resendSender({}), resendSender(whole) === null]).toEqual([null, false]);
    for (const name of Object.keys(whole) as (keyof typeof whole)[]) {
      expect(() => resendSender({ ...whole, [name]: "" })).toThrow(`${name} is missing`);
      expect(() => resendSender({ [name]: whole[name] })).toThrow(/is missing/);
    }
    expect(() => resendSender({ ...whole, RESEND_WEBHOOK_SECRET: "whsec_short" })).toThrow(/RESEND_WEBHOOK_SECRET is missing or malformed/);
  });
});

describe("the texts", () => {
  it.each(["payment_failed", "cancel_scheduled", "membership_ended"] as const)("%s names the day and the page, and no amount", (template) => {
    const { subject, text } = noticeEmail(template, "2040-01-05T23:30:00Z", "https://app.test/settings");
    expect(text).toContain("January 5, 2040");
    expect(text).toContain("\n\nhttps://app.test/settings\n");
    expect(subject + text).not.toMatch(/[$€£]|\bprice/i);
  });
});

it.each([["off", { MEMBERSHIP_ENABLED: "" }], ["in a preview", { VERCEL_ENV: "preview" }]])("with membership %s nothing is read or sent", async (_name, env) => {
  const none = new Proxy({}, { get: () => { throw new Error("used"); } });
  expect(await sendDueNotices({ admin: none as never, sender: none as never, deadline: Infinity, env: { ...ENV, ...env } }))
    .toEqual({ sent: 0, suppressed: 0, failed: 0, retried: 0 });
});

describe.skipIf(!HAS_BRANCH || !HAS_DB)("due notices on the migrated schema", () => {
  const admin = HAS_BRANCH ? adminClient() : (null as never);
  const members: { user: string; email: string; customer: string; id: string }[] = [];
  type State = { state?: string; failed?: string; grace?: string; paid?: string; cancel?: boolean; ended?: string; access?: boolean; mode?: string; confirmed?: boolean };
  const lit = (v: string | undefined) => (v === undefined ? "null" : `'${v}'`);

  const addSubscription = (customer: string, s: State) => runSql(`insert into public.billing_subscriptions (customer_id, provider, mode,
    subscription_ref, price_ref, tier, state, paid_through, cancel_at_end, started_at, payment_failed_at, grace_until, ended_at, provider_updated_at)
    values ('${customer}', 'fake', '${s.mode ?? "test"}', 't-${randomUUID()}', 'price_1', 'individual', '${s.state ?? "active"}', ${lit(s.paid)},
      ${s.cancel ?? false}, '${at(-40)}', ${lit(s.failed)}, ${lit(s.grace)}, ${lit(s.ended)}, '${at(-1)}') returning id`).split("\n")[0]!;
  function member(s: State = {}) {
    const user = randomUUID();
    const email = `${MARKER}-${user}@example.test`;
    runSql(`insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token, reauthentication_token, created_at, updated_at)
      values ('00000000-0000-0000-0000-000000000000', '${user}', 'authenticated', 'authenticated', '${email}', ${s.confirmed === false ? "null" : "now()"}, '', '', '', '', '', '', '', '', now(), now())`);
    const customer = runSql(`insert into public.billing_customers (account_id, provider, customer_ref, mode)
      values ('${user}', 'fake', 't-${user}', '${s.mode ?? "test"}') returning id`).split("\n")[0]!;
    const id = addSubscription(customer, s);
    if (s.access !== false) {
      runSql(`insert into public.billing_entitlements (user_id, feature, source_ref, mode, source_kind, valid_from, valid_until)
        values ('${user}', 'advanced_reports', '${id}', '${s.mode ?? "test"}', 'subscription', '${at(-40)}', '${at(1)}')`);
    }
    const m = { user, email, customer, id };
    members.push(m);
    return m;
  }
  const inGrace = { state: "grace", failed: at(-1), grace: at(6) };

  /** Records what goes out to this file's members. Other suites may have notices due in the same database. */
  function outbox(answer: (e: Email) => SendOutcome | Promise<SendOutcome> = (e) => ({ status: "accepted", ref: `msg_${e.deliveryId}` })) {
    const mails: Email[] = [];
    const sender: EmailSender = { send: async (e) => {
      if (!members.some((m) => m.email === e.to)) return { status: "retry", code: "not_ours" };
      mails.push(e);
      return answer(e);
    } };
    return { mails, sender, run: () => sendDueNotices({ admin, sender, deadline: Date.now() + 20_000, env: ENV }) };
  }
  const rows = (m: { user: string }) => runSql(`select template || ':' || state || ':' || attempts || ':' || coalesce(error_code, '-')
    from public.email_deliveries where user_id = '${m.user}' order by 1`).split("\n").filter(Boolean);
  const lapse = (m: { user: string }, age = "0") => runSql(`update public.email_deliveries set lease_until = now() - interval '1 second',
    created_at = created_at - interval '${age} hours' where user_id = '${m.user}'`);

  afterEach(() => {
    if (members.length === 0) return;
    const list = (pick: (m: (typeof members)[number]) => string) => members.map((m) => `'${pick(m)}'`).join(",");
    runSql(`delete from public.email_suppressions where address_hash in (${list((m) => addressHash(m.email))});
      delete from public.billing_subscriptions where customer_id in (${list((m) => m.customer)});
      delete from public.billing_customers where id in (${list((m) => m.customer)});
      delete from auth.users where id in (${list((m) => m.user)})`);
    members.length = 0;
  });

  it.each([
    ["a failed payment", inGrace, ["Your JADOS payment did not go through"]],
    ["a cancellation at the end of the period", { cancel: true, paid: at(10) }, ["Your JADOS membership will not renew"]],
    ["an ended membership", { state: "expired", paid: at(-1), ended: at(-1) }, ["Your JADOS membership has ended"]],
    ["a running membership", { paid: at(10) }, []],
    ["a grace period that is over", { ...inGrace, grace: at(-0.1) }, []],
    ["a membership that ended long ago", { state: "expired", ended: at(-4) }, []],
    ["a first payment that was never made", { state: "expired", ended: at(-1), access: false }, []],
    ["the other provider mode", { ...inGrace, mode: "live" }, []],
  ] as [string, State, string[]][])("for %s: the right emails, once, also when runs repeat and overlap", async (_name, state, subjects) => {
    const m = member(state);
    const box = outbox();
    await Promise.all([box.run(), box.run(), box.run()]);
    await box.run();
    expect(box.mails.map((e) => [e.to, e.subject])).toEqual(subjects.map((s) => [m.email, s]));
    expect(rows(m).map((r) => r.split(":")[1])).toEqual(subjects.map(() => "sent"));
  });

  it("writes again for a new failure, not for another try of the same one", async () => {
    const m = member(inGrace);
    const box = outbox();
    await box.run();
    runSql(`update public.billing_subscriptions set provider_updated_at = now(), revision = revision + 1 where id = '${m.id}'`);
    await box.run();
    expect(box.mails).toHaveLength(1);
    runSql(`update public.billing_subscriptions set payment_failed_at = '${at(-0.5)}' where id = '${m.id}'`);
    await box.run();
    expect([box.mails.length, new Set(box.mails.map((e) => e.deliveryId)).size]).toEqual([2, 2]);
  });

  it("does not say that a membership ended while another one runs", async () => {
    const m = member({ state: "expired", ended: at(-1) });
    addSubscription(m.customer, { paid: at(20) });
    const box = outbox();
    await box.run();
    expect([box.mails, rows(m)]).toEqual([[], []]);
  });

  it("sends nothing to a suppressed address, whatever its case, and looks again before a repeat", async () => {
    const [blocked, later] = [member(inGrace), member(inGrace)];
    await suppress(admin, ` ${blocked.email.toUpperCase()} `, "bounce");
    const box = outbox(() => ({ status: "retry", code: "resend_network" }));
    await box.run();
    expect([box.mails.map((e) => e.to), rows(blocked)]).toEqual([[later.email], ["payment_failed:suppressed:1:-"]]);
    await suppress(admin, later.email, "complaint");
    lapse(later);
    await box.run();
    expect([box.mails.length, rows(later)]).toEqual([1, ["payment_failed:suppressed:2:-"]]);
  });

  it("sends nothing while the suppression list cannot be read", async () => {
    const m = member(inGrace);
    const blind = new Proxy(admin, { get: (target, key) => (key === "from"
      ? (table: string) => (table === "email_suppressions" ? { select: () => ({ eq: async () => ({ data: null, error: null, count: null }) }) } : target.from(table))
      : Reflect.get(target, key)) });
    const box = outbox();
    await sendDueNotices({ admin: blind, sender: box.sender, deadline: Date.now() + 20_000, env: ENV });
    expect([box.mails, rows(m)]).toEqual([[], ["payment_failed:sending:1:not_checked"]]);
  });

  it("repeats an unclear send with the same key and text, not before its time, and not after 23 hours", async () => {
    const m = member(inGrace);
    const box = outbox(() => ({ status: "retry", code: "resend_timeout" }));
    await box.run();
    await box.run();
    expect([box.mails.length, rows(m)]).toEqual([1, ["payment_failed:sending:1:resend_timeout"]]);
    lapse(m);
    await box.run();
    expect(box.mails[1]).toEqual(box.mails[0]);
    lapse(m, "24");
    await box.run();
    expect([box.mails.length, rows(m)]).toEqual([2, ["payment_failed:unknown:2:resend_timeout"]]);
  });

  it("does not repeat an unclear send once the payment went through", async () => {
    const m = member(inGrace);
    const box = outbox(() => ({ status: "retry", code: "resend_timeout" }));
    await box.run();
    runSql(`update public.billing_subscriptions set state = 'active', payment_failed_at = null, grace_until = null where id = '${m.id}'`);
    lapse(m);
    await box.run();
    expect(box.mails).toHaveLength(1);
  });

  it("one email that fails, or throws, does not stop the others", async () => {
    const [bad, broken, good] = [member(inGrace), member(inGrace), member(inGrace)];
    const box = outbox((e) => {
      if (e.to === broken.email) throw new Error(`cannot send to ${e.to}`);
      return e.to === bad.email ? { status: "refused", code: "resend_422_validation_error" } : { status: "accepted", ref: `msg_${e.deliveryId}` };
    });
    await box.run();
    expect([rows(bad), rows(broken), rows(good)]).toEqual([["payment_failed:failed:1:resend_422_validation_error"],
      ["payment_failed:sending:1:not_checked"], ["payment_failed:sent:1:-"]]);
  });

  it("does not write to an unconfirmed address, and forgets a deleted account", async () => {
    const [unconfirmed, gone] = [member({ ...inGrace, confirmed: false }), member(inGrace)];
    const box = outbox();
    await box.run();
    expect([box.mails.map((e) => e.to), rows(unconfirmed)]).toEqual([[gone.email], ["payment_failed:failed:1:no_address"]]);
    await suppress(admin, gone.email, "bounce");
    runSql(`set role service_role; select public.delete_account('${gone.user}')`);
    expect([rows(gone), await isSuppressed(admin, gone.email)]).toEqual([[], true]);
    await box.run();
    expect(box.mails).toHaveLength(1);
  });

  it("keeps a complaint when a bounce follows, and stores no address", async () => {
    const m = member();
    const stored = () => runSql(`select reason || ':' || s::text from public.email_suppressions s where address_hash = '${addressHash(m.email)}'`);
    for (const [reason, kept] of [["bounce", "bounce"], ["complaint", "complaint"], ["bounce", "complaint"]] as const) {
      await suppress(admin, m.email, reason);
      expect(stored()).toMatch(new RegExp(`^${kept}:`));
    }
    expect(stored()).not.toContain(MARKER);
  });

  it("gives no user role a table or the function, and only account rows can be deleted", () => {
    expect(runSql(`select c.relname || ':' || string_agg(r.role || '-' || p.priv, ',' order by r.role, p.priv) from pg_class c
      cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
      cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
      where c.relnamespace = 'public'::regnamespace and c.relname in ('email_deliveries', 'email_suppressions') and c.relforcerowsecurity
        and has_table_privilege(r.role, c.oid, p.priv) group by c.relname order by 1`).split("\n")).toEqual([
      "email_deliveries:service_role-DELETE,service_role-INSERT,service_role-SELECT,service_role-UPDATE",
      "email_suppressions:service_role-INSERT,service_role-SELECT,service_role-UPDATE"]);
    expect(runSql(`select string_agg(r.role, ',') from (values ('anon'), ('authenticated'), ('service_role')) r(role)
      where has_function_privilege(r.role, 'public.membership_claim_notice(text, integer)', 'execute')`)).toBe("service_role");
  });

  it("the down migration refuses while rows exist, then removes everything and lets the up run again", async () => {
    const strip = (sql: string) => sql.replace(/^set local .*$/gm, "");
    const FILE = "20270201090100_email_delivery.sql";
    const [up, down] = [strip(readMig(FILE)), strip(readDown(FILE))];
    await suppress(admin, member().email, "bounce");
    expect(() => runSql(`begin; delete from public.email_deliveries; ${down}; rollback;`)).toThrow(/email_suppressions holds rows/);
    const left = "select 'left:' || count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'email\\_%'";
    const out = runSql(`begin; set local app.allow_down_data_loss = 'on'; ${down}; ${left}; ${up}; ${left}; rollback;`);
    expect(out.split("\n").filter((l) => l.startsWith("left:"))).toEqual(["left:0", "left:2"]);
  });
});
