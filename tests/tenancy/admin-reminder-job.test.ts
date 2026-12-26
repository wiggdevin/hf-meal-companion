import "./local-only";
import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, cronReq, localPair, mustInsert, resetRateLimits, rowsOf } from "./_admin-canary-helpers";
const { routeAdmin, said } = vi.hoisted(() => ({ routeAdmin: { client: null as SupabaseClient | null }, said: [] as [string, string][] }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
vi.mock("@/lib/server/phone-message", () => ({
  deliver: async ({ endpoint }: { endpoint: string }, text: string) => { said.push([endpoint, JSON.parse(text).body]); return endpoint.includes("off-") ? "gone" : "sent"; },
}));
import { GET, POST } from "@/app/api/jobs/reminders/route";
describe.skipIf(!LOCAL_READY)("the job that sends reminders (canary)", () => {
  const PATH = "/api/jobs/reminders", SECRET = `tenancy-${crypto.randomUUID()}`, tag = crypto.randomUUID(), id = crypto.randomUUID();
  const at = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}-${tag}`, dueAt = new Date(Date.now() - 5_000).toISOString();
  const c = localPair("reminder-job", routeAdmin, async ({ admin, a, b }) => {
    for (const [user, name, days] of [[a, "a", null], [b, "b", [1, 2, 3, 4, 5, 6, 7]]] as const) {
      await mustInsert("reminders", { user_id: user.id, id, body: `Canary ${name} ${tag}`, at_time: "09:00", on_date: days ? null : "2026-01-01", on_days: days, time_zone: "UTC", next_at: dueAt }, admin);
      for (const phone of [name, `off-${name}`]) {
        await mustInsert("notification_devices", { user_id: user.id, endpoint: at(phone), p256dh: createECDH("prime256v1").generateKeys("base64url"), auth: randomBytes(16).toString("base64url"), show_words: true }, admin);
      }
    }
  });
  beforeEach(() => { resetRateLimits(); vi.stubEnv("CRON_SECRET", SECRET); vi.stubEnv("VAPID_PRIVATE_KEY", Buffer.alloc(32, 7).toString("base64")); });
  afterAll(() => vi.unstubAllEnvs());
  const ours = () => said.filter(([endpoint]) => endpoint.endsWith(tag)).sort();
  it("refuses a caller without the cron secret and sends nothing", async () => { expect((await GET(cronReq(PATH))).status).toBe(401); expect(ours()).toEqual([]); });
  it("sends each account its own words on its own phones, once, and stores what became of it there", async () => {
    for (let turn = 0; turn < 2; turn += 1) expect((await POST(cronReq(PATH, SECRET))).status).toBe(200);
    expect(ours()).toEqual([[at("a"), `Canary a ${tag}`], [at("b"), `Canary b ${tag}`], [at("off-a"), `Canary a ${tag}`], [at("off-b"), `Canary b ${tag}`]]);
    for (const [user, name] of [[c.a, "a"], [c.b, "b"]] as const) {
      const [row] = await rowsOf("reminders", user.id, "body, last_at, last_result, next_at", c.admin) as { body: string; last_at: string; last_result: string; next_at: string | null }[];
      expect([row.body, row.last_result, Date.parse(row.last_at)]).toEqual([`Canary ${name} ${tag}`, "sent", Date.parse(dueAt)]);
      expect(row.next_at === null, "the one with days comes again").toBe(name === "a");
      const phones = await rowsOf("notification_devices", user.id, "endpoint, gone_at", c.admin) as { endpoint: string; gone_at: string | null }[];
      expect(phones.map((one) => [one.endpoint, one.gone_at === null]).sort(), "the phone that is gone is marked, and stays").toEqual([[at(name), true], [at(`off-${name}`), false]]);
    }
  });
});
