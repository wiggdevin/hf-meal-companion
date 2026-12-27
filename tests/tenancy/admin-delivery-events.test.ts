/** The provider's callback works with the service role and no session: a report about A's email leaves B's canary rows alone. */
import "./local-only";
import { createHmac, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_READY, localPair, mustInsert, rowsOf, runSql } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { POST } from "@/app/api/ops/v1/events/delivery/route";
import { addressHash } from "@/lib/server/delivery/suppression";

const key = randomBytes(24);
const send = (body: string, secret: Buffer) => {
  const timestamp = String(Math.floor(Date.now() / 1000));
  return POST(new Request("https://app.test/api/ops/v1/events/delivery", { method: "POST", body, headers: { "svix-id": "msg_1", "svix-timestamp": timestamp,
    "svix-signature": `v1,${createHmac("sha256", secret).update(`msg_1.${timestamp}.${body}`).digest("base64")}` } }));
};

describe.skipIf(!LOCAL_READY)("delivery events (canary)", () => {
  const ids = { a: "", b: "" };
  const c = localPair("delivery-events", routeAdmin, async ({ admin, a, b }) => {
    for (const [slot, user] of [["a", a.id], ["b", b.id]] as const) {
      ids[slot] = (await mustInsert<{ id: string }>("email_deliveries", { user_id: user, template: "payment_failed",
        notice_key: `canary-${user}`, state: "sent", lease_until: new Date().toISOString() }, admin)).id;
    }
  });
  beforeEach(() => {
    for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "development"], ["RESEND_WEBHOOK_SECRET", `whsec_${key.toString("base64")}`]]) vi.stubEnv(k!, v!);
  });

  it("a signed bounce changes A's row and address only, and a forged one nothing", async () => {
    const mail = (user: string) => runSql(`select email from auth.users where id = '${user}'`);
    const stopped = (user: string) => runSql(`select count(*) from public.email_suppressions where address_hash = '${addressHash(mail(user))}'`);
    const before = JSON.stringify(await rowsOf("email_deliveries", c.b.id, "*", c.admin));
    const body = JSON.stringify({ type: "email.bounced", data: { email_id: `msg_${ids.a}`, to: [mail(c.a.id)], tags: { app: "membership", delivery: ids.a } } });
    expect([(await send(body, randomBytes(24))).status, stopped(c.a.id)]).toEqual([400, "0"]);
    expect([(await send(body, key)).status, stopped(c.a.id), stopped(c.b.id)]).toEqual([200, "1", "0"]);
    expect(await rowsOf("email_deliveries", c.a.id, "state", c.admin)).toEqual([{ state: "bounced" }]);
    expect(JSON.stringify(await rowsOf("email_deliveries", c.b.id, "*", c.admin))).toBe(before);
    runSql(`delete from public.email_suppressions where address_hash = '${addressHash(mail(c.a.id))}'`);
  });
});
