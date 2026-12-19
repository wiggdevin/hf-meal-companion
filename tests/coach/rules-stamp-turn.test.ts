/** JG-002 rules stamp on planned meals, plus 3-action list-mark cap notice (both mock suggest-policy). */
import { describe, expect, it, vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { clearEvidence } from "@/tests/coach/fixtures/read-evidence";
import { LIST_MARK_CAP_NOTICE, LIST_MARK_CAP_NOTICE_REMOVE } from "@/lib/coach/turn";
import {
  emptyPorts, finalStep, lastCoachRow, makeDb, noClassify, replyOf, RICE_REF, uid, stubCoachEnv, type Row,
} from "./_w4c3_turn_harness";

const mocks = vi.hoisted(() => ({ evidence: vi.fn() }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({ ...await orig<typeof import("@/lib/coach/suggest-policy")>(),
  loadSuggestionEvidence: mocks.evidence }));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));

const ID = uid("1"), NOW = Date.parse("2026-11-15T09:14:00Z");
let tables: Record<string, Row[]>;
const freshTables = () => {
  tables = { constraint_profiles: [{ avoid_allergens: [], avoid_food_ref_ids: [],
    banned_categories: [], custom_rules: [] }] };
  clocks(4, 9);
};
const clocks = (r: number, e: number) => {
  tables.account_rules_clock = [{ rules_rev: r }]; tables.evidence_clock = [{ evidence_rev: e }];
};
const salmon = { name: "Salmon, cooked", foodRefId: ID, brand: null, kcalPer100g: 200, proteinPer100g: 22,
  carbsPer100g: 0, fatPer100g: 12, prefStatus: null, allergenTags: [], category: [],
  catalogFoodRevisionId: 1, checkedAllergens: [], portionGrams: 150 };
const plan = async (searchFoods = async () => [salmon]) => {
  const d = makeDb(tables);
  const result = await runTurn(d.client, d.client, "u", { threadId: null, messageId: ID,
    text: "plan salmon for lunch", now: new Date(NOW).toISOString(), tz: "UTC" }, {
    generate: vi.fn().mockResolvedValue(finalStep("Planned salmon.", { actions: [{ kind: "set_slot_meal",
      date: "2026-11-15", slot: "meal-2", title: "Salmon", items: [{ name: "salmon", grams: 150 }] }] })) as never,
    classifyIntent: noClassify(), ports: { searchFoods } as never, newId: () => ID, now: () => NOW,
    replyCheck: { searchFoods: async () => [], profileRules: async () => null },
  });
  return { result, writes: d.writes };
};
stubCoachEnv({}, () => { freshTables(); mocks.evidence.mockReset().mockImplementation(clearEvidence); });

describe("the stamp on a planned meal", () => {
  it("keeps both counters, follows food clock moves, and persists for Retry", async () => {
    const { result, writes } = await plan();
    expect(result.actions).toMatchObject([{ kind: "set_slot_meal", items: [{ verdict: "allowed" }] }]);
    expect(result.rules).toEqual({ rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null });
    expect(lastCoachRow(writes)).toMatchObject({ tool_calls: { rules: result.rules } });
    expect((await plan(async () => { clocks(4, 10); return [salmon]; })).result.rules)
      .toEqual({ rulesVersion: 4, evidenceVersion: 10, ruleBoundaryAt: null });
  });
  it("rejudges a rule added mid-turn, caps retries at two, and drops untrusted stamps", async () => {
    const moved = await plan(async () => {
      clocks(5, 9);
      tables.constraint_profiles = [{ ...tables.constraint_profiles[0], avoid_food_ref_ids: [ID] }];
      return [salmon];
    });
    expect(JSON.stringify(moved.result.actions)).not.toContain('"verdict":"allowed"');
    let at = 9;
    mocks.evidence.mockImplementation(async () => { clocks(4, at += 1); return clearEvidence(); });
    expect([(await plan()).result.rules, at - 9]).toEqual([null, 2]);
    freshTables(); mocks.evidence.mockReset().mockImplementation(clearEvidence); tables.evidence_clock = [];
    const unreadable = (await plan()).result;
    expect(unreadable.actions).toMatchObject([{ kind: "set_slot_meal" }]);
    expect(unreadable.rules).toBeNull();
  });
  it("carries the next date a confirmed rule changes on its own", async () => {
    const opens = "2026-11-20T00:00:00.000Z";
    tables.user_dietary_profiles = [{ user_id: "u", profile_id: "orthodox_fasting", source: "user_stated",
      confirmed_at: "2026-09-18T00:00:00.000Z", options: {}, notes: null, rules: [{ id: "x:meat",
        profileId: "orthodox_fasting", facet: "meat", strength: "never", hardBasis: "religious",
        evidenceStrength: null, confirmation: "confirmed", expiresAt: opens }] }];
    expect((await plan()).result.rules?.ruleBoundaryAt).toBe(opens);
  });
});

describe("the reply says so when a final step fills the 3-action cap with list marks", () => {
  const ports = emptyPorts({ dayTotals: async () => ({ local_date: "2026-09-20", nutrients: [] }),
    searchFoods: async () => [{ foodRefId: RICE_REF, name: "eggs", brand: null, kcalPer100g: 150, prefStatus: null }] });
  it.each([
    ["three add_to_eats", "let's add all those to my eats list", "Adding them to your Eats list.",
      ["toast", "eggs", "mushrooms"].map((name) => ({ kind: "add_to_eats", name })), LIST_MARK_CAP_NOTICE, null],
    ["three remove_from_eats", "take all those off my eats list", "Removing them from your Eats list.",
      ["toast", "eggs", "mushrooms"].map((name) => ({ kind: "remove_from_eats", name })),
      LIST_MARK_CAP_NOTICE_REMOVE, /\badd the rest\b/],
    ["under cap", "add toast and eggs to my eats list", "Adding them to your Eats list.",
      ["toast", "eggs"].map((name) => ({ kind: "add_to_eats", name })), null, LIST_MARK_CAP_NOTICE],
    ["mixed with log_meal", "add toast and eggs, and log 150g eggs for breakfast",
      "Logged breakfast and updated your list.", [{ kind: "add_to_eats", name: "toast" },
        { kind: "add_to_eats", name: "eggs" }, { kind: "log_meal", date: "2026-09-20", slot: "meal-1",
          items: [{ name: "eggs", grams: 150 }] }], null, LIST_MARK_CAP_NOTICE],
  ])("%s", async (_n, text, reply, actions, expected, forbidden) => {
    const client = makeDb().client;
    const res = await runTurn(client, client, "u1", { threadId: null, messageId: uid("30"), text }, {
      generate: vi.fn().mockResolvedValueOnce(finalStep(reply, { actions })) as never,
      classifyIntent: noClassify(), ports, now: () => 0, newId: () => "id-1",
    });
    expect(res.actions).toHaveLength(actions.length);
    if (expected) expect(replyOf(res)).toContain(expected);
    if (typeof forbidden === "string") expect(replyOf(res)).not.toContain(forbidden);
    else if (forbidden) expect(replyOf(res)).not.toMatch(forbidden);
  });
});
