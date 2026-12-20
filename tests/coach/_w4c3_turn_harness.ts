import { afterEach, beforeEach, vi } from "vitest";
import { withSpendRpc } from "@/tests/ai/spend-admin";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { FoodDetail, FoodSearchHit } from "@/lib/server/catalog";
import { mapCatalogFoodHit } from "@/lib/server/coach";

export type Row = Record<string, unknown>;
export type Write = { table: string; op: "insert" | "update" | "upsert"; row: Row };
export const uid = (s: string) => `3f1b1a2c-0000-4000-8000-${s.padStart(12, "0")}`;
export const TEST_ID = uid("10"), RICE_REF = uid("1a"), CHEESE_REF = uid("c1"), RICE_ALT_REF = uid("e1");
export const RESTRICTED: Record<string, Row[]> = { constraint_profiles: [{ rev: 1, conditions: [], notes: null,
  avoid_allergens: ["gluten", "dairy", "apple"], avoid_food_ref_ids: [],
  banned_categories: ["onion_garlic", "simple_sugars"], custom_rules: [] }] };
const never = new Promise<never>(() => {});
const NOOP = ["neq", "gt", "lt", "range", "ilike", "or", "delete"];
type DbOpts = { spend?: boolean; persist?: boolean; stall?: string[]; insertError?: unknown;
  onFrom?: (t: string) => void; rpc?: (n: string, a: Row) => Promise<{ data: unknown; error: unknown }> };

export function makeDb(tables: Record<string, Row[]> = {}, opts: DbOpts = {}) {
  const writes: Write[] = [], reads: { table: string; filters: Row }[] = [];
  const from = (table: string) => {
    opts.onFrom?.(table);
    const read = { table, filters: {} as Row }, checks: ((r: Row) => boolean)[] = [];
    reads.push(read);
    let op: "select" | "insert" | "update" | "upsert" = "select";
    let head = false, limit = 1000, desc = false, sortCol: string | null = null;
    const rows = () => {
      const data = (tables[table] ?? []).filter((r) => checks.every((fn) => fn(r)));
      if (sortCol) {
        const col = sortCol;
        data.sort((a, b) => {
          const av = a[col], bv = b[col];
          const c = typeof av === "number" && typeof bv === "number"
            ? av - bv : String(av ?? "").localeCompare(String(bv ?? ""));
          return desc ? -c : c;
        });
      }
      return data.slice(0, limit);
    };
    const reply = <T,>(v: T) => opts.stall?.includes(`${table}:${op}`) ? never : Promise.resolve(v);
    const record = (k: "insert" | "update" | "upsert", row: Row) => {
      op = k; writes.push({ table, op: k, row });
      if (k === "insert" && opts.persist) (tables[table] ??= []).push(row);
      return chain;
    };
    const add = (fn: (r: Row) => boolean, c?: string, v?: unknown) => {
      if (c) read.filters[c] = v; checks.push(fn); return chain;
    };
    const chain: Record<string, unknown> = {};
    Object.assign(chain, Object.fromEntries(NOOP.map((k) => [k, () => chain])), {
      select: (_c?: string, o?: { head?: boolean }) => { head = o?.head === true; return chain; },
      eq: (c: string, v: unknown) => add((r) => !(c in r) || r[c] === v, c, v),
      is: (c: string, v: unknown) => add((r) => v === null ? r[c] == null : r[c] === v, c, v),
      in: (c: string, vs: readonly unknown[]) => add((r) => !(c in r) || vs.includes(r[c])),
      gte: (c: string, v: number) => add((r) => typeof r[c] !== "number" || (r[c] as number) >= v),
      lte: (c: string, v: number) => add((r) => typeof r[c] !== "number" || (r[c] as number) <= v),
      textSearch: (c: string, q: string) =>
        add((r) => q.split(" OR ").some((t) => String(r[c]).toLowerCase().includes(t))),
      order: (c: string, o?: { ascending?: boolean }) => { sortCol = c; desc = o?.ascending === false; return chain; },
      limit: (n: number) => { limit = n; return chain; },
      insert: (r: Row) => record("insert", r), update: (r: Row) => record("update", r), upsert: (r: Row) => record("upsert", r),
      maybeSingle: () => reply({ data: rows()[0] ? { ...rows()[0] } : null, error: null }),
      single: () => reply({ data: rows()[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
        if (op === "insert" && opts.insertError) return reply({ data: null, error: opts.insertError }).then(res, rej);
        const data = op === "select" ? rows() : null;
        return reply({ data, count: head && data ? data.length : null, error: null }).then(res, rej);
      },
    });
    return chain;
  };
  const raw = { from, rpc: opts.rpc ?? (async () => ({ data: [], error: null })) };
  return { client: (opts.spend ? withSpendRpc(raw) : raw) as never, writes, reads, tables };
}

export const db = (tables: Record<string, Row[]> = {}, opts: DbOpts = {}) => makeDb(tables, opts).client;
export const basePorts = (over: Row = {}) => ({
  dayTotals: async () => ({ local_date: "2026-09-11", nutrients: [] }), weekTotals: async () => [],
  activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }),
  latestEstimate: async () => ({ status: "burn_in", tdeeKcal: null }),
  searchFoods: async () => [{ foodRefId: RICE_REF, name: "rice", brand: null,
    kcalPer100g: 130, prefStatus: "eats" as const }],
  getConstraints: async () => ({ avoid_allergens: ["gluten", "dairy", "apple"] }),
  recentGut: async () => [], newDraftId: () => "draft-1", ...over,
});
export const emptyPorts = (over: Row = {}) =>
  basePorts({ searchFoods: async () => [], getConstraints: async () => ({ avoid_allergens: [] }), ...over });
