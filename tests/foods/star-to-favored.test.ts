/** W13 acceptance 3: star-to-Favored converges (second run writes 0) and never overrides Avoid. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type QueryLog, type Row } from "@/tests/helpers/occasion-fake-db";

const state = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.client }));
const { assertWriteTarget, commitStarMerge, planStarMerge, summarize } = await import("@/scripts/star-to-favored");

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PROD = "https://fivatgdpuenszxxnijpc.supabase.co";
let queries: QueryLog[] = [];
const rpc = (tables: Record<string, Row[]>) => (name: string, args: Record<string, unknown>) => {
  if (name !== "set_food_membership") throw new Error(`unexpected rpc ${name}`);
  const rows = (tables.food_membership_revisions ??= []);
  const hit = rows.find((r) => r.user_id === args.p_user && r.name_norm === args.p_name_norm);
  if (hit) Object.assign(hit, { status: args.p_status, rev: args.p_rev });
  else rows.push({ user_id: args.p_user, name_norm: args.p_name_norm, status: args.p_status, rev: args.p_rev });
  return { rev: args.p_rev, status: args.p_status, updated: 1, truncated: false, notes_kept: 0 };
};
const loadFixture = () => {
  const foods = [
    { id: "f-favor", user_id: USER, name: "Oat milk" }, { id: "f-eats", user_id: USER, name: "Salmon" },
    { id: "f-avoid", user_id: USER, name: "Peanut butter" }, { id: "f-legacy-avoid", user_id: USER, name: "Shrimp" },
  ];
  const refs = foods.map((f) => ({ id: `ref-${f.id}`, kind: "user", catalog_food_id: null, user_food_id: f.id }));
  const tables: Record<string, Row[]> = {
    favorites_foods: refs.map((r, i) => ({ user_id: USER, food_ref_id: r.id, deleted_at: null, sort: i })),
    food_refs: refs, user_foods: foods, catalog_food_revisions: [],
    food_membership_revisions: [{ user_id: USER, name_norm: "salmon", status: "eats", rev: 1 },
      { user_id: USER, name_norm: "peanut butter", status: "avoid", rev: 1 }],
    user_food_prefs: [{ user_id: USER, food_ref_id: "ref-f-legacy-avoid", status: "avoid", updated_at: "2026-01-01" }],
  };
  const fake = fakeDb(tables, rpc(tables)); state.client = fake.client; queries = fake.queries; return tables;
};
const addRef = (t: Record<string, Row[]>, refId: string, userFoodId: string, sort?: number) => {
  t.food_refs.push({ id: refId, kind: "user", catalog_food_id: null, user_food_id: userFoodId });
  if (sort !== undefined) t.favorites_foods.push({ user_id: USER, food_ref_id: refId, deleted_at: null, sort });
};
const planAndCommit = async () => {
  const plan = await planStarMerge(state.client as never);
  return { plan, written: await commitStarMerge(state.client as never, plan) };
};

beforeEach(() => { state.client = null; queries = []; });

describe("star-to-favored", () => {
  it("validates write target flags against branch vs production URLs", () => {
    expect(() => assertWriteTarget(["--commit"], "https://abcdefghij0123456789.supabase.co")).not.toThrow();
    expect(() => assertWriteTarget(["--commit"], PROD)).toThrow(/refuses production/);
    expect(() => assertWriteTarget(["--production"], PROD)).toThrow(/only applies together with --commit/);
    expect(() => assertWriteTarget(["--branch-check"], PROD)).toThrow(/--branch-check refuses production/);
  });

  it("merges neutral only, preserves legacy/50+/deleted Avoid, converges, skips ghost/deleted/foreign, scopes reads", async () => {
    const t = loadFixture(); const { plan, written } = await planAndCommit();
    expect(summarize(plan, t.favorites_foods.length)).toEqual({ starredRows: 4, pairs: 4, toFavor: 1,
      alreadyFavored: 1, skippedAvoid: 2, skippedForeign: 0, skippedUnreadable: 0 });
    expect(written).toBe(1); const m = t.food_membership_revisions;
    expect(m.find((r) => r.name_norm === "oat milk")?.status).toBe("eats");
    expect(m.find((r) => r.name_norm === "peanut butter")?.status).toBe("avoid");
    expect(m.find((r) => r.name_norm === "salmon")?.status).toBe("eats");
    expect(plan.entries.find((e) => e.family === "shrimp")?.status).toBe("avoid");
    expect(t.user_food_prefs.find((p) => p.food_ref_id === "ref-f-legacy-avoid")?.status).toBe("avoid");
    expect(m.some((r) => r.name_norm === "shrimp")).toBe(false); expect((await planAndCommit()).written).toBe(0);
    addRef(t, "ref-ghost", "missing", 9);
    const gp = await planStarMerge(state.client as never);
    expect(gp).toMatchObject({ skippedUnreadable: 1 }); expect(gp.entries).toHaveLength(4);
    t.user_foods.push({ id: "f-gone", user_id: USER, name: "Kale", deleted_at: "2026-09-01T00:00:00Z" });
    addRef(t, "ref-f-gone", "f-gone", 13);
    const kp = await planStarMerge(state.client as never);
    expect(kp.entries.some((e) => e.family === "kale")).toBe(false); expect(kp.skippedUnreadable).toBe(2);
    const t1 = loadFixture();
    for (let i = 0; i < 51; i += 1) {
      t1.catalog_food_revisions.push({ catalog_food_id: 1000 + i, description: `Tuna, cut ${i}`, is_active: true });
      t1.food_refs.push({ id: `ref-tuna-${String(i).padStart(2, "0")}`, kind: "catalog", catalog_food_id: 1000 + i, user_food_id: null });
    }
    t1.favorites_foods.push({ user_id: USER, food_ref_id: "ref-tuna-00", deleted_at: null, sort: 10 });
    t1.user_food_prefs.push({ user_id: USER, food_ref_id: "ref-tuna-50", status: "avoid", updated_at: "2020-01-01" });
    expect((await planAndCommit()).plan.entries.find((e) => e.family === "tuna")?.status).toBe("avoid");
    expect(t1.food_membership_revisions.some((r) => r.name_norm === "tuna")).toBe(false);
    const t2 = loadFixture();
    t2.user_foods.push({ id: "f-tuna-gone", user_id: USER, name: "Tuna", deleted_at: "2026-09-01T00:00:00Z" },
      { id: "f-foreign", user_id: OTHER, name: "Grandma stew" });
    addRef(t2, "ref-f-tuna-gone", "f-tuna-gone"); addRef(t2, "ref-foreign", "f-foreign", 11);
    t2.catalog_food_revisions.push({ catalog_food_id: 777, description: "Tuna", is_active: true });
    t2.food_refs.push({ id: "ref-cat-tuna", kind: "catalog", catalog_food_id: 777, user_food_id: null });
    t2.user_food_prefs.push({ user_id: USER, food_ref_id: "ref-f-tuna-gone", status: "avoid", updated_at: "2026-08-01" });
    t2.favorites_foods.push({ user_id: USER, food_ref_id: "ref-cat-tuna", deleted_at: null, sort: 12 });
    const { plan: p2 } = await planAndCommit();
    expect(p2.entries.find((e) => e.family === "tuna")?.status).toBe("avoid");
    expect(t2.food_membership_revisions.some((r) => r.name_norm === "tuna")).toBe(false);
    expect(p2.skippedForeign).toBe(1); expect(summarize(p2, t2.favorites_foods.length).skippedForeign).toBe(1);
    expect(p2.entries.some((e) => e.family.includes("stew"))).toBe(false);
    expect(t2.food_membership_revisions.some((r) => String(r.name_norm).includes("stew"))).toBe(false);
    expect(queries.filter((q) => q.table === "user_foods" && !q.filters.includes("is:deleted_at"))
      .every((q) => q.filters.includes("eq:user_id") || q.filters.length === 1)).toBe(true);
    for (const table of ["food_membership_revisions", "user_food_prefs"]) {
      const reads = queries.filter((q) => q.table === table);
      expect(reads.length).toBeGreaterThan(0); expect(reads.every((q) => q.filters.includes("eq:user_id"))).toBe(true);
    }
    const named = queries.filter((q) => q.table === "user_foods" && q.filters.includes("is:deleted_at"));
    expect(named.length).toBeGreaterThan(0); expect(named.every((q) => q.filters.includes("eq:user_id"))).toBe(true);
  });
});
