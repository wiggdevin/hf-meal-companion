import "./local-only";
import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, mustInsert, resetRateLimits, rowsOf } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { DELETE, POST, PUT } from "@/app/api/reminders/devices/route";
const newKeys = () => { const pair = createECDH("prime256v1"); return { p256dh: pair.generateKeys("base64url"), auth: randomBytes(16).toString("base64url") }; };
describe.skipIf(!LOCAL_READY)("the phones of each account (canary)", () => {
  const PATH = "/api/reminders/devices", at = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}-${crypto.randomUUID()}`, [OWN, SHARED, THEIRS] = ["own", "shared", "theirs"].map(at);
  const c = localPair("phones", routeAdmin, async ({ admin, b }) => {
    for (const [endpoint, show_words] of [[THEIRS, true], [SHARED, true]] as const) await mustInsert("notification_devices", { user_id: b.id, endpoint, ...newKeys(), show_words }, admin);
  });
  const call = async (run: typeof POST, method: string, body: unknown) => { resetRateLimits(); return (await run(authReq(c.a, PATH, { method, body }))).json(); };
  beforeAll(() => { vi.stubEnv("VAPID_PRIVATE_KEY", Buffer.alloc(32, 7).toString("base64")); }); afterAll(() => vi.unstubAllEnvs());
  it("A turns phones on and off, and B's stay as they were", async () => {
    const before = await rowsOf("notification_devices", c.b.id, "*", c.admin);
    expect(await call(POST, "POST", { endpoint: THEIRS }), "not A's").toEqual({ here: false, words: false, others: 0 });
    expect(await call(PUT, "PUT", { endpoint: OWN, ...newKeys(), words: true })).toEqual({ here: true, words: true, others: 0 });
    expect(await call(DELETE, "DELETE", { endpoint: THEIRS, which: "this" })).toEqual({ here: false, words: false, others: 1 });
    expect(await call(DELETE, "DELETE", { endpoint: null, which: "others" })).toEqual({ here: false, words: false, others: 0 });
    expect(await rowsOf("notification_devices", c.b.id, "*", c.admin)).toEqual(before);
  });
  it("a browser where A signs in after B is A's from then on, without the words that B let it show", async () => {
    expect(await call(PUT, "PUT", { endpoint: SHARED, ...newKeys(), words: null })).toEqual({ here: true, words: false, others: 0 });
    expect((await rowsOf("notification_devices", c.b.id, "endpoint", c.admin)).map((r) => (r as { endpoint: string }).endpoint)).toEqual([THEIRS]);
  });
  it("no session reads or writes them, not even its own", async () => {
    for (const id of [c.a.id, c.b.id]) expect((await c.a.client.from("notification_devices").select("endpoint").eq("user_id", id)).error?.code).toBe("42501");
    expect((await c.a.client.rpc("notification_device_save", { p_user_id: c.a.id, p_endpoint: at("x"), p_p256dh: "x", p_auth: "x", p_show_words: null })).error).not.toBeNull();
  });
});
