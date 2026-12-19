import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { postJson } from "./_route_helpers";

vi.mock("@/lib/ai/typesafe", () => ({ systemOne: vi.fn(async () => null) }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const { systemOne } = await import("@/lib/ai/typesafe");
const { requireUser } = await import("@/lib/server/auth");
const { POST: confirmPost } = await import("@/app/api/foods/role/confirm/route");
const { POST: advicePost } = await import("@/app/api/foods/role/advice/route");
const { MEAL_COMPONENT_ROLES } = await import("@/lib/coach/role-advice");
const { choiceAnswer, fakeClient } = await import("@/tests/helpers/role-advice-fakes");

const FOOD = "11111111-1111-4111-8111-111111111111"; const OTHER = "22222222-2222-4222-8222-222222222222";
const NOT_MEMBER = "33333333-3333-4333-8333-333333333333";
const BODY = { foodRefId: FOOD, proposedRole: "protein", currentRole: null, requiresConfirmation: true };
type Pref = { user_id: string; food_ref_id: string; status: string; role: string | null;
  no_cook: boolean; note: string | null; rev: number };
const pref = (over: Partial<Pref> = {}): Pref => ({
  user_id: "u1", food_ref_id: FOOD, status: "eats", role: null, no_cook: false, note: null, rev: 4, ...over,
});
const postC = (b: unknown) => confirmPost(postJson("https://app.test/api/foods/role/confirm", b));
const postA = (b: unknown) => advicePost(postJson("https://app.test/api/foods/role/advice", b));
const setup = (rows: Pref[]) => {
  const rpc = vi.fn(async (_n: string, args: { p_user_id: string; p_op: {
    entity_id: string; base_rev: number; payload: { role: string };
  } }): Promise<{ data: { status: string; rev?: number } | null; error: { message: string } | null }> => {
    const r = rows.find((x) => x.user_id === args.p_user_id && x.food_ref_id === args.p_op.entity_id);
    if (!r || r.rev !== args.p_op.base_rev || r.role !== null) return { data: { status: "conflict" }, error: null };
    r.role = args.p_op.payload.role; r.rev += 1; return { data: { status: "applied", rev: r.rev }, error: null };
  });
  const from = (t: string) => {
    expect(t).toBe("user_food_prefs"); const f: Record<string, string> = {};
    const q = { select: () => q, eq: (k: string, v: string) => { f[k] = v; return q; },
      maybeSingle: async () => ({
        data: rows.find((r) => Object.entries(f).every(([k, v]) => r[k as keyof Pref] === v)) ?? null, error: null,
      }) };
    return q;
  };
  vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: { rpc, from } as never });
  return { rpc, rows };
};
const TABLES = () => ({
  user_food_prefs: [{ user_id: "u1", food_ref_id: FOOD, status: "eats", role: null },
    { user_id: "u1", food_ref_id: OTHER, status: "avoid", role: "carb" }],
  food_refs: [{ id: FOOD, catalog_food_id: 9, user_food_id: null, user_foods: null },
    { id: OTHER, catalog_food_id: null, user_food_id: "uf",
      user_foods: { name: "Toast", per_100g: { protein: 9, carbohydrate: 49, fat_total: 3 } } },
    { id: NOT_MEMBER, catalog_food_id: 9, user_food_id: null, user_foods: null }],
  catalog_food_revisions: [{ catalog_food_id: 9, is_active: true, description: "Chicken, breast", prep_state: "cooked",
    catalog_food_nutrients: [{ nutrient_code: "protein", amount_per_100g: 31 },
      { nutrient_code: "carbohydrate", amount_per_100g: 0 }, { nutrient_code: "fat_total", amount_per_100g: 3.6 }] }],
});
beforeEach(() => { vi.mocked(requireUser).mockReset(); vi.mocked(systemOne).mockReset(); });

