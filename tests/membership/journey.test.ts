/**
 * A membership from the first click to its end, through the real routes, job, provider code and local database.
 * Only the provider's network is pretend. Then the same app with membership off and no membership tables.
 */
import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPaidFeature, readMembership } from "@/lib/server/billing/entitlements";
import { readDown, readMig } from "../migrations/_sql-read";
import { HAS_DB, LOCAL_READY, adminClient, authReq, cronReq, resetRateLimits, runSql, setLocalPublicEnv, type LocalAccount }
  from "../tenancy/_admin-canary-helpers";
import { createAccountPool } from "../tenancy/_admin-helpers";
import { BUYER, DAY, fakeStripe, type FakeEvent } from "./fixtures/stripe";

const app = vi.hoisted(() => ({ admin: null as unknown, provider: null as unknown, asked: [] as string[] }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { app.asked.push("database"); return app.admin; } }));
vi.mock("@/lib/server/billing/stripe", async (original) => ({
  ...(await original<typeof import("@/lib/server/billing/stripe")>()),
  stripeProvider: () => { app.asked.push("provider"); return app.provider; },
}));
import { POST as deleteAccount } from "@/app/api/account/delete/route";
import { POST as checkout } from "@/app/api/billing/checkout/route";
import { GET as ownMembership } from "@/app/api/billing/membership/route";
import { POST as webhook } from "@/app/api/billing/webhook/route";
import { GET as exportData } from "@/app/api/export/route";
import { POST as feedback } from "@/app/api/feedback/route";
import { POST as job } from "@/app/api/jobs/billing-events/route";
import { GET as report } from "@/app/api/reports/advanced/route";
import { GET as today } from "@/app/api/today/route";

const FEATURE = "advanced_reports";
const PRICE = "price_journey";
const FROM = { "x-real-ip": "10.0.0.7" };
const logged: unknown[][] = [];

beforeEach(() => {
  resetRateLimits();
  app.asked.length = 0;
  logged.length = 0;
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args); });
  }
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** The paid page as the account itself opens it, now: the status, and the error code when it is refused. */
async function openReport(account: LocalAccount): Promise<string> {
  const res = await report(authReq(account, "/api/reports/advanced", { headers: FROM }));
  const body = await res.json() as { version?: number; error?: string };
  return `${res.status} ${body.error ?? `version ${body.version}`}`;
}
const [OPEN, CLOSED] = ["200 version 1", "403 membership_required"];

