/**
 * OD06 / W091: a coach turn with a draft sink. The final step's text streams as the model writes
 * it; a tool step streams nothing; the saved reply is the turn's, whatever the draft said.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { buildProfileInstance } from "@/lib/policy/profiles/loader";
import { profileDefinition } from "@/lib/policy/profiles/catalog";

const REQ = { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000012",
  text: "what should I have for breakfast" };

function db(profileRow: Record<string, unknown> | null = null, rows: Record<string, unknown[]> = {}) {
  const api = (table?: string) => {
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      select: () => chain, eq: () => chain, neq: () => chain, lte: () => chain, in: () => chain,
      is: () => chain, gte: () => chain, order: () => chain, limit: () => chain,
      maybeSingle: async () => ({ data: table === "constraint_profiles" ? profileRow : null, error: null }),
      single: async () => ({ data: null, error: null }),
      then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: (table ? rows[table] : undefined) ?? [], error: null }).then(resolve),
      insert: () => chain, update: () => chain,
    });
    return chain;
  };
  return { from: (table: string) => api(table), rpc: async () => ({ data: [], error: null }) } as never;
}

const ports = {
  dayTotals: async () => ({ local_date: "2026-09-11", nutrients: [] }),
  weekTotals: async () => [],
  activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }),
  latestEstimate: async () => ({ status: "burn_in", tdeeKcal: null }),
  searchFoods: async () => [],
  getConstraints: async () => ({}),
  recentGut: async () => [],
  newDraftId: () => "draft-1",
};

/** A model double that streams `final` the way a provider would, a few characters at a time. */
function streamingModel(steps: Record<string, unknown>[]) {
  let i = 0;
  return vi.fn(async (args: { onText?: (raw: string) => void }) => {
    const step = steps[i++];
    // Schema order: `kind` first, `text` after the actions (lib/coach/wire.ts).
    const ordered = JSON.stringify({ kind: step.kind, calls: [], actions: [], suggestions: [],
      text: "", memory: [], reason: "", ...step });
    for (let n = 4; n < ordered.length; n += 4) args.onText?.(ordered.slice(0, n));
    args.onText?.(ordered);
    return step;
  });
}

