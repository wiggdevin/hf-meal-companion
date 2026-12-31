/** Shop together (canary): only a link that B made lets A see B's lists, only those of now, and only until one of them ends it. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { LOCAL_READY, authReq, localPair, must, resetRateLimits, type LocalAccount } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { GET, POST } from "@/app/api/shopping/people/route";
import { GET as LISTS, POST as NEW_LIST } from "@/app/api/shopping/periods/route";
import { DELETE as DELETE_LIST, GET as LIST } from "@/app/api/shopping/periods/[id]/route";
import { POST as ADD } from "@/app/api/shopping/periods/[id]/lines/route";
import { PATCH as TICK } from "@/app/api/shopping/periods/[id]/lines/[lineId]/route";
import type { ListPeople } from "@/lib/shopping/list-people";

const PEOPLE = "/api/shopping/people", PATH = "/api/shopping/periods", day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
type Answer = { people: ListPeople; code?: string };
type Shown = { id: string; shared?: string };

describe.skipIf(!LOCAL_READY)("shop together isolation (canary)", () => {
  const c = localPair("shopping-people", routeAdmin, async ({ a, b }) => { vi.stubEnv("RECIPE_PLANNING_USER_IDS", `${a.id},${b.id}`); }, () => { vi.unstubAllEnvs(); });
  const ask = async (who: LocalAccount, body?: Record<string, unknown>) => {
    resetRateLimits(); const res = await (body ? POST(authReq(who, PEOPLE, { method: "POST", body })) : GET(authReq(who, PEOPLE)));
    return { status: res.status, ...((await res.json()) as Answer & { error?: string }) };
  };
  const lists = async (who: LocalAccount) => { resetRateLimits(); return ((await (await LISTS(authReq(who, PATH))).json()) as { periods: Shown[] }).periods; };
  const make = async (who: LocalAccount, from: number, to: number) => {
    resetRateLimits(); const res = await NEW_LIST(authReq(who, PATH, { method: "POST", body: { requestId: crypto.randomUUID(), period: { startDate: day(from), endDate: day(to), timezone: "UTC", people: 1, mealCoverage: ["meal-1"], mode: "simple",
      effort: "none", maxActiveMinutes: null, variety: "balanced", budgetAmount: null, currency: null, locale: null, lockMode: "none" } } }));
    expect(res.status).toBe(201); return ((await res.json()) as { period: Shown }).period.id;
  };
  const at = (id: string) => ({ params: Promise.resolve({ id }) });
  const add = async (who: LocalAccount, id: string, name: string) => {
    resetRateLimits(); const res = await ADD(authReq(who, PATH, { method: "POST", body: { requestId: crypto.randomUUID(), line: { origin: "manual", name, identity: null, category: "manual", needGrams: null, confirmedStockGrams: null, buyGrams: null,
      packageGrams: null, purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null } } }), at(id));
    return { status: res.status, line: ((await res.json()) as { line?: { id: string; revision: number } }).line };
  };
  const tick = async (who: LocalAccount, id: string, line: { id: string; revision: number }) => {
    resetRateLimits(); return (await TICK(authReq(who, PATH, { method: "PATCH", body: { expectedRevision: line.revision, requestId: crypto.randomUUID(), patch: { checked: true } } }), { params: Promise.resolve({ id, lineId: line.id }) })).status;
  };
  const read = async (who: LocalAccount, id: string) => { resetRateLimits(); return (await LIST(authReq(who, PATH), at(id))).status; };

  it("A sees nothing of B's lists before B sends a link, and after it only the lists of now", async () => {
    const [week, old, own] = [await make(c.b, -1, 5), await make(c.b, -30, -24), await make(c.a, -1, 5)], { line } = await add(c.b, week, "Rice");
    expect([(await lists(c.a)).map((p) => p.id), await read(c.a, week), (await add(c.a, week, "X")).status, await tick(c.a, week, line!)]).toEqual([[own], 404, 404, 404]);
    const { code } = await ask(c.b, { action: "link" });
    expect((await ask(c.a, { action: "join", code: "x".repeat(43) })).status).toBe(404);
    expect(await ask(c.b, { action: "join", code })).toMatchObject({ status: 409, error: "own_link" });
    expect(await ask(c.a, { action: "join", code })).toMatchObject({ status: 200, people: { role: "guest" } });
    expect((await lists(c.a)).map((p) => [p.id, p.shared])).toEqual([[week, "theirs"], [own, undefined]]);
    expect([await read(c.a, old), await read(c.b, own), await tick(c.a, week, line!), (await add(c.a, week, "Beans")).status]).toEqual([404, 404, 200, 201]);
    expect((await must(c.admin.from("shopping_lines").select("name, checked, user_id").eq("period_id", week).order("name"))).data)
      .toEqual([{ name: "Beans", checked: false, user_id: c.b.id }, { name: "Rice", checked: true, user_id: c.b.id }]);
    resetRateLimits(); expect((await DELETE_LIST(authReq(c.a, PATH, { method: "DELETE", body: { expectedRevision: 1, requestId: crypto.randomUUID() } }), at(week))).status).toBe(404);
  });
  it("A's own session reaches neither the tables nor the functions, and B's rows stay closed to it", async () => {
    for (const table of ["shopping_list_people", "shopping_list_links"]) expect((await c.a.client.from(table).select("*")).error?.code, table).toBe("42501");
    expect((await c.a.client.rpc("shopping_list_join", { p_user_id: c.a.id, p_secret_hash: "0".repeat(64), p_most: 5 })).error?.code).toBe("42501");
    expect((await c.a.client.from("shopping_periods").select("id").eq("user_id", c.b.id)).data).toEqual([]);
  });
  it("B takes A off, and A is back to the own lists at once", async () => {
    const { people } = await ask(c.b), [week] = (await lists(c.b)).map((p) => p.id);
    expect(people).toMatchObject({ role: "owner", people: [{ id: c.a.id }] });
    expect(await ask(c.a, { action: "remove", personId: c.a.id }), "a guest cannot act for the owner").toMatchObject({ people: { role: "guest" } });
    expect(await ask(c.b, { action: "remove", personId: c.a.id })).toMatchObject({ people: { role: "alone", link: null } });
    expect([await read(c.a, week), (await lists(c.a)).some((p) => p.shared)]).toEqual([404, false]);
  });
});
