import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRANCH_URL, PROD_URL } from "./_ui_fixtures";

const mocks = vi.hoisted(() => ({ adminClient: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocks.adminClient() }));
const roleAudit = await import("@/scripts/food-role-audit");
const memAudit = await import("@/scripts/food-membership-audit");
const OWNER = "00f069d2-0000-4000-8000-000000000000";
const row = (name: string, role: string | null, per_100g: Record<string, number>, rev = 3) =>
  ({ user_id: OWNER, food_ref_id: `ref-${name}`, status: "eats", role, no_cook: false, note: null, rev, name, per_100g });
const ROLE_ROWS = [
  row("Soup, beef", "carb", { protein: 3.3, carbohydrate: 4, fat_total: 2.1 }),
  row("Game meat, deer, raw", "fat", { protein: 23, carbohydrate: 0, fat_total: 2.4 }),
  row("Beef jerky", "protein", { protein: 33.2, carbohydrate: 11, fat_total: 25.6 }),
  row("Olive oil", "fat", { fat_total: 100 }), row("Honey", "carb", {}),
  row("Mystery stew", "protein", { protein: 1, carbohydrate: 6, fat_total: 1 }),
  row("Almonds", null, { protein: 21, carbohydrate: 22, fat_total: 50 }),
];
const CONTRADICTIONS = [
  ["11111111-1111-4111-8111-111111111111", "Watermélon, raw", 3, "conflict", "2026-09-18T00:00:00.000Z", "2026-09-19T00:00:00.000Z"],
  ["22222222-2222-4222-8222-222222222222", "Rice, cooked", 2, "conflict", "2026-09-19T00:00:00.000Z", "2026-09-18T00:00:00.000Z"],
  ["33333333-3333-4333-8333-333333333333", "Carrots, raw", 3, "partial", "2026-09-19T00:00:00.000Z", null],
].map(([user_id, name_norm, row_count, kind, eats_updated_at, avoid_updated_at], i) => ({
  user_id, name_norm, row_count, kind, eats_updated_at, avoid_updated_at, ref_ids: [`ref-${i}a`, `ref-${i}b`],
}));
beforeEach(() => { vi.clearAllMocks(); mocks.adminClient.mockReturnValue({ rpc: mocks.rpc }); vi.stubEnv("SUPABASE_URL", BRANCH_URL); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("food-role-audit", () => {
  it("plans name/calorie fixes using per_100g keys, skips null roles and crab apples, and parses flags", () => {
    expect(roleAudit.planRoleFixes(ROLE_ROWS).map((f) => [f.row.name, f.from, f.to]))
      .toEqual([["Soup, beef", "carb", "protein"], ["Game meat, deer, raw", "fat", "protein"]]);
    const cal = roleAudit.planRoleFixes(ROLE_ROWS, true);
    expect([cal.find((f) => f.row.name === "Mystery stew")?.source, cal.some((f) => f.row.name === "Almonds")])
      .toEqual(["calories", false]);
    const dish = (per100: Record<string, number>) => row("Mystery casserole", "carb", per100);
    expect(roleAudit.planRoleFixes([dish({ protein: 2, carbohydrate: 5, fat_total: 9 })], true).map((f) => [f.to, f.source]))
      .toEqual([["fat", "calories"]]);
    expect(roleAudit.planRoleFixes([dish({ protein: 0, carbs: 5, fat: 9 })], true)).toEqual([]);
    expect(roleAudit.planRoleFixes([row("Crab apple", "carb", { protein: 0.4, carbohydrate: 20, fat_total: 0.3 })], true)).toEqual([]);
    expect(roleAudit.parseArgs(["--user-id", OWNER, "--fix", "--production"]))
      .toEqual({ userId: OWNER, includeCalorieCalls: false, fix: true, production: true });
    expect(() => roleAudit.parseArgs(["--user-id", "nope"])).toThrow(/uuid/);
    expect(() => roleAudit.parseArgs(["--force"])).toThrow(/unknown/);
  });
  it("guards production writes, sends sync ops at base_rev, and stops on conflict", async () => {
    vi.stubEnv("SUPABASE_URL", PROD_URL);
    await expect(roleAudit.main(["--fix"])).rejects.toThrow(/without --production/);
    expect(mocks.adminClient).not.toHaveBeenCalled();
    const rpc = vi.fn(async () => ({ data: { status: "applied", rev: 4 }, error: null }));
    await roleAudit.applyRoleFixes({ rpc } as never, roleAudit.planRoleFixes(ROLE_ROWS));
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledWith("apply_sync_op", { p_user_id: OWNER, p_op: expect.objectContaining({
      entity: "user_food_prefs", entity_id: "ref-Soup, beef", kind: "update", base_rev: 3,
      payload: { food_ref_id: "ref-Soup, beef", status: "eats", role: "protein", no_cook: false, note: null },
    }) });
    const conflict = vi.fn(async () => ({ data: { status: "conflict" }, error: null }));
    await expect(roleAudit.applyRoleFixes({ rpc: conflict } as never, roleAudit.planRoleFixes(ROLE_ROWS))).rejects.toThrow(/refused/);
    expect(conflict).toHaveBeenCalledTimes(1);
  });
  it("paginates past PostgREST's 1,000-row cap to load, repair, and verify all 1,200 rows", async () => {
    const COUNT = 1200, refs = Array.from({ length: COUNT }, (_, i) => `ref-${String(i).padStart(4, "0")}`);
    const tables: Record<string, Record<string, unknown>[]> = {
      user_food_prefs: refs.map((id, i) => ({ user_id: OWNER, food_ref_id: id, status: i % 7 === 0 ? "avoid" : "eats",
        role: "carb", no_cook: false, note: null, rev: 1 })),
      food_refs: refs.map((id, i) => ({ id, kind: "user", user_food_id: `food-${i}` })),
      user_foods: refs.map((_, i) => ({ id: `food-${i}`, name: `Soup, beef #${i}`,
        per_100g: { protein: 3.3, carbohydrate: 4, fat_total: 2.1 }, deleted_at: null })),
    };
    const ranges: [number, number][] = [];
    const from = (table: string) => {
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      let range: [number, number] | null = null;
      const b = {
        select: () => b, order: () => b,
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
        range: (s: number, e: number) => (ranges.push(range = [s, e]), b),
        then: (res: (v: { data: Record<string, unknown>[]; error: null }) => void) => {
          const rows = tables[table].filter((r) => filters.every((fn) => fn(r))), [s, e] = range ?? [0, rows.length - 1];
          res({ data: rows.slice(s, Math.min(e + 1, s + 1000)).map((r) => ({ ...r })), error: null });
        },
      };
      return b;
    };
    const rpc = vi.fn(async (_n: string, args: { p_op: { entity_id: string; base_rev: number; payload: { role: string } } }) => {
      const t = tables.user_food_prefs.find((r) => r.food_ref_id === args.p_op.entity_id)!;
      if (t.rev !== args.p_op.base_rev) return { data: { status: "conflict" }, error: null };
      t.role = args.p_op.payload.role; t.rev = (t.rev as number) + 1;
      return { data: { status: "applied", rev: t.rev }, error: null };
    });
    const admin = { from, rpc }, loaded = await roleAudit.loadPrefRows(admin as never);
    expect([loaded.length, new Set(loaded.map((r) => r.food_ref_id)).size]).toEqual([COUNT, COUNT]);
    expect(ranges).toEqual([[0, roleAudit.PAGE - 1], [roleAudit.PAGE, 2 * roleAudit.PAGE - 1],
      [2 * roleAudit.PAGE, 3 * roleAudit.PAGE - 1]]);
    mocks.adminClient.mockReturnValue(admin); vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await roleAudit.main(["--fix"]);
    expect([rpc.mock.calls.length, tables.user_food_prefs.every((r) => r.role === "protein")]).toEqual([COUNT, true]);
    expect(log).toHaveBeenCalledWith(`repaired: ${COUNT}; verified: 0 mismatches remain`);
  });
});

describe("food-membership-audit", () => {
  it("--fix resolves conflicts and partial marks, and enforces hostname/guard rules", async () => {
    let reads = 0;
    mocks.rpc.mockImplementation(async (name: string) => name === "food_membership_contradictions"
      ? { data: ++reads === 1 ? CONTRADICTIONS : [], error: null } : { data: { rev: 1_800_000_000_000 }, error: null });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await memAudit.main(["--fix"]);
    expect(mocks.rpc.mock.calls.filter(([n]) => n === "set_food_membership").map(([, a]) => a)).toEqual([
      expect.objectContaining({ p_name_norm: "watermelon", p_status: "avoid" }),
      expect.objectContaining({ p_name_norm: "rice", p_status: "eats" }),
      expect.objectContaining({ p_name_norm: "carrots", p_status: "eats" }),
    ]);
    expect(log.mock.calls.flat()).toContain("food membership contradictions: 0");
    for (const [url, ref] of [[PROD_URL, "fivatgdpuenszxxnijpc"], ["https://example.com/?ref=fivatgdpuenszxxnijpc", null],
      ["not a url", null], [undefined, null], ["http://127.0.0.1:54321", "local"]] as [string | undefined, string | null][]) {
      expect(memAudit.projectRef(url)).toBe(ref);
    }
    vi.clearAllMocks(); vi.stubEnv("SUPABASE_URL", PROD_URL);
    await expect(memAudit.main(["--fix"])).rejects.toThrow(/refuses production project .* without --production/);
    expect([mocks.adminClient.mock.calls.length, mocks.rpc.mock.calls.length]).toEqual([0, 0]);
    for (const [args, url] of [[["--fix", "--production"], PROD_URL], [[], PROD_URL],
      [["--fix"], BRANCH_URL], [["--fix"], "http://127.0.0.1:54321"]] as [string[], string][]) {
      expect(() => memAudit.assertWriteTarget(args, url)).not.toThrow();
    }
    for (const [args, url, re] of [[["--fix", "--production"], BRANCH_URL, /is not production/],
      [["--production"], PROD_URL, /only applies together with --fix/], [["--fix"], undefined, /cannot identify/],
      [["--fix"], "https://example.com", /cannot identify/],
      [["--branch-check"], PROD_URL, /--branch-check refuses production/]] as [string[], string | undefined, RegExp][]) {
      expect(() => memAudit.assertWriteTarget(args, url)).toThrow(re);
    }
  });
});
