/** The email run works with the service role and no session: A's notice goes to A only, and B's canary rows stay. */
import "./local-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { sendDueNotices } from "@/lib/server/delivery/notices";
import { addressHash, isSuppressed, suppress } from "@/lib/server/delivery/suppression";
import { LOCAL_READY, localPair, mustInsert, rowsOf, runSql } from "./_admin-canary-helpers";

const [mine, canary] = [`cus_a${randomUUID()}`, `cus_canary${randomUUID()}`];
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe.skipIf(!LOCAL_READY)("membership notices (canary)", () => {
  const emailOf = (user: string) => runSql(`select email from auth.users where id = '${user}'`);
  const c = localPair("membership-notices", { client: null as SupabaseClient | null }, async ({ admin, a, b }) => {
    for (const [user, ref, state] of [[a.id, mine, "grace"], [b.id, canary, "active"]]) {
      const { id } = await mustInsert<{ id: string }>("billing_customers", { account_id: user, provider: "fake", customer_ref: ref, mode: "test" }, admin);
      await mustInsert("billing_subscriptions", { customer_id: id, provider: "fake", mode: "test", subscription_ref: `sub_${ref}`, price_ref: "price_1",
        tier: "individual", state, paid_through: inDays(5), started_at: inDays(-30), provider_updated_at: inDays(-1),
        ...(state === "grace" ? { payment_failed_at: inDays(-1), grace_until: inDays(6) } : {}) }, admin);
    }
    await mustInsert("email_deliveries", { user_id: b.id, template: "payment_failed", notice_key: canary, state: "sent", lease_until: inDays(-1) }, admin);
  });
  afterAll(() => {
    runSql(`delete from public.billing_subscriptions where subscription_ref in ('sub_${mine}', 'sub_${canary}');
      delete from public.billing_customers where customer_ref in ('${mine}', '${canary}')`);
  });

  it("writes to A once, and leaves B's row, B's address and B's suppression state alone", async () => {
    const [aMail, bMail] = [emailOf(c.a.id), emailOf(c.b.id)];
    const before = JSON.stringify(await rowsOf("email_deliveries", c.b.id, "*", c.admin));
    const to: string[] = [];
    const run = () => sendDueNotices({ admin: c.admin, deadline: Date.now() + 20_000, env: { MEMBERSHIP_ENABLED: "1", VERCEL_ENV: "development" },
      sender: { send: async (e) => { to.push(e.to); return { status: "accepted", ref: `msg_${e.deliveryId}` }; } } });
    await run();
    await run();
    expect([to.filter((t) => t === aMail).length, to.includes(bMail)]).toEqual([1, false]);
    expect(await rowsOf("email_deliveries", c.a.id, "template, state", c.admin)).toEqual([{ template: "payment_failed", state: "sent" }]);
    await suppress(c.admin, aMail, "bounce");
    expect([await isSuppressed(c.admin, aMail), await isSuppressed(c.admin, bMail)]).toEqual([true, false]);
    runSql(`delete from public.email_suppressions where address_hash = '${addressHash(aMail)}'`);
    expect(JSON.stringify(await rowsOf("email_deliveries", c.b.id, "*", c.admin))).toBe(before);
  });
});
