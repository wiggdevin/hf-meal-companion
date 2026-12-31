/** Canary for the private calendar address: it opens the calendar of the account that made it, and only that one. */
import "./local-only";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, must, mustInsert, resetRateLimits, rowsOf } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
const { GET, POST, PATCH, DELETE } = await import("@/app/api/calendar/feed/route");
const { GET: open } = await import("@/app/api/calendar/feed/[file]/route");

describe.skipIf(!LOCAL_READY)("the calendar address of each account (canary)", () => {
  const PATH = "/api/calendar/feed", tag = randomUUID().slice(0, 8), today = new Date().toISOString().slice(0, 10);
  const c = localPair("calendar-feed", routeAdmin, async ({ admin, a, b }) => {
    for (const [user, name] of [[a, "own"], [b, "canary"]] as const) {
      await must(admin.from("user_settings").upsert({ user_id: user.id, first_opened_at: `${today}T00:00:00Z`, time_zone: "UTC", meals_per_day: 3 }, { onConflict: "user_id" }));
      await mustInsert("plan_days", { user_id: user.id, local_date: today, item_overrides: { "meal-1": { baseMealId: null, title: `Plate ${name} ${tag}`,
        components: [{ name: "Rice", qty: 1, unit: "cup", role: "carb", macros: { kcal: 200, protein: 4, carbs: 45, fat: 0 } }] } } }, admin);
    }
  });
  const call = async (run: (req: Request) => Promise<Response>, method: string, body?: unknown, who = c.a) => {
    resetRateLimits(); const res = await run(authReq(who, PATH, { method, body })); expect(res.status).toBe(200); return res.json();
  };
  const read = async (path: string) => { resetRateLimits(); return open(new Request(`https://app.test${path}`), { params: Promise.resolve({ file: path.split("/").pop()! }) }); };
  afterAll(() => { vi.restoreAllMocks(); });

  it("shows A's own meals to whoever has A's address, and nothing of B", async () => {
    const theirs = (await call(POST, "POST", undefined, c.b)).path as string, before = await rowsOf("calendar_feeds", c.b.id, "*", c.admin);
    const { path } = await call(POST, "POST") as { path: string }; expect(path).not.toBe(theirs);
    expect(await (await read(path)).text()).not.toContain("Plate");
    expect(await call(PATCH, "PATCH", { names: true })).toEqual({ available: true, on: true, names: true });
    const ics = await (await read(path)).text(); expect(ics).toContain(`Plate own ${tag}`); expect(ics).not.toContain("canary");
    expect(await call(DELETE, "DELETE")).toEqual({ available: true, on: false, names: false });
    expect([(await read(path)).status, (await read(theirs)).status]).toEqual([404, 200]);
    expect(await call(GET, "GET")).toEqual({ available: true, on: false, names: false });
    expect(await rowsOf("calendar_feeds", c.b.id, "*", c.admin)).toEqual(before);
  });
  it("opens nothing while the account is locked", async () => {
    const { path } = await call(POST, "POST") as { path: string };
    await must(c.admin.auth.admin.updateUserById(c.a.id, { ban_duration: "1h" })); expect((await read(path)).status).toBe(404);
    await must(c.admin.auth.admin.updateUserById(c.a.id, { ban_duration: "none" })); expect((await read(path)).status).toBe(200);
  });
  it("shows the row to no session, not even its owner's", async () => {
    for (const id of [c.a.id, c.b.id]) expect((await c.a.client.from("calendar_feeds").select("show_names").eq("user_id", id)).error?.code).toBe("42501");
    expect((await c.a.client.from("calendar_feeds").update({ show_names: true }).eq("user_id", c.b.id)).error?.code).toBe("42501");
  });
});