describe.skipIf(!LOCAL_READY || !HAS_DB)("a membership", () => {
  const pool = createAccountPool("journey");
  const used: ReturnType<typeof fakeStripe>[] = [];
  let admin: SupabaseClient;
  beforeAll(() => { setLocalPublicEnv(); admin = adminClient(); });
  beforeEach(() => {
    for (const [name, value] of Object.entries({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "development",
      STRIPE_PRICE_INDIVIDUAL: PRICE, CRON_SECRET: "journey-job" })) vi.stubEnv(name, value);
  });
  afterAll(async () => {
    await pool.cleanup();
    // The bookkeeping outlives the accounts, and the server's own role may not delete it.
    const events = used.flatMap((stripe) => stripe.events.map((e) => `'${e.id}'`));
    const customers = used.flatMap((stripe) => stripe.events.map((e) => `'${String(e.data.object.customer)}'`));
    if (events.length === 0) return;
    const mine = `(select id from public.billing_customers where customer_ref in (${customers.join(",")}))`;
    runSql(`delete from public.billing_events where event_ref in (${events.join(",")});
      delete from public.billing_transactions where customer_id in ${mine};
      delete from public.billing_subscriptions where customer_id in ${mine};
      delete from public.billing_customers where id in ${mine}`);
  });

  /** A new account in front of a new provider. */
  async function person() {
    const stripe = fakeStripe(PRICE);
    used.push(stripe);
    Object.assign(app, { admin, provider: stripe.provider });
    const account = await pool.create("buyer");
    let sent = 0;
    const at = () => new Date(stripe.now * 1000);
    const me = {
      stripe, account,
      async buy(): Promise<{ status: number; url: string; error?: string }> {
        const res = await checkout(authReq(account, "/api/billing/checkout",
          { body: { tier: "individual", requestKey: randomUUID() }, headers: FROM }));
        return { status: res.status, ...await res.json() as { url: string } };
      },
      /** The provider delivers these events, and the job works through them. */
      async deliver(events: readonly FakeEvent[]): Promise<void> {
        for (const event of events) {
          expect((await webhook(new Request("https://app.test/api/billing/webhook", stripe.signed(event)))).status).toBe(200);
        }
        await me.runJob();
      },
      async runJob(): Promise<void> {
        expect((await job(cronReq("/api/jobs/billing-events", "journey-job"))).status).toBe(200);
      },
      /** Delivers what happened since the last time. */
      async news(): Promise<void> {
        const events = stripe.events.slice(sent);
        sent = stripe.events.length;
        await me.deliver(events);
        expect(me.waiting()).toBe(0);
      },
      waiting: () => Number(runSql(`select count(*) from public.billing_events where processed_at is null
        and event_ref in (${stripe.events.map((e) => `'${e.id}'`).join(",")})`)),
      membership: () => readMembership(admin, account.id, at()),
      mayUse: () => hasPaidFeature(admin, account.id, FEATURE, at()),
      async purchase(): Promise<string> {
        const sub = stripe.pay((await me.buy()).url);
        await me.news();
        expect(await me.mayUse()).toBe(true);
        return sub;
      },
      /** Every billing row about this person. */
      rows: () => runSql(`with c as (select * from public.billing_customers where account_id = '${account.id}')
        select json_build_array((select json_agg(c) from c),
          (select json_agg(o order by o.id) from public.billing_checkouts o where o.user_id = '${account.id}'),
          (select json_agg(e order by e.feature, e.source_ref) from public.billing_entitlements e where e.user_id = '${account.id}'),
          (select json_agg(s order by s.id) from public.billing_subscriptions s where s.customer_id in (select id from c)),
          (select json_agg(t order by t.transaction_ref) from public.billing_transactions t where t.customer_id in (select id from c)))`),
    };
    return me;
  }

  it("is bought, gives access only once the payment is confirmed, and is not sold twice", async () => {
    const me = await person();
    const other = await pool.create("other");
    expect(await me.membership()).toMatchObject({ tier: "free", status: "free", features: [] });
    expect(await openReport(me.account)).toBe(CLOSED);

    const { status, url } = await me.buy();
    expect([status, url]).toEqual([200, expect.stringMatching(/^https:\/\/pay\.test\//)]);
    // Back from the payment page without having paid.
    expect([(await me.membership()).status, await me.mayUse()]).toEqual(["pending", false]);

    const sub = me.stripe.pay(url);
    // Paid, and the event is still on its way: no access yet, and no second purchase either.
    expect([(await me.membership()).status, await me.mayUse(), (await me.buy()).status]).toEqual(["pending", false, 409]);
    expect(await openReport(me.account)).toBe(CLOSED);

    await me.news();
    expect(await me.membership()).toEqual({ tier: "individual", status: "active", features: [FEATURE], cancelAtPeriodEnd: false,
      effectiveUntil: new Date(me.stripe.periodEnd(sub) * 1000).toISOString(), revision: expect.any(Number) });
    expect(await me.mayUse()).toBe(true);
    const own = await ownMembership(authReq(me.account, "/api/billing/membership", { headers: FROM }));
    expect([own.status, await own.json()]).toEqual([200, await me.membership()]);
    expect([await openReport(me.account), await openReport(other)]).toEqual([OPEN, CLOSED]);
    expect(await me.buy()).toMatchObject({ status: 409, error: "already_member" });
    expect(await hasPaidFeature(admin, other.id, FEATURE, new Date(me.stripe.now * 1000))).toBe(false);
  });

  it("does not change when every event comes again, in the other order", async () => {
    const me = await person();
    await me.purchase();
    const before = me.rows();
    expect(before).toContain("individual");
    me.stripe.pass(60);
    await me.deliver([...me.stripe.events].reverse());
    expect(me.rows()).toBe(before);
    // The same news under new event ids is worked through, and still adds no payment and no access.
    const again = me.stripe.events.map((e) => ({ ...e, id: `evt_${randomUUID().replaceAll("-", "")}` }));
    me.stripe.events.push(...again);
    const access = await me.membership();
    await me.news();
    expect(await me.membership()).toMatchObject({ ...access, revision: expect.any(Number) });
    expect(runSql(`select count(*) from public.billing_transactions t join public.billing_customers c on c.id = t.customer_id
      where c.account_id = '${me.account.id}'`)).toBe("1");
  });

  it("refuses an event that the provider did not sign, and stores nothing", async () => {
    const me = await person();
    me.stripe.pay((await me.buy()).url);
    for (const event of me.stripe.events) {
      const res = await webhook(new Request("https://app.test/api/billing/webhook", me.stripe.signed(event, "whsec_someone_else")));
      expect(res.status).toBe(400);
    }
    await me.runJob();
    expect([me.waiting(), await me.mayUse()]).toEqual([0, false]);
  });

  it("keeps the events while the provider cannot be reached, and gives access afterwards", async () => {
    const me = await person();
    me.stripe.pay((await me.buy()).url);
    me.stripe.down = true;
    await me.deliver(me.stripe.events);
    expect([me.waiting(), await me.mayUse()]).toEqual([me.stripe.events.length, false]);
    me.stripe.down = false;
    runSql(`update public.billing_events set retry_at = now() where processed_at is null
      and event_ref in (${me.stripe.events.map((e) => `'${e.id}'`).join(",")})`);
    await me.runJob();
    expect([me.waiting(), await me.mayUse()]).toEqual([0, true]);
  });

  it("survives a failed payment for seven days, and goes on when the payment works", async () => {
    const me = await person();
    const sub = await me.purchase();
    me.stripe.now = me.stripe.periodEnd(sub);
    me.stripe.renew(sub, false);
    await me.news();
    const grace = await me.membership();
    expect(grace).toMatchObject({ status: "grace", features: [FEATURE],
      effectiveUntil: new Date((me.stripe.now + 7 * DAY) * 1000).toISOString() });

    // Another failed try does not give more days, and the end comes without an event.
    me.stripe.pass(3 * DAY);
    me.stripe.retry(sub, false);
    await me.news();
    expect((await me.membership()).effectiveUntil).toBe(grace.effectiveUntil);
    expect(await me.mayUse()).toBe(true);
    me.stripe.pass(4 * DAY);
    expect([(await me.membership()).status, await me.mayUse()]).toEqual(["suspended", false]);

    me.stripe.retry(sub, true);
    await me.news();
    expect(await me.membership()).toMatchObject({ status: "active", features: [FEATURE] });
  });

  it("is cancelled: access lasts as long as it is paid, ends without an event, and can be bought again", async () => {
    const me = await person();
    const sub = await me.purchase();
    me.stripe.pass(DAY);
    me.stripe.cancelAtEnd(sub);
    await me.news();
    expect(await me.membership()).toMatchObject({ status: "active", cancelAtPeriodEnd: true, features: [FEATURE] });
    expect(await openReport(me.account)).toBe(OPEN);
    me.stripe.now = me.stripe.periodEnd(sub) - 1;
    expect(await me.mayUse()).toBe(true);
    me.stripe.pass(1);
    expect([(await me.membership()).status, await me.mayUse()]).toEqual(["expired", false]);

    me.stripe.finish(sub);
    await me.news();
    expect(await openReport(me.account)).toBe(CLOSED);
    expect(await me.membership()).toMatchObject({ status: "expired", cancelAtPeriodEnd: false, features: [] });

    const again = await me.purchase();
    expect(again).not.toBe(sub);
    expect(await me.membership()).toMatchObject({ status: "active", features: [FEATURE] });
    expect(runSql(`select count(*) from public.billing_customers where account_id = '${me.account.id}'`)).toBe("1");
  });

  it("ends with a full refund, and the stored money is the provider's money", async () => {
    const me = await person();
    const sub = await me.purchase();
    me.stripe.pass(DAY);
    me.stripe.refund(sub);
    await me.news();
    expect([(await me.membership()).status, await me.mayUse()]).toEqual(["suspended", false]);
    expect(await openReport(me.account)).toBe(CLOSED);
    const stored = JSON.parse(runSql(`select json_agg(json_build_array(t.transaction_ref, t.gross_minor, -t.fee_minor, t.net_minor) order by 1)
      from public.billing_transactions t join public.billing_customers c on c.id = t.customer_id
      where c.account_id = '${me.account.id}'`)) as unknown[][];
    const theirs = [...me.stripe.movements.values()].map((m) => [m.id, m.amount, m.fee, m.net]);
    expect(theirs).toHaveLength(2);
    expect(stored.toSorted()).toEqual(theirs.toSorted());
  });

  it("keeps the buyer's name and address out of the tables and the logs, and tells the provider nothing about the account", async () => {
    const me = await person();
    const { email } = (await me.account.client.auth.getUser()).data.user!;
    const sub = await me.purchase();
    me.stripe.down = true;
    me.stripe.retry(sub, false);
    await me.deliver(me.stripe.events);
    expect((await me.buy()).status).toBe(409);
    const events = runSql(`select json_agg(e) from public.billing_events e
      where event_ref in (${me.stripe.events.map((e) => `'${e.id}'`).join(",")})`);
    expect(JSON.stringify(me.stripe.events)).toContain(BUYER.email);
    expect(logged.length).toBeGreaterThan(0);
    for (const kept of [me.rows(), events, JSON.stringify(logged)]) {
      for (const secret of [BUYER.name, BUYER.email, email!]) expect(kept).not.toContain(secret);
    }
    for (const secret of [email!, me.account.id]) expect(decodeURIComponent(me.stripe.requests.join("\n"))).not.toContain(secret);
  });
});

/** Everything the membership migrations add, by name. New ones are found by their number. */
const MIGRATIONS = readdirSync("supabase/migrations").filter((f) => /^\d{14}_.*\.sql$/.test(f) && f >= "20270201").sort();
const ADDED = new Set(MIGRATIONS.flatMap((file) =>
  [...readMig(file).matchAll(/^create (?:table|function) public\.(\w+)/gm)].map((m) => m[1])));

/** The database as it was before those migrations: the API answers as it does for a name it does not know. */
function withoutNewTables(real: typeof fetch) {
  const touched: string[] = [];
  const request = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const name = /^\/rest\/v1\/(?:rpc\/)?(\w+)/.exec(url.pathname)?.[1];
    if (name === undefined || !ADDED.has(name)) return real(input, init);
    touched.push(name);
    return Response.json({ code: url.pathname.includes("/rpc/") ? "PGRST202" : "PGRST205", message: `no ${name}` }, { status: 404 });
  };
  return { touched, request };
}

const find = (folder: string, file: string): string[] => {
  try {
    return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((f) => path.basename(f) === file).map((f) => path.join(folder, f));
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return [];
    throw e;
  }
};
/** Found by folder, so that a later route or page is covered on the day it lands. */
const ROUTES = [
  ...["app/api/billing", "app/api/ops/v1"].flatMap((folder) => find(folder, "route.ts")),
  "app/api/reports/advanced/route.ts",
  ...find("app/api/jobs", "route.ts").filter((f) => f.startsWith("app/api/jobs/billing-")),
];
const PAGES = ["app/billing", "app/pricing"].flatMap((folder) => find(folder, "page.tsx"));
const load = (file: string) => import(path.resolve(file)) as Promise<Record<string, unknown>>;

describe("with membership off", () => {
  const OFF: [string, Record<string, string>][] = [
    ["not set", { MEMBERSHIP_ENABLED: "", VERCEL_ENV: "production" }],
    ["set to something else", { MEMBERSHIP_ENABLED: "true", VERCEL_ENV: "production" }],
    ["on, but in a preview", { MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "preview" }],
  ];
  /** Everything else is ready, so that only the switch can be what closes the door. */
  const READY = { STRIPE_PRICE_INDIVIDUAL: PRICE, CRON_SECRET: "journey-job", OPS_KEY_RELEASE: "r".repeat(40), OPS_KEY_COMMERCE: "c".repeat(40),
    OPS_KEY_FUNNEL: "f".repeat(40), OPS_KEY_CASES: "a".repeat(40), OPS_KEY_CASE_REPLY: "e".repeat(40) };
  const KEYS = [READY.CRON_SECRET, READY.OPS_KEY_RELEASE, READY.OPS_KEY_COMMERCE, READY.OPS_KEY_FUNNEL, READY.OPS_KEY_CASES, READY.OPS_KEY_CASE_REPLY];
  const network = vi.fn(async () => { throw new Error("asked the network"); });

  beforeEach(() => {
    network.mockClear();
    app.admin = new Proxy({}, { get: (_t, name) => { throw new Error(`asked the database: ${String(name)}`); } });
  });
  const set = (settings: Record<string, string>) => {
    for (const [name, value] of Object.entries({ ...READY, ...settings })) vi.stubEnv(name, value);
    vi.stubGlobal("fetch", network);
  };

  it("knows the routes and tables it has to check", () => {
    expect(ROUTES).toEqual(expect.arrayContaining(["app/api/billing/checkout/route.ts", "app/api/billing/webhook/route.ts",
      "app/api/ops/v1/releases/current/route.ts", "app/api/jobs/billing-events/route.ts"]));
    expect([...ADDED]).toEqual(expect.arrayContaining(["billing_customers", "billing_events", "billing_claim_events", "billing_apply_subscription"]));
  });

  it.each(OFF)("every route answers 404 and asks nothing: %s", async (_name, settings) => {
    set(settings);
    for (const file of ROUTES) {
      const route = await load(file);
      const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((m) => typeof route[m] === "function");
      expect(methods, file).not.toEqual([]);
      for (const method of methods) {
        for (const key of KEYS) {
          const req = new Request(`https://app.test/${file}`, { method, ...(method === "GET" ? {} : { body: "{}" }),
            headers: { authorization: `Bearer ${key}`, "stripe-signature": "t=1,v1=x", "content-type": "application/json", ...FROM } });
          const res = await (route[method] as (r: Request, c: object) => Promise<Response>)(req, { params: Promise.resolve({}) });
          expect(res.status, `${method} ${file}`).toBe(404);
        }
      }
    }
    expect([app.asked, network.mock.calls]).toEqual([[], []]);
  });

  it.each(OFF)("every page is not found and asks nothing: %s", async (_name, settings) => {
    set(settings);
    for (const file of PAGES) {
      const page = (await load(file)).default as (props: object) => unknown;
      const shown = (async () => page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }))();
      await expect(shown, file).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    }
    expect([app.asked, network.mock.calls]).toEqual([[], []]);
  });
});