export const composedCard = (i: number): ComposedMeal => ({
  wish: `option ${i}`, slot: null, items: [], totals: { kcal: 300, protein: 25, carbs: 30, fat: 9 },
  target: { kcal: 300, protein: 25, carbs: 30, fat: 9 }, flagged: [], fitsTarget: true, anchorProtein: `Protein ${i}`,
});
export function mapHit(refId: string, hitOver: Row, detailOver: Row = {}) {
  const hit = { catalogFoodId: 1, revisionId: 10, description: "Food", brand: null, source: "fdc_sr_legacy",
    qualityClass: "analytical", qualityFlags: [], prepState: null, score: 0.9, prefStatus: null,
    policyCategories: [], policy: { verdict: "allowed" }, ...hitOver } as unknown as FoodSearchHit;
  const detail = { ...hit, category: null, catalogVersion: "2026-09", attribution: "USDA", per100g: {},
    kcalPer100g: null, simplePer100g: null, portions: [], servingPortions: [], defaultPortion: null,
    ingredients: [], ...detailOver } as unknown as FoodDetail;
  return mapCatalogFoodHit(hit, detail, refId);
}
export const toolStep = (name: string, args: Row = {}) => ({ kind: "tool", calls: [{ name, args }] });
export const finalStep = (text: string, over: Row = {}) => ({ kind: "final", text, ...over });
export const modelSteps = (...list: unknown[]) => {
  const fn = vi.fn(); for (const s of list) fn.mockResolvedValueOnce(s); return fn;
};
export const stubCoachEnv = (env: Record<string, string> = {}, before?: () => void, after?: () => void) => {
  beforeEach(() => {
    vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    before?.();
  });
  afterEach(() => { after?.(); vi.unstubAllEnvs(); });
};
export const turnReq = (text: string, over: Row = {}) => ({ threadId: null, messageId: TEST_ID, text, ...over });
export const noClassify = () => vi.fn().mockResolvedValue(null) as never;
export const noVerify = () => vi.fn().mockResolvedValue({ flagged: false, p: null }) as never;
export const promptOf = (fn: ReturnType<typeof vi.fn>, call = 0) =>
  (fn.mock.calls[call][0] as { payload: { parts: { text: string }[] } }).payload.parts[0].text;
export const replyOf = (res: { messages: { content: string }[] }) => res.messages.at(-1)?.content ?? "";
export const msgWrites = (writes: Write[]) => writes.filter((w) => w.table === "coach_messages");
export const lastCoachRow = (writes: Write[]) => msgWrites(writes).at(-1)!.row;
export const policyChecks = (writes: Write[]) =>
  lastCoachRow(writes).policy_checks as { verdict: string; reason: string | null }[];
export const hasBlocked = (writes: Write[], re: RegExp) =>
  policyChecks(writes).some((c) => c.verdict === "blocked" && re.test(c.reason ?? ""));
export const replayTables = (threadId: string, messageId: string, userText: string,
  assistantContent: string, toolCalls: unknown = [], userId = "u1"): Record<string, Row[]> => ({
  coach_threads: [{ id: threadId, kind: "chat" }],
  coach_messages: [
    { id: messageId, thread_id: threadId, user_id: userId, role: "user", content: userText, seq: 1, tool_calls: [] },
    { id: "assistant-1", thread_id: threadId, user_id: userId, role: "assistant",
      content: assistantContent, seq: 2, tool_calls: toolCalls }],
});
