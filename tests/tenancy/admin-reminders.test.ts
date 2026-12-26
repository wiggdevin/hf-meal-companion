import "./local-only";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, mustInsert, resetRateLimits, rowsOf } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { DELETE, GET, POST } from "@/app/api/reminders/route";
describe.skipIf(!LOCAL_READY)("the reminders of each account (canary)", () => {
  const id = crypto.randomUUID(), canary = `Canary ${id.slice(0, 8)}`, PATH = "/api/reminders", DAILY = { id, time: "08:00", date: null, days: [1, 2, 3, 4, 5, 6, 7], zone: "Europe/Berlin" };
  const c = localPair("reminders", routeAdmin, async ({ admin, b }) => { await mustInsert("reminders", { user_id: b.id, id, body: canary, at_time: "09:00", on_days: [1], time_zone: "UTC", next_at: "2199-01-01T00:00:00Z" }, admin); });
  beforeAll(() => { vi.stubEnv("VAPID_PUBLIC_KEY", "pub"); vi.stubEnv("VAPID_PRIVATE_KEY", "priv"); }); afterAll(() => vi.unstubAllEnvs());
  it("A sets, changes and deletes one with an id that B has too, and B's stays as it was", async () => {
    const before = await rowsOf("reminders", c.b.id, "*", c.admin), post = async (body: unknown) => { resetRateLimits(); return (await POST(authReq(c.a, PATH, { method: "POST", body }))).json(); };
    const set = await post({ ...DAILY, text: "Stretch" }); expect(set).toMatchObject({ status: "set", reminders: [{ id, text: "Stretch", time: "08:00", days: DAILY.days, date: null }] }); expect(Date.parse(set.nextAt)).toBeGreaterThan(Date.now());
    expect(await post({ ...DAILY, text: "Walk", days: null, date: "2199-01-01" })).toMatchObject({ status: "set", reminders: [{ id, text: "Walk", days: null, date: "2199-01-01" }] });
    expect(await post({ ...DAILY, text: "Walk", days: null, date: "2020-01-01" })).toMatchObject({ status: "past", nextAt: null });
    expect(await (await GET(authReq(c.a, PATH))).text()).not.toContain(canary);
    expect(await (await DELETE(authReq(c.a, `${PATH}?id=${id}`, { method: "DELETE" }))).json()).toMatchObject({ removed: { text: "Walk" }, reminders: [] });
    expect(await rowsOf("reminders", c.b.id, "*", c.admin)).toEqual(before);
  });
  it("A's own session reads only A's rows, and writes and takes none", async () => {
    expect((await c.a.client.from("reminders").select("body").eq("user_id", c.b.id)).data).toEqual([]);
    expect((await c.a.client.from("reminders").insert({ user_id: c.a.id, id: crypto.randomUUID(), body: "x", at_time: "08:00", on_days: [1], time_zone: "UTC" })).error?.code).toBe("42501");
    expect((await c.a.client.rpc("reminders_claim", { p_max: 1 })).error).not.toBeNull();
    expect((await c.a.client.rpc("reminder_set", { p_user_id: c.b.id, p_id: id, p_body: "x", p_time: "08:00", p_date: null, p_days: [1], p_zone: "UTC" })).error).not.toBeNull();
  });
});