describe("a coach turn with a draft sink", () => {
  beforeEach(() => {
    vi.stubEnv("COACH_ENABLED", "1");
    vi.stubEnv("TYPESAFE_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn());
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("streams the final step's text only, and saves the turn's own reply", async () => {
    const drafts: string[] = [];
    const reply = "Greek yogurt with berries fits your morning.";
    const generate = streamingModel([
      { kind: "tool", calls: [{ name: "get_day", args: {} }], text: "not shown" },
      { kind: "final", text: reply },
    ]);
    const result = await runTurn(db(), db(), "u1", REQ, {
      classifyIntent: vi.fn().mockResolvedValue(null) as never,
      verifyReply: vi.fn().mockResolvedValue({ flagged: false, p: null }) as never,
      generate: generate as never,
      ports: ports as never,
      now: () => 0,
      newId: () => "id-1",
      draft: (text) => drafts.push(text),
    });
    expect(drafts.length).toBeGreaterThan(0);
    expect(drafts.at(-1)).toBe(reply);
    expect(drafts.every((text) => reply.startsWith(text))).toBe(true);
    expect(drafts.some((text) => text.includes("not shown"))).toBe(false);
    expect(result.messages[1]?.content).toBe(reply);
  });

  it("holds a canonical alias learned through the completed active lookup ledger", async () => {
    const drafts: string[] = [];
    const generate = streamingModel([
      { kind: "tool", calls: [{ name: "draft_log_entry", args: { slot: "meal-2", items: [{ name: "tofu", grams: 100 }] } }] },
      { kind: "final", text: "Try tofu." },
      { kind: "final", text: "Try tofu." },
    ]);
    await runTurn(db(), db(), "u1", { ...REQ, text: "tell me about tofu" }, {
      classifyIntent: vi.fn().mockResolvedValue(null) as never,
      generate: generate as never, ports: { ...ports, searchFoods: async () => [{
        foodRefId: "3f1b1a2c-0000-4000-8000-000000000012", name: "Tofu, firm", brand: null,
        kcalPer100g: 80, prefStatus: "avoid", allergenTags: [], category: [],
        catalogFoodRevisionId: 1, checkedAllergens: [], portionGrams: 100,
      }] } as never,
      replyCheck: { searchFoods: async () => [], profileRules: async () => null, hasAvoidFoods: async () => true },
      now: () => 0, newId: () => "id-1", draft: (text) => drafts.push(text),
    });
    expect(drafts.some((text) => /tofu/i.test(text))).toBe(false);
  });

  // AI-6 (audit 2026-12-08): no tool lookup ran, so the turn has no food evidence; the hold must
  // come from the account's own rules, not from what the model happened to look up.
  const heldTurn = async (avoidAllergens: string[], hasAvoidFoods: () => Promise<boolean>) => {
    const row = avoidAllergens.length === 0 ? null : { rev: 1, conditions: [], notes: null,
      avoid_allergens: avoidAllergens, avoid_food_ref_ids: [], banned_categories: [], custom_rules: [],
      rule_review_required: false, rule_reviewed_at: null, condition_review_required: false };
    const drafts: string[] = [];
    const reply = "Greek yogurt with berries fits your morning.";
    await runTurn(db(row), db(), "u1", REQ, {
      classifyIntent: vi.fn().mockResolvedValue(null) as never,
      verifyReply: vi.fn().mockResolvedValue({ flagged: false, p: null }) as never,
      generate: streamingModel([{ kind: "final", text: reply }]) as never,
      ports: ports as never,
      replyCheck: { searchFoods: async () => [], profileRules: async () => null, hasAvoidFoods },
      now: () => 0, newId: () => "id-1", draft: (text) => drafts.push(text),
    });
    return drafts.filter((text) => text !== "");
  };

  it("shows a draft when the account has nothing to avoid", async () => {
    expect(await heldTurn([], async () => false)).not.toEqual([]);
  });

  it("shows no draft when the account's Avoid list has foods", async () => {
    expect(await heldTurn([], async () => true)).toEqual([]);
  });

  it("shows no draft when the Avoid list cannot be read", async () => {
    expect(await heldTurn([], async () => { throw new Error("unavailable"); })).toEqual([]);
  });

  it("shows no draft when the account avoids an allergen, even one the text never names", async () => {
    expect(await heldTurn(["dairy"], async () => false)).toEqual([]);
  });

  // Review of #301: a pregnancy profile with no confirmed facets arms the tuna rule, so the
  // draft is held and the reply is scanned.
  it("holds the draft and scans the reply for a pregnancy profile with no confirmed facets", async () => {
    const definition = profileDefinition("pregnancy");
    if (!definition) throw new Error("pregnancy profile missing from the catalog");
    const instance = buildProfileInstance(definition,
      { source: "user_stated", confirmedAt: "2026-12-01T00:00:00.000Z" });
    const profileRow = { profile_id: instance.profileId, source: instance.source,
      confirmed_at: instance.confirmedAt, rules: instance.rules, options: {}, notes: null };
    const drafts: string[] = [];
    const reply = "Try canned tuna for lunch today.";
    const result = await runTurn(db(null, { user_dietary_profiles: [profileRow] }), db(), "u1", REQ, {
      classifyIntent: vi.fn().mockResolvedValue(null) as never,
      verifyReply: vi.fn().mockResolvedValue({ flagged: false, p: null }) as never,
      generate: streamingModel([{ kind: "final", text: reply }]) as never,
      ports: ports as never,
      replyCheck: {
        searchFoods: async () => [{ foodRefId: "3f1b1a2c-0000-4000-8000-000000000013",
          name: "Tuna, light, canned", brand: null, kcalPer100g: 116, prefStatus: null,
          allergenTags: ["fish"], category: null, checkedAllergens: ["fish"] }],
        profileRules: async () => null, hasAvoidFoods: async () => false,
      },
      now: () => 0, newId: () => "id-1", draft: (text) => drafts.push(text),
    });
    expect(drafts.filter((text) => text !== "")).toEqual([]);
    expect(result.messages[1]?.content).not.toBe(reply);
  });

  it("changes nothing without a sink", async () => {
    const generate = streamingModel([{ kind: "final", text: "Oats." }]);
    const result = await runTurn(db(), db(), "u1", REQ, {
      classifyIntent: vi.fn().mockResolvedValue(null) as never,
      verifyReply: vi.fn().mockResolvedValue({ flagged: false, p: null }) as never,
      generate: generate as never, ports: ports as never, now: () => 0, newId: () => "id-1",
    });
    expect(result.messages[1]?.content).toBe("Oats.");
  });
});
