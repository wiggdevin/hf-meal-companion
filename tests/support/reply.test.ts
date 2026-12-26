/** The two support routes against a fake database and a fake email provider: who may ask, what is refused, and what leaves the server. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { REPLY_TEMPLATES, templateHash } from "@/lib/server/support/templates";

const db = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { if (!db.client) throw new Error("database used"); return db.client; } }));
const { GET: CASES } = await import("@/app/api/ops/v1/cases/route");
const { GET: TEXTS } = await import("@/app/api/ops/v1/cases/templates/route");
const { GET: READ, POST: REPLY } = await import("@/app/api/ops/v1/cases/[ref]/reply/route");

const MARKER = "marker-person", ADDRESS = `${MARKER}@example.test`, USER = "11111111-1111-4111-8111-111111111111";
const REPLY_ID = "22222222-2222-4222-8222-222222222222", HEX = "0f8fad5bd9cb469fa16570867728950e";
const [READ_KEY, REPLY_KEY] = ["r".repeat(40), "w".repeat(40)];
const BILLING = REPLY_TEMPLATES["billing_overview.v1"]!;
const BODY = { version: 1, revision: 3, templateRef: "billing_overview.v1", templateHash: templateHash(BILLING), operationKey: "op:1" };
const mail = vi.fn<typeof fetch>();
const logged: unknown[][] = [];
const looks: unknown[][] = [];

type World = { claim?: object; claimError?: object; settle?: unknown; settleError?: object; user?: object | null; suppressed?: boolean | "broken"; moved?: boolean | "broken"; rows?: object[] | null };
function world(w: World = {}) {
  const rpc: [string, Record<string, unknown>][] = [];
  const read = (table: string) => {
    const filters: unknown[] = [];
    // The list of cases asks for no count; the last look before a send does.
    const answer = table === "support_cases" && !w.rows
      ? w.moved === "broken" ? { data: null, error: { code: "57014", message: ADDRESS }, count: null }
        : { data: w.moved ? [] : [{ id: "x" }], error: null, count: w.moved ? 0 : 1 }
      : table === "email_suppressions"
      ? w.suppressed === "broken" ? { data: null, error: { code: "57014", message: ADDRESS }, count: null }
        : { data: w.suppressed ? [{ address_hash: "x" }] : [], error: null, count: w.suppressed ? 1 : 0 }
      : { data: w.rows ?? null, error: null, count: w.rows?.length ?? null };
    const q: Record<string, unknown> = { then: (ok: (v: unknown) => void) => ok(answer) };
    for (const name of ["select", "eq", "lte", "order", "limit", "or"]) q[name] = (...args: unknown[]) => { if (name === "eq") filters.push(args); return q; };
    if (table === "support_cases") looks.push(filters);
    return q;
  };
  db.client = {
    from: read,
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpc.push([name, args]);
      if (name === "support_settle_reply") return { data: w.settle === undefined ? args.p_state : w.settle, error: w.settleError ?? null };
      return { data: [{ outcome: "claimed", reply_id: REPLY_ID, state: "sending", attempts: 1, recipient: USER, ...w.claim }], error: w.claimError ?? null };
    },
    auth: { admin: { getUserById: async () => ({ error: null, data: { user: w.user === undefined ? { email: ADDRESS, email_confirmed_at: "2027-01-01" } : w.user } }) } },
  } as unknown as SupabaseClient;
  return rpc;
}
const ctx = (ref = `case_${HEX}`) => ({ params: Promise.resolve({ ref }) });
const url = `https://app.test/api/ops/v1/cases/case_${HEX}/reply`;
const post = (body: unknown = BODY, key: string | null = REPLY_KEY, ref?: string) => REPLY(new Request(url, { method: "POST",
  body: typeof body === "string" ? body : JSON.stringify(body), headers: key ? { authorization: `Bearer ${key}` } : {} }), ctx(ref));
const get = (query: string, key = READ_KEY) => READ(new Request(url + query, { headers: { authorization: `Bearer ${key}` } }), ctx());
const cases = (query = "", key = READ_KEY) => CASES(new Request(`https://app.test/api/ops/v1/cases${query}`, { headers: { authorization: `Bearer ${key}` } }));
const texts = (key: string | null = READ_KEY) => TEXTS(new Request("https://app.test/api/ops/v1/cases/templates", { headers: key ? { authorization: `Bearer ${key}` } : {} }));
const outcome = async (res: Response) => { const b = await res.json(); return [res.status, b.error ?? b.reply?.state]; };

beforeEach(() => {
  resetRateLimits(); logged.length = 0; looks.length = 0; db.client = null;
  mail.mockReset().mockImplementation(async () => new Response(JSON.stringify({ id: "msg_1" }), { status: 200 }));
  vi.stubGlobal("fetch", mail);
  for (const [k, v] of Object.entries({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "production", OPS_KEY_CASES: READ_KEY, OPS_KEY_CASE_REPLY: REPLY_KEY,
    SUPPORT_REPLY_TEMPLATES: "billing_overview.v1", RESEND_API_KEY: "re_test", MEMBERSHIP_EMAIL_FROM: "a@example.test",
    RESEND_WEBHOOK_SECRET: `whsec_${"A".repeat(32)}` })) vi.stubEnv(k, v);
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args); });
});
afterEach(() => {
  const seen = logged.flat().map((v) => (v instanceof Error ? v.stack : JSON.stringify(v))).join("\n");
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
  for (const secret of [MARKER, USER, READ_KEY, REPLY_KEY]) expect(seen).not.toContain(secret);
});

describe("who may ask", () => {
  it("is 404 with membership off, before any query", async () => {
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    expect([(await cases()).status, (await post()).status, (await get("?operationKey=op:1")).status]).toEqual([404, 404, 404]);
  });

  it("needs the key for reading to read and the one for replies to reply", async () => {
    expect([(await cases("", REPLY_KEY)).status, (await post(BODY, READ_KEY)).status, (await get("?operationKey=op:1", REPLY_KEY)).status]).toEqual([403, 403, 403]);
    expect((await post(BODY, null)).status).toBe(401);
  });

  it("has a limit of its own for replies", async () => {
    world({ claim: { outcome: "held", state: "sent" } });
    const seen = [];
    for (let i = 0; i < 31; i++) seen.push((await post()).status);
    expect([seen.slice(0, 30).every((s) => s === 200), seen[30]]).toEqual([true, 429]);
  });
});

describe("GET /api/ops/v1/cases", () => {
  const row = { id: "0f8fad5b-d9cb-469f-a165-70867728950e", revision: 3, category: "billing", status: "open", priority: "normal", updated_at: "2027-02-01T11:00:00.123+00:00" };
  it("offers the approved templates only, and is never cached", async () => {
    world({ rows: [row, { ...row, category: "technical" }, { ...row, category: "restricted" }] });
    const res = await cases(), body = await res.json();
    expect([res.status, res.headers.get("cache-control"), Object.keys(body)]).toEqual([200, "no-store", ["version", "items", "cursor", "observedAt"]]);
    expect(body.items.map((i: { allowedTemplates: string[] }) => i.allowedTemplates)).toEqual([["billing_overview.v1"], [], []]);
  });
  it("refuses a bad cursor", async () => { world(); expect((await cases("?cursor=1")).status).toBe(400); });
});

describe("GET /api/ops/v1/cases/templates", () => {
  it("gives the approved texts exactly as they are sent, without touching the database", async () => {
    const res = await texts(), body = await res.json();
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(body).toEqual({ version: 1, observedAt: expect.any(String), templates: [{ ref: "billing_overview.v1", revision: 1, ...BILLING, hash: BODY.templateHash }] });
    world(); await post({ ...BODY, templateHash: body.templates[0].hash });
    const { subject, text } = JSON.parse(String(mail.mock.calls[0]![1]?.body));
    expect({ subject, text }).toEqual({ subject: body.templates[0].subject, text: body.templates[0].text });
  });

  it("is empty until one is approved, and closed to other keys and with membership off", async () => {
    vi.stubEnv("SUPPORT_REPLY_TEMPLATES", "");
    expect((await (await texts()).json()).templates).toEqual([]);
    expect([(await texts(REPLY_KEY)).status, (await texts(null)).status]).toEqual([403, 401]);
    vi.stubEnv("MEMBERSHIP_ENABLED", "");
    expect((await texts()).status).toBe(404);
  });
});

describe("POST /api/ops/v1/cases/:ref/reply", () => {
  it("sends the approved text to the person behind the case, and says nothing about them", async () => {
    const rpc = world(), res = await post(), text = await res.text();
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "no-store"]);
    expect(JSON.parse(text)).toEqual({ version: 1, observedAt: expect.any(String),
      reply: { replyRef: `reply_${REPLY_ID.replaceAll("-", "")}`, revision: 3, templateRef: "billing_overview.v1", state: "sent" } });
    for (const secret of [MARKER, USER, "msg_1"]) expect(text).not.toContain(secret);
    expect(mail).toHaveBeenCalledTimes(1);
    const [, init] = mail.mock.calls[0]!;
    expect(init?.headers).toMatchObject({ "idempotency-key": REPLY_ID });
    expect(JSON.parse(String(init?.body))).toMatchObject({ to: [ADDRESS], subject: "Your JADOS billing" });
    expect(rpc).toEqual([
      ["support_claim_reply", { p_case_id: "0f8fad5b-d9cb-469f-a165-70867728950e", p_revision: 3, p_category: "billing",
        p_template: "billing_overview.v1", p_operation_key: "op:1", p_lease_seconds: 120 }],
      ["support_settle_reply", { p_reply_id: REPLY_ID, p_attempts: 1, p_state: "sent", p_provider_ref: "msg_1", p_error_code: null }]]);
  });

  it.each([{ to: "x@example.test" }, { recipient: "x" }, { text: "Hi" }, { subject: "Hi" }, { version: 2 }, { revision: 0 }, { revision: "3" },
    { operationKey: "" }, { operationKey: "a b" }, { operationKey: undefined }, { templateRef: 1 },
    { templateHash: undefined }, { templateHash: "" }, { templateHash: BODY.templateHash.toUpperCase() }])("refuses the request with %j before any query", async (over) => {
    expect(await outcome(await post({ ...BODY, ...over }))).toEqual([400, "bad_request"]);
  });

  it("refuses text that is not JSON and a reference that is not one", async () => {
    expect([(await post("{")).status, (await post(BODY, REPLY_KEY, "case_1")).status]).toEqual([400, 400]);
    expect((await post(" ".repeat(3000))).status).toBe(413);
  });

  it("refuses a template that is unknown or not approved, and claims nothing", async () => {
    const rpc = world({ rows: [] });
    for (const templateRef of ["technical_first_steps.v1", "nothing.v1", "toString"]) {
      expect(await outcome(await post({ ...BODY, templateRef }))).toEqual([422, "template_not_allowed"]);
    }
    expect(rpc).toEqual([]);
  });

  it("refuses a text that is not the approved one any more, and claims nothing", async () => {
    const rpc = world({ rows: [] });
    for (const text of [`${BILLING.text} `, REPLY_TEMPLATES["technical_first_steps.v1"]!.text]) {
      expect(await outcome(await post({ ...BODY, templateHash: templateHash({ ...BILLING, text }) }))).toEqual([409, "template_changed"]);
    }
    expect([rpc, mail.mock.calls]).toEqual([[], []]);
  });

  it.each(["sending", "sent", "unknown"])("tells a repeat that an earlier reply is %s, also when its text no longer counts", async (state) => {
    const rpc = world({ rows: [{ id: REPLY_ID, case_revision: 3, template: BODY.templateRef, state }] });
    expect(await outcome(await post({ ...BODY, templateHash: "0".repeat(64) }))).toEqual([200, state]);
    vi.stubEnv("SUPPORT_REPLY_TEMPLATES", "");
    expect(await outcome(await post())).toEqual([200, state]);
    // Another revision or template under the same key is not that reply.
    expect(await outcome(await post({ ...BODY, revision: 4 }))).toEqual([422, "template_not_allowed"]);
    expect([rpc, mail.mock.calls]).toEqual([[], []]);
  });

  it("does not call a reply refused when it cannot see whether there was an earlier one", async () => {
    world({ rows: null });
    expect([await outcome(await post({ ...BODY, templateHash: "0".repeat(64) })), mail.mock.calls.length]).toEqual([[503, "reply_unavailable"], 0]);
  });

  it("claims nothing while email is not set up", async () => {
    for (const name of ["RESEND_API_KEY", "MEMBERSHIP_EMAIL_FROM", "RESEND_WEBHOOK_SECRET"]) vi.stubEnv(name, "");
    const rpc = world();
    expect([await outcome(await post()), rpc]).toEqual([[503, "email_off"], []]);
  });

  it.each([["case_gone", 410, "case_gone"], ["case_changed", 409, "case_changed"], ["key_reused", 409, "key_reused"],
    ["not_allowed", 422, "template_not_allowed"], ["other", 503, "reply_unavailable"]])("sends nothing when the claim says %s", async (said, status, code) => {
    world({ claim: { outcome: said, reply_id: null, state: null, recipient: null } });
    expect([await outcome(await post()), mail.mock.calls.length]).toEqual([[status, code], 0]);
  });

  it.each(["sending", "sent", "suppressed", "failed", "unknown"])("repeats the state %s of a reply it already has, without sending", async (state) => {
    const rpc = world({ claim: { outcome: "held", state } });
    expect([await outcome(await post()), mail.mock.calls.length, rpc.length]).toEqual([[200, state], 0, 1]);
  });

  it.each([
    ["is on the suppression list", { suppressed: true }, "suppressed", null], ["is gone", { user: null }, "failed", "no_address"],
    ["has not confirmed the address", { user: { email: ADDRESS } }, "failed", "no_address"],
    ["cannot be checked against the list", { suppressed: "broken" }, "sending", "not_checked"],
    ["was taken over by somebody after the claim", { moved: true }, "failed", "case_changed"],
    ["may have been taken over, but the case cannot be read", { moved: "broken" }, "sending", "not_checked"],
  ] as const)("sends nothing when the person %s", async (_name, w, state, code) => {
    const rpc = world(w);
    expect([await outcome(await post()), mail.mock.calls.length]).toEqual([[200, state], 0]);
    expect(rpc[1]![1]).toMatchObject({ p_state: state, p_error_code: code });
  });

  it("looks at the case again before it sends: waiting, the next revision, the same category, not urgent", async () => {
    world(); await post();
    expect(looks).toEqual([[["id", "0f8fad5b-d9cb-469f-a165-70867728950e"], ["status", "waiting"], ["revision", 4], ["category", "billing"], ["priority", "normal"]]]);
  });

  it("keeps a lost answer open for a repeat and closes a refused one", async () => {
    mail.mockImplementationOnce(async () => { throw new Error(`no route for ${ADDRESS}`); });
    let rpc = world();
    expect([await outcome(await post()), rpc[1]![1].p_error_code]).toEqual([[200, "sending"], "resend_network"]);
    mail.mockImplementationOnce(async () => new Response(JSON.stringify({ name: "validation_error", message: ADDRESS }), { status: 422 }));
    rpc = world();
    expect([await outcome(await post()), rpc[1]![1].p_error_code]).toEqual([[200, "failed"], "resend_422_validation_error"]);
  });

  it("answers 503 with codes only when the database fails, also after the email went out", async () => {
    const broken = { code: "57014", message: ADDRESS, details: USER };
    for (const w of [{ claimError: broken }, { settleError: broken }]) {
      world(w);
      const text = await (await post()).text();
      expect(text).toContain("reply_unavailable"); expect(text).not.toContain(MARKER);
    }
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it("answers normally when the account was deleted during the send", async () => {
    world({ settle: null });
    expect(await outcome(await post())).toEqual([200, "sent"]);
  });

  it.each([[1, "failed"], [2, "unknown"]])("says after attempt %i without an email, with the account deleted, that the reply is %s", async (attempts, state) => {
    world({ user: null, settle: null, claim: { attempts } });
    expect([await outcome(await post()), mail.mock.calls.length]).toEqual([[200, state], 0]);
  });
});

describe("GET /api/ops/v1/cases/:ref/reply", () => {
  it("says what became of a reply, and null only when the database counted none", async () => {
    const rpc = world({ rows: [{ id: REPLY_ID, case_revision: 3, template: "billing_overview.v1", state: "sent", provider_ref: "msg_1" }] });
    expect(await (await get("?operationKey=op:1")).json()).toEqual({ version: 1, observedAt: expect.any(String),
      reply: { replyRef: `reply_${REPLY_ID.replaceAll("-", "")}`, revision: 3, templateRef: "billing_overview.v1", state: "sent" } });
    world({ rows: [] });
    expect((await (await get("?operationKey=op:2")).json()).reply).toBeNull();
    world({ rows: null });
    expect((await get("?operationKey=op:2")).status).toBe(503);
    expect([(await get("")).status, (await get("?operationKey=a%20b")).status, rpc, mail.mock.calls]).toEqual([400, 400, [], []]);
  });
});
