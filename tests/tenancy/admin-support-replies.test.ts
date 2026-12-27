/** Support replies on the local database: the real routes answer A's case with the service role, reach only A, and leave B alone. */
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_READY, localPair, resetRateLimits, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
const mail = vi.hoisted(() => ({ sent: [] as { deliveryId: string; to: string }[] }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
vi.mock("@/lib/server/delivery/resend", () => ({ resendSender: () => ({
  send: async (email: { deliveryId: string; to: string }) => { mail.sent.push(email); return { status: "accepted", ref: `fake-${email.deliveryId}` }; },
}) }));
import { GET as READ, POST as REPLY } from "@/app/api/ops/v1/cases/[ref]/reply/route";
import { GET as CASES } from "@/app/api/ops/v1/cases/route";
import { addressHash, suppress } from "@/lib/server/delivery/suppression";
import { REPLY_TEMPLATES, templateHash } from "@/lib/server/support/templates";

const [READ_KEY, REPLY_KEY] = ["r".repeat(48), "w".repeat(48)];
describe.skipIf(!LOCAL_READY)("support replies (canary)", () => {
  const c = localPair("support-replies", routeAdmin);
  beforeEach(() => {
    resetRateLimits(); mail.sent.length = 0;
    for (const [k, v] of Object.entries({ MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "development", OPS_KEY_CASES: READ_KEY,
      OPS_KEY_CASE_REPLY: REPLY_KEY, SUPPORT_REPLY_TEMPLATES: "billing_overview.v1" })) vi.stubEnv(k, v);
  });
  afterAll(() => vi.unstubAllEnvs());
  const mailOf = (user: string) => runSql(`select email from auth.users where id = '${user}'`);
  /** An hour old, so that the list does not hold it back. */
  const newCase = (user: string) => runSql(`with f as (insert into public.feedback (user_id, message) values ('${user}', 'canary words') returning id)
    insert into public.support_cases (feedback_id, category, status, priority, updated_at) select id, 'billing', 'open', 'normal', now() - interval '1 hour'
    from f returning id`).split("\n")[0]!;
  const row = (id: string) => runSql(`select to_jsonb(s) from public.support_cases s where id = '${id}'`);
  const refOf = (id: string) => `case_${id.replaceAll("-", "")}`;
  const call = async (id: string, body?: object) => {
    const ctx = { params: Promise.resolve({ ref: refOf(id) }) }, url = `https://app.test/api/ops/v1/cases/${refOf(id)}/reply`;
    const res = body ? await REPLY(new Request(url, { method: "POST", body: JSON.stringify(body), headers: { authorization: `Bearer ${REPLY_KEY}` } }), ctx)
      : await READ(new Request(`${url}?operationKey=op:${id}`, { headers: { authorization: `Bearer ${READ_KEY}` } }), ctx);
    const text = await res.text();
    for (const secret of [c.a.id, c.b.id, mailOf(c.a.id), "canary words"]) expect(text).not.toContain(secret);
    return [res.status, JSON.parse(text)] as const;
  };
  const request = (id: string, revision = 1) => ({ version: 1, revision, templateRef: "billing_overview.v1",
    templateHash: templateHash(REPLY_TEMPLATES["billing_overview.v1"]!), operationKey: `op:${id}` });
  /** The case as the operations API lists it. */
  const listed = async (id: string) => {
    for (let cursor = ""; ;) {
      const res = await CASES(new Request(`https://app.test/api/ops/v1/cases${cursor}`, { headers: { authorization: `Bearer ${READ_KEY}` } }));
      const page = await res.json() as { items: { ref: string; allowedTemplates: string[] }[]; cursor: string };
      const found = page.items.find((i) => i.ref === refOf(id));
      if (found || page.items.length === 0) return found;
      cursor = `?cursor=${page.cursor}`;
    }
  };

  it("answers A's case once, at A's own address, also when two equal requests overlap", async () => {
    const [mine, other] = [newCase(c.a.id), newCase(c.b.id)], before = row(other);
    expect(await listed(mine)).toMatchObject({ allowedTemplates: ["billing_overview.v1"] });
    expect((await call(mine))[1].reply).toBeNull();
    const answers = await Promise.all([call(mine, request(mine)), call(mine, request(mine))]);
    expect(answers.map(([status]) => status)).toEqual([200, 200]);
    expect(mail.sent.map((m) => m.to)).toEqual([mailOf(c.a.id)]);
    expect((await call(mine, request(mine)))[1].reply.state).toBe("sent");
    expect((await call(mine))[1].reply).toMatchObject({ state: "sent", revision: 1 });
    expect([mail.sent.length, JSON.parse(row(mine)).status, row(other)]).toEqual([1, "resolved", before]);
  });

  it("sends nothing for a revision that is not the current one, or to an address that is suppressed", async () => {
    const stale = newCase(c.a.id), stopped = newCase(c.b.id);
    expect((await call(stale, request(stale, 2)))[0]).toBe(409);
    await suppress(c.admin, mailOf(c.b.id), "complaint");
    expect((await call(stopped, request(stopped)))[1].reply.state).toBe("suppressed");
    expect([mail.sent, JSON.parse(row(stopped)).status]).toEqual([[], "escalated"]);
    runSql(`delete from public.email_suppressions where address_hash = '${addressHash(mailOf(c.b.id))}'`);
  });
});
