/** Phase 18 W2b: `/api/foods/world`, `/api/foods/rules-version`, staged release, and condition gate (A5, A10). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables, type WorldOptions } from "@/tests/helpers/world-fixtures";

const state = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: async () => undefined }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.client }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()),
  requireUser: async () => ({ userId: A, client: state.client }) }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({ ...(await orig<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: async () => eatsEvidence() }));

const { GET: getWorldRoute, POST } = await import("@/app/api/foods/world/route");
const { GET: inviteRoute } = await import("@/app/api/foods/world/invitation/route");
const { GET: rulesVersion } = await import("@/app/api/foods/rules-version/route");
const { candidateFoods } = await import("@/lib/server/candidate-foods");
const { eligibleFoods } = await import("@/lib/server/eligible-foods");
const { getRuleReviewStatus } = await import("@/lib/server/constraints");
const { readFoodWorld, readFoodWorldState } = await import("@/lib/server/food-world");

const ONB = "2026-10-07T09:00:00.000Z";
const OLD = "2026-09-01T08:00:00.000Z";
const ws = (world: "open" | "closed", openDefaultPending = false, starterSeed = false) =>
  ({ world, openDefaultPending, starterSeed });
const OPEN_DEF = { world: "open", intent: "onboarding_default" };
const NOT_REL = { status: 423, body: { error: "open_world_not_released" } };
const OK_OPEN = { status: 200, body: { world: "open" } };
const OK_CLOSED = { status: 200, body: { world: "closed" } };
let tables: Record<string, Row[]>;
const load = (opts: WorldOptions = {}) => { const f = fakeDb(worldTables(opts)); tables = f.tables; state.client = f.client; };
const post = async (body: unknown) => {
  const res = await POST(new Request("https://app.test/api/foods/world", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};
const getWorld = async () => {
  const res = await getWorldRoute(new Request("https://app.test/api/foods/world"));
  expect(res.headers.get("cache-control")).toBe("no-store");
  return res.json() as Promise<Record<string, unknown>>;
};
const invite = async () => (await inviteRoute(new Request("https://app.test/api/foods/world/invitation"))).json();
const version = () => rulesVersion(new Request("https://app.test/api/foods/rules-version"));
const code = async (run: Promise<unknown>) => {
  try { await run; return "generated"; } catch (e) { return e instanceof HttpError ? `${e.status} ${e.code}` : String(e); }
};
const env = (vars: Record<string, string | undefined>) => { for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v); };

beforeEach(() => {
  vi.unstubAllEnvs();
  env({ OPEN_WORLD_ENABLED: "1", OPEN_WORLD_USER_IDS: "*", CONDITION_PACKS_ENABLED: "1", OPEN_WORLD_HOLD_USER_IDS: "" });
  load();
});

describe("POST /api/foods/world and onboarding_default", () => {
  it.each([
    ["clean open", {}, {}, { world: "open" }, OK_OPEN, "open"],
    ["409 condition", { conditions: ["Celiac"] }, {}, { world: "open" },
      { status: 409, body: { error: "condition_review", conditions: ["Celiac"] } }, "closed"],
    ["423 held", {}, { OPEN_WORLD_HOLD_USER_IDS: `other, ${A}` }, { world: "open" }, { status: 423, body: { error: "held" } }, "closed"],
    ["423 unreleased", {}, { OPEN_WORLD_ENABLED: "" }, { world: "open" }, NOT_REL, "closed"],
    ["stop switch", { world: "open" as const }, { OPEN_WORLD_ENABLED: "", OPEN_WORLD_HOLD_USER_IDS: A },
      { world: "closed" }, OK_CLOSED, "closed"],
  ])("%s", async (_l, opts, vars, req, expected, stored) => {
    load(opts); env(vars); expect(await post(req)).toEqual(expected); expect(tables.user_settings[0].food_world).toBe(stored);
  });

  it("refuses bad confirmations/payloads, preserves Eats marks, and handles onboarding_default/race", async () => {
    load({ conditions: ["Celiac"] }); env({ CONDITION_PACKS_ENABLED: "" });
    expect(await post({ world: "open", confirmations: [{ condition: "Celiac", choice: "no_limit" }] }))
      .toEqual({ status: 409, body: { error: "condition_review", conditions: ["Celiac"], reason: "packs_disabled" } });
    expect(tables.food_world_condition_confirmations).toEqual([]);
    env({ CONDITION_PACKS_ENABLED: "1" }); load({ conditions: ["Gout"] });
    expect((await post({ world: "open", confirmations: [{ condition: "Celiac", choice: "pack" }] })).body)
      .toMatchObject({ error: "condition_review", reason: "unknown_condition" });
    expect((await post({ world: "open", confirmations: [{ condition: "gout", choice: "pack" }] })).body)
      .toMatchObject({ error: "condition_review", reason: "no_pack" });
    expect((await post({ world: "wide" })).status).toBe(400);
    expect((await post({ world: "open", userId: "someone-else" })).status).toBe(400);
    load(); const before = JSON.stringify(tables.user_food_prefs); expect(await post({ world: "open" })).toEqual(OK_OPEN);
    expect(JSON.stringify(tables.user_food_prefs)).toBe(before);
    expect(tables.user_food_prefs.map((r: Row) => r.status)).toEqual(["eats", "eats", "avoid"]);
    load(); expect(tables.user_settings[0].food_world_set_at).toBeNull(); expect(await post(OPEN_DEF)).toEqual(OK_OPEN);
    expect(tables.user_settings[0].food_world).toBe("open"); expect(typeof tables.user_settings[0].food_world_set_at).toBe("string");
    for (const [opts, stamped] of [
      [{ world: "closed" as const, foodWorldSetAt: "2026-10-01T00:00:00Z" }, "2026-10-01T00:00:00Z"],
      [{ firstOpenedAt: OLD, onboardedAt: ONB, defaultDueAt: ONB }, null], [{ firstOpenedAt: null }, null],
    ] as const) {
      load(opts); expect(await post(OPEN_DEF)).toEqual(OK_CLOSED);
      expect(tables.user_settings[0]).toMatchObject({ food_world: "closed", food_world_set_at: stamped });
    }
    load({ world: "open", foodWorldSetAt: "2026-10-01T00:00:00Z" });
    expect(await post({ world: "closed" })).toEqual(OK_CLOSED);
    expect(tables.user_settings[0].food_world_set_at).not.toBe("2026-10-01T00:00:00Z");
    load({ firstOpenedAt: OLD }); expect(await post({ world: "open" })).toEqual(OK_OPEN);
    load(); const base = state.client as { from: (t: string) => Record<string, unknown> }; let raced = false;
    state.client = { ...base, from: (t: string) => {
      const b = base.from(t); if (t !== "user_settings") return b;
      const update = b.update as (v: Row) => unknown;
      b.update = (v: Row) => {
        if (!raced) { raced = true; Object.assign(tables.user_settings[0], { food_world: "closed", food_world_set_at: ONB }); }
        return update(v);
      }; return b;
    } };
    expect(await post(OPEN_DEF)).toEqual(OK_CLOSED); expect(raced).toBe(true);
    expect(tables.user_settings[0]).toMatchObject({ food_world: "closed", food_world_set_at: ONB });
    tables.user_settings.length = 0;
    expect(await post(OPEN_DEF)).toMatchObject({ status: 409, body: { error: "profile_required" } });
    expect((await post({ world: "open", intent: "user_choice" })).status).toBe(400);
  });
});

describe("GET /api/foods/world, invitation, staged release, rules-version, and condition gate", () => {
  it("reports world states, handles missing/error DB, invitation, and staged release list", async () => {
    for (const [opts, vars, expected] of [
      [{ world: "open" as const, onboardedAt: ONB, defaultDueAt: ONB, foodWorldSetAt: ONB }, {}, ws("open")],
      [{ onboardedAt: ONB, defaultDueAt: ONB }, {}, ws("closed", true, false)],
      [{ firstOpenedAt: OLD, onboardedAt: ONB, defaultDueAt: ONB }, {}, ws("closed", false, true)],
      [{ onboardedAt: "2026-09-20T09:00:00.000Z" }, {}, ws("closed", false, true)],
      [{ onboardedAt: ONB, defaultDueAt: ONB, foodWorldSetAt: ONB }, {}, ws("closed", false, true)],
      [{ onboardedAt: ONB, defaultDueAt: ONB }, { OPEN_WORLD_ENABLED: "" }, ws("closed", false, true)],
      [{ onboardedAt: ONB, defaultDueAt: ONB }, { OPEN_WORLD_HOLD_USER_IDS: A }, ws("closed", false, true)],
      [{ onboardedAt: ONB, defaultDueAt: ONB, conditions: ["Celiac"] }, {}, ws("closed", false, true)],
      [{}, {}, ws("closed")],
    ] as const) {
      env({ OPEN_WORLD_ENABLED: "1", OPEN_WORLD_HOLD_USER_IDS: "", ...vars });
      load("conditions" in opts ? { ...opts, conditions: [...opts.conditions] } : opts);
      expect(await getWorld()).toEqual(expected);
    }
    env({ OPEN_WORLD_ENABLED: "1", OPEN_WORLD_HOLD_USER_IDS: "" });
    load({ onboardedAt: ONB, defaultDueAt: ONB }); expect(await post(OPEN_DEF)).toEqual(OK_OPEN);
    expect(await getWorld()).toEqual(ws("open"));
    tables.user_settings = []; expect(await getWorld()).toEqual(ws("closed"));
    const fail = async () => ({ data: null, error: { message: "down" } });
    const broken = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: fail }) }) }) };
    expect(await code(readFoodWorldState(broken as never, A))).toBe("503 food_world_unavailable");
    load(); expect(await invite()).toEqual({ eligible: true });
    for (const vars of [{ OPEN_WORLD_HOLD_USER_IDS: A }, { OPEN_WORLD_HOLD_USER_IDS: "", OPEN_WORLD_ENABLED: "" }]) {
      env(vars); expect(await invite()).toEqual({ eligible: false });
    }
    env({ OPEN_WORLD_ENABLED: "1" }); load({ world: "open" }); expect(await invite()).toEqual({ eligible: false });
    for (const value of [undefined, "", " , "]) {
      load(); env({ OPEN_WORLD_USER_IDS: value });
      expect(await post({ world: "open" })).toEqual(NOT_REL); expect(await invite()).toEqual({ eligible: false });
    }
    load({ world: "open" }); env({ OPEN_WORLD_USER_IDS: "someone-else" });
    const before = JSON.stringify(tables.user_settings);
    expect(await getWorld()).toEqual(ws("closed")); expect(await readFoodWorld(state.client as never, A)).toBe("closed");
    expect((await candidateFoods(state.client as never, A)).world).toBe("closed");
    expect(JSON.stringify(tables.user_settings)).toBe(before); expect(await post({ world: "closed" })).toEqual(OK_CLOSED);
    load({ onboardedAt: ONB, defaultDueAt: ONB });
    expect(await post({ world: "open" })).toEqual(NOT_REL); expect(await post(OPEN_DEF)).toEqual(NOT_REL);
    expect(await getWorld()).toEqual(ws("closed", false, true));
    env({ OPEN_WORLD_USER_IDS: `someone-else, ${A}` }); expect(await invite()).toEqual({ eligible: true });
    expect(await getWorld()).toEqual(ws("closed", true, false)); expect(await post({ world: "open" })).toEqual(OK_OPEN);
    env({ OPEN_WORLD_USER_IDS: "*", OPEN_WORLD_HOLD_USER_IDS: A });
    expect(await post({ world: "open" })).toEqual({ status: 423, body: { error: "held" } });
    env({ OPEN_WORLD_HOLD_USER_IDS: "", OPEN_WORLD_USER_IDS: A, OPEN_WORLD_ENABLED: "" });
    expect(await post({ world: "open" })).toEqual(NOT_REL);
  });

  it("reports rules-version counters/world and enforces post-open condition gate with celiac pack and no_limit", async () => {
    const res = await version(); expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ rulesVersion: 5, evidenceVersion: 2, world: "closed", ruleBoundaryAt: null });
    load({ world: "open" }); expect((await (await version()).json()).world).toBe("open");
    env({ OPEN_WORLD_USER_IDS: "someone-else" }); expect((await (await version()).json()).world).toBe("closed");
    env({ OPEN_WORLD_USER_IDS: "*", OPEN_WORLD_HOLD_USER_IDS: A }); expect((await (await version()).json()).world).toBe("closed");
    tables.account_rules_clock = [];
    expect(await (await version()).json()).toEqual({ rulesVersion: 0, evidenceVersion: 2, world: "closed", ruleBoundaryAt: null });
    env({ OPEN_WORLD_HOLD_USER_IDS: "" });
    const trigger = () => {
      load({ world: "open" });
      Object.assign(tables.constraint_profiles[0], { conditions: ["Celiac"], condition_review_required: true, rev: 3 });
      Object.assign(tables.user_settings[0], { food_world: "closed" });
    };
    trigger(); const c = state.client as never;
    expect(await getRuleReviewStatus(c, A)).toMatchObject({ required: true, conditionReview: true });
    expect(await code(eligibleFoods(c, A))).toBe("409 rule_review_required");
    expect(await code(candidateFoods(c, A))).toBe("409 rule_review_required");
    expect(await post({ world: "open" })).toEqual({ status: 409, body: { error: "condition_review", conditions: ["Celiac"] } });
    expect(await post({ world: "open", confirmations: [{ condition: "Celiac", choice: "pack" }] })).toEqual(OK_OPEN);
    expect(tables.constraint_profiles[0]).toMatchObject({ avoid_allergens: ["gluten"], condition_review_required: false });
    expect(tables.food_world_condition_confirmations).toMatchObject([{ user_id: A, condition_key: "celiac", choice: "pack" }]);
    const elig = await eligibleFoods(c, A); expect(elig.eligibleRefIds).toEqual(["ref-chicken"]);
    expect(elig.excluded).toMatchObject([{ refId: "ref-bread", verdict: "blocked" }]);
    const adm = await candidateFoods(c, A); expect(adm.admittedRefIds).toEqual(["ref-chicken"]);
    expect(adm.admittedUniverseIds.filter((id) => /bread|wheat|pita|rye/.test(id))).toEqual([]); trigger();
    expect((await post({ world: "closed", confirmations: [{ condition: "celiac ", choice: "no_limit" }] })).status).toBe(200);
    expect(tables.constraint_profiles[0]).toMatchObject({ avoid_allergens: [], condition_review_required: false });
    expect(await getRuleReviewStatus(state.client as never, A)).toMatchObject({ required: false });
  });
});