describe("role confirm and advice routes", () => {
  it("persists confirmation idempotently and handles races and unauth", async () => {
    const db = setup([pref({ no_cook: true, note: "keep" })]);
    const first = await postC(BODY);
    expect([first.status, await first.json()]).toEqual([200, { status: "persisted", role: "protein" }]);
    expect(db.rpc).toHaveBeenCalledWith("apply_sync_op", expect.objectContaining({ p_user_id: "u1",
      p_op: expect.objectContaining({ entity: "user_food_prefs", entity_id: FOOD, kind: "update", base_rev: 4,
        payload: { role: "protein" } }) }));
    expect(db.rows[0]).toMatchObject({ status: "eats", no_cook: true, note: "keep" });
    expect([await (await postC(BODY)).json(), db.rpc.mock.calls.length])
      .toEqual([{ status: "unchanged", role: "protein" }, 1]);

    const race = async (over: Partial<Pref>, impl: (r: Pref) => Promise<{ data: { status: string } | null;
      error: { message: string } | null }>) => {
      const d = setup([pref(over)]); d.rpc.mockImplementationOnce(() => impl(d.rows[0]));
      return { res: await postC(BODY), row: d.rows[0] };
    };
    const r1 = await race({ no_cook: true, note: "before" }, async (r) => {
      r.note = "another tab"; r.rev = 5; return { data: { status: "conflict" }, error: null };
    });
    expect([r1.res.status, await r1.res.json(), r1.row]).toEqual([
      409, expect.objectContaining({ error: "role_changed" }), expect.objectContaining({ role: null, note: "another tab", rev: 5 }),
    ]);
    const r2 = await race({}, async (r) => { r.role = "protein"; r.rev = 5; return { data: { status: "conflict" }, error: null }; });
    expect(await r2.res.json()).toEqual({ status: "unchanged", role: "protein" });
    const r3 = await race({}, async () => ({ data: null, error: { message: "food_role_conflict" } }));
    expect([r3.res.status, await r3.res.json()]).toEqual([409, expect.objectContaining({ error: "role_changed" })]);
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized"));
    expect((await postC(BODY)).status).toBe(401);
  });

  it.each([
    ["foreign row", [pref({ user_id: "u2", food_ref_id: OTHER, rev: 2 })], { ...BODY, foodRefId: OTHER }, 404],
    ["changed role", [pref({ role: "carb", rev: 3 })], BODY, 409],
    ["unconfirmed", [pref({ role: "carb", rev: 3 })], { ...BODY, requiresConfirmation: false }, 400],
    ["stale advice", [pref({ role: "carb", rev: 3 })], { ...BODY, currentRole: "protein" }, 409],
    ["bad enum", [pref({ role: "carb", rev: 3 })], { ...BODY, proposedRole: "produce" }, 400],
  ])("rejects %s without calling rpc", async (_l, rows, body, status) => {
    const db = setup(rows); const res = await postC(body);
    expect([res.status, db.rpc.mock.calls.length]).toEqual([status, 0]);
    if (body.currentRole === "protein") expect(await res.json()).toMatchObject({ error: "role_changed" });
    if (status === 404) expect(db.rows[0].role).toBeNull();
  });

  it("advises new member foods without writing, degrades gracefully, and validates input", async () => {
    const db = fakeClient(TABLES());
    vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: db.client });
    vi.mocked(systemOne).mockResolvedValue(choiceAnswer("protein_anchor") as never);
    const res = await postA({ foodRefIds: [FOOD] });
    expect([res.status, await res.json()]).toEqual([200, { items: [{ foodRefId: FOOD, roleAdvice: {
      foodRefId: FOOD, suggestedRole: "protein_anchor", proposedRole: "protein", currentRole: null,
      reason: MEAL_COMPONENT_ROLES.protein_anchor, confidence: 0.9, requiresConfirmation: true,
    } }] }]);
    const [p, opts] = vi.mocked(systemOne).mock.calls[0] as unknown as [
      { purpose: string; state: { food: { name: string } } }, { userId: string }];
    expect([p.purpose, p.state.food.name, opts.userId, db.writes]).toEqual(["meal-component-role", "Chicken, breast", "u1", []]);
    vi.mocked(systemOne).mockReset();
    expect(await (await postA({ foodRefIds: [OTHER, NOT_MEMBER] })).json())
      .toEqual({ items: [{ foodRefId: OTHER }, { foodRefId: NOT_MEMBER }] });
    expect(systemOne).not.toHaveBeenCalled();
    vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: fakeClient(TABLES(), { failTable: "food_refs" }).client });
    expect(await (await postA({ foodRefIds: [FOOD] })).json()).toEqual({ items: [{ foodRefId: FOOD }] });
    vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: fakeClient(TABLES()).client });
    vi.mocked(systemOne).mockRejectedValue(new Error("down"));
    expect(await (await postA({ foodRefIds: [FOOD] })).json()).toEqual({ items: [{ foodRefId: FOOD }] });
    expect([(await postA({ foodRefIds: ["not-a-uuid"] })).status,
      (await postA({ foodRefIds: Array.from({ length: 7 }, () => FOOD) })).status]).toEqual([400, 400]);
  });
});
