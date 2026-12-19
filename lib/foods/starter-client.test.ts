// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { FOOD_PREF_REFS_KEY, setFoodMembership } from "@/lib/foods/prefs-client";
import { TEST_USER } from "@/tests/helpers/account";
import { persistStarterSelection, type StarterWriter } from "./starter-client";
import { starterChoices, starterFood } from "./starter";
import { EMPTY_RULES } from "@/tests/helpers/coloc/lib/foods/_harness";

const [CB, TB, EW, WP] = ["chicken-breast-roasted", "turkey-breast-roasted", "egg-white", "whey-protein-powder"];
const choices = starterChoices([], EMPTY_RULES);
const base = { [CB]: "eats", [TB]: "eats", "white-rice-cooked": "eats",
  "brown-rice-cooked": "eats", "olive-oil": "eats", "avocado-oil": "eats", [EW]: "avoid" } as const;
const TWELVE = [CB, TB, EW, "greek-yogurt-plain-nonfat", "white-rice-cooked", "brown-rice-cooked",
  "oatmeal-cooked", "banana", "olive-oil", "avocado-oil", "avocado", "almonds"] as const;
type FoodMap = Record<string, ReturnType<typeof starterFood>>;
const rulesWith = (patch: Partial<typeof EMPTY_RULES>) => vi.fn(async () => ({ profile: { ...EMPTY_RULES, ...patch }, instances: [] }));
const fakeSupabase = () => {
  const rows: { id: string; name: string; catalog_food_id: null }[] = [];
  const out = { client: null as unknown, userRefCalls: 0, membershipRpcCalls: 0 };
  const from = (table: string) => {
    if (table !== "user_foods") throw new Error(table);
    const f: Record<string, unknown> = {}; let staged: typeof rows[number] | null = null; const s = () => c;
    const c = { select: s, in: s, is: s, order: s, limit: s, eq: (k: string, v: unknown) => { f[k] = v; return c; },
      upsert: (r: { id: string; name: string }) => { rows.push(staged = { ...r, catalog_food_id: null }); return c; },
      maybeSingle: async () => ({ data: staged ?? rows.find((r) => r.name === f.name) ?? null, error: null }) };
    return c;
  };
  out.client = { auth: { getClaims: async () => ({ data: { claims: { sub: TEST_USER } } }) }, from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "set_food_membership") { out.membershipRpcCalls += 1;
        return { data: { rev: 0, status: args.p_status, updated: 1, truncated: false }, error: null }; }
      return name === "get_or_create_food_ref"
        ? { data: `22222222-2222-4222-8222-${String(++out.userRefCalls).padStart(12, "0")}`, error: null }
        : { data: null, error: { message: "unexpected rpc" } };
    } };
  return out;
};
describe("starter membership persistence", () => {
  let mark = vi.fn<StarterWriter["mark"]>(async () => {});
  const run = (marks: Record<string, "eats" | "avoid" | "neutral"> = base, saved: FoodMap = {},
    extra: Partial<StarterWriter> = {}, allowed = choices, mode?: "reviewed" | "suggested") =>
    persistStarterSelection(marks, allowed, { existing: () => saved, mark, save: (f) => { saved[f.id] = f; }, ...extra }, mode);
  const wrote = (id: string) => mark.mock.calls.some(([f]) => f.id === `starter:${id}`);
  beforeEach(() => { globalThis.indexedDB = new IDBFactory(); localStorage.clear(); bindAccount(TEST_USER);
    mark = vi.fn<StarterWriter["mark"]>(async () => {}); });
  afterEach(() => unbindAccount());
  it.each([
    ["rejects only after every sibling in its batch has settled", async () => {
      const saved: FoodMap = {};
      mark.mockImplementation(async (food) => {
        if (food.id === `starter:${CB}`) throw new Error("boom");
        await new Promise((r) => setTimeout(r, 5)); });
      await expect(run(base, saved)).rejects.toThrow("boom");
      expect(Object.keys(saved).sort()).toEqual(["starter:brown-rice-cooked", `starter:${TB}`, "starter:white-rice-cooked"]);
      mark.mockClear().mockImplementation(async () => {});
      expect([await run(base, saved), wrote(TB)]).toEqual([4, false]); }],
    ["writes reviewed eats and avoids through membership path and is idempotent", async () => {
      const saved: FoodMap = {};
      expect([await run(base, saved), mark.mock.calls.length, saved[`starter:${EW}`].status, await run(base, saved)])
        .toEqual([7, 7, "avoid", 0]); }],
    ["replaces an old mark and rejects an unsafe eat", async () => {
      await run(base, { [`starter:${CB}`]: starterFood(CB, "avoid") }); expect(mark).toHaveBeenCalledTimes(7); mark.mockClear();
      await run({ ...base, [WP]: "eats" }, {}, {}, starterChoices([], { ...EMPTY_RULES, avoid_allergens: ["dairy"] }));
      expect(wrote(WP)).toBe(false); }],
    ["keeps a food excluded between reread and write out (TOCTOU)", async () => {
      const [saved, freshRules] = [{} as FoodMap, rulesWith({ avoid_allergens: ["dairy"] })];
      await run({ ...base, [WP]: "eats" }, saved, { freshRules });
      expect([freshRules.mock.calls.length, wrote(WP), saved[`starter:${WP}`]]).toEqual([1, false, undefined]); }],
    ["writes no Eats mark when fresh unjudgeable category excludes every starter", async () => {
      await run(base, {}, { freshRules: rulesWith({ banned_categories: ["poultry", "beef"] }) });
      expect(mark.mock.calls.map(([f]) => f.status)).toEqual(["avoid"]); }],
  ])("%s", async (_n, fn) => { await fn(); });
  it.each([
    ["blocks write when fresh rule drops below floor",
      { ...base, [CB]: "neutral", [TB]: "neutral", "lentils-cooked": "eats", "black-beans-cooked": "eats" } as const,
      rulesWith({ banned_categories: ["beans"] }), "A rule just changed what's safe to eat — go back to Foods and choose again."],
    ["fails closed when fresh-rules read fails", base, vi.fn(async () => null),
      "Couldn’t verify your food rules. Go back to Foods and retry."],
  ])("%s", async (_n, picks, freshRules, msg) => {
    await expect(run(picks, {}, { freshRules })).rejects.toThrow(msg); expect(mark).not.toHaveBeenCalled(); });
  it.each([
    ["writes no eats for avoid_food_ref_ids regardless of cache warmth", async () => {
      localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [TEST_USER]:
        { [`starter:${TB}`]: { userRefId: "ref-turkey", syncedAt: "2026-11-01T00:00:00.000Z" } } }));
      const [freshRules, picks] = [rulesWith({ avoid_food_ref_ids: ["ref-turkey"] }),
        { ...base, "salmon-wild-sockeye-cooked": "eats" } as const];
      const eats = () => mark.mock.calls.filter(([f]) => f.status === "eats").map(([f]) => f.id);
      await run(picks, {}, { freshRules }).catch(() => undefined); expect(eats()).toEqual([]);
      localStorage.removeItem(FOOD_PREF_REFS_KEY); mark.mockClear();
      await run(picks, {}, { freshRules }).catch(() => undefined); expect(eats()).toEqual([]); }],
    ["writes reviewed Avoid over prior Eat but preserves it during auto-seed", async () => {
      const cur = { [`starter:${EW}`]: starterFood(EW, "eats") };
      expect([await run(base, cur, { save: vi.fn() }, choices, "reviewed"),
        mark.mock.calls.some(([f]) => f.id === `starter:${EW}` && f.status === "avoid")]).toEqual([7, true]);
      mark.mockClear();
      expect([await run(base, cur, { save: vi.fn() }, choices, "suggested"), wrote(EW)]).toEqual([6, false]); }],
    ["batches 12 writes concurrently and skips acknowledgement RPC", async () => {
      const fake = fakeSupabase(); let [active, maxActive] = [0, 0];
      mark.mockImplementation(async (food, h) => {
        maxActive = Math.max(maxActive, ++active);
        try { await setFoodMembership(food.name, food.status === "neutral" ? null : food.status,
          { food, account: h, acknowledge: false, note: food.note ?? null, supabase: fake.client as never });
        } finally { active -= 1; } });
      expect([await run(Object.fromEntries(TWELVE.map((id) => [id, "eats" as const]))),
        maxActive > 1 && maxActive <= 4, fake.userRefCalls, fake.membershipRpcCalls]).toEqual([12, true, 12, 0]); }],
  ])("%s", async (_n, fn) => { await fn(); });
});
