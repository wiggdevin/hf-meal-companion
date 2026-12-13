/**
 * The server's real answer to "yes" after Dash offered to skip Meal 1: `runTurn` with a stand-in for
 * the model and the database. The test file mocks `loadSuggestionEvidence` and `sameNameRefIds`.
 */
import { vi } from "vitest";

const THREAD = "3f1b1a2c-0000-4000-8000-0000000002a0";
const ID = "3f1b1a2c-0000-4000-8000-000000000001";
type Row = Record<string, unknown>;

/** The server's turn, in a jsdom file too: its modules refuse to load while there is a `window`. */
export async function serverTurn(): Promise<typeof import("@/tests/coach/fixtures/run-turn").runTurn> {
  const page = globalThis.window;
  Object.assign(globalThis, { window: undefined });
  try { return (await import("@/tests/coach/fixtures/run-turn")).runTurn; }
  finally { Object.assign(globalThis, { window: page }); }
}

/** Filters by `eq`, and answers both rule counters, so a stamp is missing only when the server leaves it out. */
export function turnDb(tables: Record<string, Row[]> = {}) {
  const all: Record<string, Row[]> = { account_rules_clock: [{ rules_rev: 4 }], evidence_clock: [{ evidence_rev: 9 }],
    constraint_profiles: [{ avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }],
    ...tables };
  return { from: (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    const read = () => (all[table] ?? []).filter((row) => filters.every((keep) => keep(row)));
    const chain: Record<string, unknown> = {};
    Object.assign(chain, Object.fromEntries(["select", "neq", "lte", "in", "is", "gte", "gt", "lt", "order",
      "limit", "range", "update", "ilike", "or", "insert", "upsert"].map((key) => [key, () => chain])), {
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value
          || (!(column in row) && !table.startsWith("coach_"))); return chain; },
      maybeSingle: async () => ({ data: read()[0] ?? null, error: null }),
      single: async () => ({ data: read()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: read(), error: null }).then(resolve),
    });
    return chain;
  }, rpc: async () => ({ data: [], error: null }) } as never;
}

export async function confirmedSkip(date: string, slot: string) {
  const tables = { coach_threads: [{ id: THREAD, user_id: "u1", kind: "chat", summary: null }],
    coach_messages: [
      { thread_id: THREAD, role: "user", content: "No breakfast for me.", seq: 1, tool_calls: null },
      { thread_id: THREAD, role: "assistant", content: "Want me to skip Meal 1? Its ~500 kcal would move into Meal 2.",
        seq: 2, tool_calls: null }] };
  const runTurn = await serverTurn();
  return runTurn(turnDb(tables), turnDb(tables), "u1", { threadId: THREAD, messageId: ID, text: "yes",
    now: `${date}T10:00:00Z`, tz: "UTC" }, {
    generate: vi.fn().mockResolvedValue({ kind: "final", text: "Skipped Meal 1.",
      actions: [{ kind: "skip_slot", date, slot }] }) as never,
    classifyIntent: vi.fn().mockResolvedValue(null) as never, ports: { searchFoods: async () => [] } as never,
    newId: () => ID, now: () => 0 });
}
