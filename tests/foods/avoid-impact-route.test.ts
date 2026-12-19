import { beforeEach, describe, expect, it, vi } from "vitest";
import { postJson } from "./_route_helpers";

const m = vi.hoisted(() => ({ requireUser: vi.fn(), rate: vi.fn(), instance: vi.fn() }));
vi.mock("@/lib/server/auth", async (a) => ({ ...await a<typeof import("@/lib/server/auth")>(), requireUser: m.requireUser }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: m.rate, enforceInstanceRateLimit: m.instance }));
import { GET as impactGet, POST as impactPost } from "@/app/api/foods/avoid-impact/route";
import { GET as dietGet } from "@/app/api/foods/diet/route";

type Row = Record<string, unknown>;
const SELS: Row[] = [
  { local_date: "9999-01-01", slot_id: "meal-1", recipe_id: "recipe-a", recipe_name: "Peanut bowl",
    recipe_revision_id: "rev-a", ingredient_snapshot: [{ name: "peanuts" }, { name: "rice" }] },
  { local_date: "9999-01-02", slot_id: "meal-2", recipe_id: "recipe-b", recipe_name: "Peanut bowl eaten",
    recipe_revision_id: "rev-b", ingredient_snapshot: [{ name: "peanuts" }] },
];
const DAYS: Row[] = [
  { local_date: "9999-01-01", eaten_slots: {}, item_overrides: {}, swaps: {} },
  { local_date: "9999-01-02", eaten_slots: { "meal-2": { eaten_at: "9999-01-02T12:00:00Z" } }, item_overrides: {}, swaps: {} },
];
const db = (o: { selections?: Row[]; days?: Row[]; refs?: Row[] } = {}) => ({
  from: vi.fn((t: string) => {
    const c: Record<string, unknown> = {};
    for (const k of ["select", "eq", "is", "gte", "order"]) c[k] = vi.fn(() => c);
    c.maybeSingle = async () => ({ data: { time_zone: "UTC" }, error: null });
    c.limit = async () => ({ data: t === "recipe_plan_selections" ? o.selections ?? SELS : o.days ?? DAYS, error: null });
    c.in = async () => ({ data: t === "food_refs" ? o.refs ?? [] : [], error: null });
    return c;
  }),
});
const impact = async (o: Parameters<typeof db>[0], foods: Row[]) => {
  const client = db(o); m.requireUser.mockResolvedValue({ client, userId: "account-a" });
  const res = await impactPost(postJson("http://localhost/api/foods/avoid-impact", { foods }));
  return { status: res.status, body: await res.json(), client };
};
const sel = (slot_id: string, ingredient_snapshot: unknown) => ({ local_date: "9999-01-01", slot_id, recipe_id: slot_id,
  recipe_name: slot_id, recipe_revision_id: slot_id, ingredient_snapshot });
beforeEach(() => { m.requireUser.mockReset(); m.rate.mockReset(); m.instance.mockReset(); });

describe("avoid-impact and diet routes", () => {
  it("counts future instances, aliases, incomplete bounds, swaps, and catalog refs", async () => {
    const base = await impact({}, [{ id: "peanut", name: "peanut" }, { id: "chicken", name: "chicken" }]);
    expect([base.status, base.body]).toEqual([200, { byId: {
      peanut: { count: 1, complete: true }, chicken: { count: 0, complete: true },
    } }]);
    expect(base.client.from).toHaveBeenCalledWith("recipe_plan_selections");
    expect(base.client.from).toHaveBeenCalledWith("plan_days");
    expect((await impact({ selections: [sel("meal-1", [{ name: "black beans", foodDbId: "black-beans-cooked" }])] },
      [{ id: "beans", name: "Black beans, cooked" }])).body).toEqual({ byId: { beans: { count: 1, complete: true } } });
    expect((await impact({ selections: [sel("meal-1", null), sel("meal-2", [{}])] },
      [{ id: "peanut", name: "peanut" }])).body).toEqual({ byId: { peanut: { count: 0, complete: false } } });
    expect((await impact({ selections: [sel("meal-1", [{ name: "peanuts" }])],
      days: [{ local_date: "9999-01-01", eaten_slots: {}, item_overrides: {}, swaps: { "meal-1": "replacement" } }] },
    [{ id: "peanut", name: "peanut" }])).body).toEqual({ byId: { peanut: { count: 0, complete: false } } });

    const refRes = await impact({ selections: [sel("meal-1", [{ name: "mixed legumes", foodRefId: "ref-1" }])],
      days: [{ local_date: "9999-01-01", eaten_slots: {},
        item_overrides: { "meal-2": { removed: true, cleared: true } }, swaps: { "meal-2": "old-swap" } }],
      refs: [{ id: "ref-1", catalog_food_id: 42, user_food_id: null }] },
    [{ id: "beans", name: "Black beans, cooked", catalogFoodId: 42 }]);
    expect(refRes.body).toEqual({ byId: { beans: { count: 1, complete: true } } });
    const det = await impactGet(new Request(
      "http://localhost/api/foods/avoid-impact?q=Black%20beans%2C%20cooked&kind=ingredient&catalogFoodId=42"));
    expect([det.status, (await det.json()).count]).toEqual([200, 1]);
    expect((await impact({}, [{ id: "beans", name: "Black beans, cooked", catalogFoodId: null }])).status).toBe(200);
  });

  it("reads only the authenticated diet row and exposes no PUT writer", async () => {
    const readEq = vi.fn(() => ({ maybeSingle: async () => ({
      data: { diet_prefs: { flags: ["vegan"], text: "gentle" }, rev: 4 }, error: null,
    }) }));
    m.requireUser.mockResolvedValue({ client: { from: vi.fn(() => ({ select: () => ({ eq: readEq }) })) }, userId: "account-a" });
    const res = await dietGet(new Request("http://localhost/api/foods/diet"));
    expect([res.status, await res.json()]).toMatchObject([200, { rev: 4, dietPrefs: { flags: ["vegan"] } }]);
    expect(readEq).toHaveBeenCalledWith("user_id", "account-a");
    expect(m.instance).toHaveBeenCalledWith(expect.stringMatching(/^foods:diet:pre:ip:/), 120, 60);
    expect(m.rate).toHaveBeenCalledWith("foods:diet:account-a", 30, 60, "fail_open");
    expect("PUT" in (await import("@/app/api/foods/diet/route"))).toBe(false);
  });
});
