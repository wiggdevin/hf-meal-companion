/**
 * JG-002: the stamp the server puts on a Dash answer that offers a plan write. Taken around the
 * last food judgement, so the turn's own new food cannot outdate it; judged once more when a
 * counter moved; and no stamp at all when it cannot be trusted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { clearEvidence } from "@/tests/coach/fixtures/read-evidence";

const mocks = vi.hoisted(() => ({ evidence: vi.fn() }));
vi.mock("@/lib/coach/suggest-policy", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/suggest-policy")>(), loadSuggestionEvidence: mocks.evidence,
}));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));

const ID = "3f1b1a2c-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-11-15T09:14:00Z");
type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let saved: Row[];

function db() {
  return { from: (table: string) => {
    const read = () => tables[table] ?? [];
    const chain: Record<string, unknown> = {};
    Object.assign(chain, Object.fromEntries(["select", "eq", "neq", "lte", "in", "is", "gte", "gt", "lt",
      "order", "limit", "range", "update", "ilike", "or"].map((key) => [key, () => chain])), {
      insert: (row: Row) => { if (table === "coach_messages") saved.push(row); return chain; },
      maybeSingle: async () => read()[0] === undefined ? { data: null, error: null }
        : { data: { ...read()[0] }, error: null },
      single: async () => ({ data: read()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: read(), error: null }).then(resolve),
    });
    return chain;
  }, rpc: async () => ({ data: [], error: null }) } as never;
}
const clocks = (rules: number, evidence: number) => {
  tables.account_rules_clock = [{ rules_rev: rules }];
  tables.evidence_clock = [{ evidence_rev: evidence }];
};
const salmon = { name: "Salmon, cooked", foodRefId: ID, brand: null, kcalPer100g: 200, proteinPer100g: 22,
  carbsPer100g: 0, fatPer100g: 12, prefStatus: null, allergenTags: [], category: [], catalogFoodRevisionId: 1,
  checkedAllergens: [], portionGrams: 150 };

async function plan(searchFoods = async () => [salmon]) {
  return runTurn(db(), db(), "u", { threadId: null, messageId: ID, text: "plan salmon for lunch",
    now: new Date(NOW).toISOString(), tz: "UTC" }, {
    generate: vi.fn().mockResolvedValue({ kind: "final", text: "Planned salmon.",
      actions: [{ kind: "set_slot_meal", date: "2026-11-15", slot: "meal-2", title: "Salmon",
        items: [{ name: "salmon", grams: 150 }] }] }) as never,
    classifyIntent: vi.fn().mockResolvedValue(null) as never,
    ports: { searchFoods } as never, newId: () => ID, now: () => NOW,
    replyCheck: { searchFoods: async () => [], profileRules: async () => null },
  });
}

beforeEach(() => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  tables = { constraint_profiles: [{ avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [],
    custom_rules: [] }] };
  saved = [];
  clocks(4, 9);
  mocks.evidence.mockReset().mockImplementation(clearEvidence);
});
afterEach(() => vi.unstubAllEnvs());

describe("the stamp on a planned meal", () => {
  it("is both counters and no date, and the saved turn keeps it for a Retry", async () => {
    const result = await plan();
    expect(result.actions).toMatchObject([{ kind: "set_slot_meal", items: [{ verdict: "allowed" }] }]);
    expect(result.rules).toEqual({ rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null });
    expect(saved.at(-1)).toMatchObject({ tool_calls: { rules: result.rules } });
  });

  it("a turn that adds a new food carries the clock that food moved", async () => {
    const result = await plan(async () => { clocks(4, 10); return [salmon]; });
    expect(result.rules).toEqual({ rulesVersion: 4, evidenceVersion: 10, ruleBoundaryAt: null });
  });

  it("a rule added during the turn is judged: the food is no longer allowed", async () => {
    const result = await plan(async () => {
      clocks(5, 9);
      tables.constraint_profiles = [{ ...tables.constraint_profiles[0], avoid_food_ref_ids: [ID] }];
      return [salmon];
    });
    expect(JSON.stringify(result.actions)).not.toContain('"verdict":"allowed"');
  });

  it("judges once more, not for ever: counters that keep moving give no stamp", async () => {
    let at = 9;
    mocks.evidence.mockImplementation(async () => { clocks(4, at += 1); return clearEvidence(); });
    const result = await plan();
    expect(result.rules).toBeNull();
    expect(at - 9).toBe(2);
  });

  it("counters that cannot be read give no stamp, and the answer still comes", async () => {
    tables.evidence_clock = [];
    const result = await plan();
    expect(result.actions).toMatchObject([{ kind: "set_slot_meal" }]);
    expect(result.rules).toBeNull();
  });

  it("carries the next date a confirmed rule changes on its own", async () => {
    const opens = "2026-11-20T00:00:00.000Z";
    tables.user_dietary_profiles = [{ user_id: "u", profile_id: "orthodox_fasting", source: "user_stated",
      confirmed_at: "2026-09-18T00:00:00.000Z", options: {}, notes: null, rules: [{ id: "x:meat",
        profileId: "orthodox_fasting", facet: "meat", strength: "never", hardBasis: "religious",
        evidenceStrength: null, confirmation: "confirmed", expiresAt: opens }] }];
    expect((await plan()).rules?.ruleBoundaryAt).toBe(opens);
  });
});