describe.skipIf(!LOCAL_READY || !HAS_DB)("with membership off and a database without its tables", () => {
  const pool = createAccountPool("journey-off");
  let old: ReturnType<typeof withoutNewTables>;
  let me: LocalAccount;
  beforeAll(async () => { setLocalPublicEnv(); me = await pool.create("person"); });
  beforeEach(() => {
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    vi.stubEnv("ACCOUNT_DELETION_ENABLED", "1");
    old = withoutNewTables(globalThis.fetch);
    vi.stubGlobal("fetch", old.request);
    app.admin = adminClient();
  });
  afterAll(() => pool.cleanup());

  it("the stand-in database really has no such table", async () => {
    const { error } = await (app.admin as SupabaseClient).from("billing_customers").select("id");
    expect([error?.code, old.touched]).toEqual(["PGRST205", ["billing_customers"]]);
  });

  it("the day, feedback, export and account deletion work as before, without the new tables", async () => {
    const get = (route: (r: Request) => Promise<Response>, url: string) => route(authReq(me, url, { headers: FROM }));
    expect((await get(today, "/api/today")).status).toBe(200);
    expect((await feedback(authReq(me, "/api/feedback", { body: { message: "journey", screen: "/" }, headers: FROM }))).status).toBe(201);
    for (const kind of ["meals", "weight"]) expect((await get(exportData, `/api/export?kind=${kind}&format=csv`)).status).toBe(200);
    expect(await readMembership(app.admin as SupabaseClient, me.id)).toMatchObject({ tier: "free", status: "free", features: [] });
    expect(await hasPaidFeature(app.admin as SupabaseClient, me.id, FEATURE)).toBe(false);
    expect(old.touched).toEqual([]);

    // Deletion may look for a subscription that still runs, because membership can be switched off after a
    // purchase. Without the tables it has to work all the same.
    const res = await deleteAccount(authReq(me, "/api/account/delete", { body: { confirm: "DELETE" }, headers: FROM }));
    expect([res.status, await res.json()]).toEqual([200, { status: "deleted" }]);
    expect(runSql(`select count(*) from auth.users where id = '${me.id}'`)).toBe("0");
  });

  it("the database's own account deletion works once the tables are really gone", () => {
    const id = randomUUID();
    const down = MIGRATIONS.toReversed().map((file) => readDown(file).replace(/^set local .*$/gm, "")).join("\n");
    const out = runSql(`begin; set local lock_timeout = '10s'; set local app.allow_down_data_loss = 'on'; ${down};
      select 'left:' || count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
        and relname in (${[...ADDED].map((name) => `'${name}'`).join(",")});
      insert into auth.users (id, email) values ('${id}', 'journey-${id}@example.test');
      insert into public.feedback (user_id, message) values ('${id}', 'journey');
      select 'answer:' || (public.delete_account('${id}')->>'status');
      select 'rows:' || count(*) from public.feedback where user_id = '${id}';
      rollback;`);
    expect(out.split("\n").filter((l) => /^(left|answer|rows):/.test(l))).toEqual(["left:0", "answer:deleted", "rows:0"]);
  });
});
