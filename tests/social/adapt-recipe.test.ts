import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
type Filter =
  | { kind: "eq"; col: string; val: unknown }
  | { kind: "neq"; col: string; val: unknown }
  | { kind: "in"; col: string; val: unknown[] }
  | { kind: "is"; col: string; val: unknown }
  | { kind: "gte"; col: string; val: unknown }
  | { kind: "lte"; col: string; val: unknown }
  | { kind: "or"; expr: string };

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

function evalSimpleCond(row: Row, expr: string): boolean {
  if (expr.startsWith("and(") && expr.endsWith(")")) {
    return splitTopLevelCommas(expr.slice(4, -1)).every((sub) => evalSimpleCond(row, sub));
  }
  const dotEq = /^([^.]+)\.eq\.(.*)$/.exec(expr);
  return dotEq ? String(row[dotEq[1]]) === dotEq[2] : false;
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  for (const f of filters) {
    if (f.kind === "or") {
      if (!splitTopLevelCommas(f.expr).some((b) => evalSimpleCond(row, b))) return false;
      continue;
    }
    const v = row[f.col];
    if (f.kind === "eq" && v !== f.val) return false;
    if (f.kind === "neq" && v === f.val) return false;
    if (f.kind === "in" && !f.val.includes(v)) return false;
    if (f.kind === "is") {
      if (f.val === null && v !== null && v !== undefined) return false;
      if (f.val !== null && v !== f.val) return false;
    }
    if (f.kind === "gte" && !(String(v ?? "") >= String(f.val))) return false;
    if (f.kind === "lte" && !(String(v ?? "") <= String(f.val))) return false;
  }
  return true;
}

function createAdaptMockDb() {
  const tables: Record<string, Row[]> = {
    "public.social_accounts": [],
    "public.social_metric_consents": [],
    "public.user_settings": [],
    "public.user_dietary_profiles": [],
    "public.constraint_profiles": [],
    "public.food_membership_revisions": [],
    "public.food_refs": [],
    "public.catalog_foods": [],
    "public.catalog_food_revisions": [],
    "public.food_allergen_evidence": [],
    "public.account_rules_clock": [],
    "public.evidence_clock": [{ id: 1, evidence_rev: 2 }],
    "public.recipes": [],
    "public.recipe_revisions": [],
    "public.recipe_items": [],
    "social.profiles": [],
    "social.posts": [],
    "social.post_reactions": [],
    "social.blocks": [],
    "social.feed_events": [],
  };

  function makeBuilder(schema: string, table: string) {
    const key = `${schema}.${table}`;
    const filters: Filter[] = [];
    let mode: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: unknown = null;
    let onConflict = "";
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;
    let rangeBounds: [number, number] | null = null;

    const execute = async (singleMode: "many" | "single" | "maybe") => {
      const store = tables[key] ?? (tables[key] = []);
      let outRows: Row[] = [];

      if (mode === "select") {
        outRows = store.filter((r) => matchesFilters(r, filters)).map((r) => ({ ...r }));
      } else if (mode === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const next: Row = {
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...((item ?? {}) as Row),
          };
          if (key === "public.recipes" && next.id && store.some((r) => r.id === next.id)) {
            return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          }
          if (!next.id && ["public.recipes", "public.recipe_revisions", "social.posts"].includes(key)) {
            next.id = crypto.randomUUID();
          }
          store.push(next);
          outRows.push({ ...next });
        }
      } else if (mode === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const conflictCols = onConflict ? onConflict.split(",").map((s) => s.trim()) : ["id"];
        for (const item of items) {
          const obj = (item ?? {}) as Row;
          const idx = store.findIndex((r) => conflictCols.every((c) => r[c] === obj[c]));
          if (idx >= 0) {
            store[idx] = { ...store[idx], ...obj };
            outRows.push({ ...store[idx] });
          } else {
            const next = {
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              ...obj,
            };
            store.push(next);
            outRows.push({ ...next });
          }
        }
      } else if (mode === "update") {
        const patch = (payload ?? {}) as Row;
        for (let i = 0; i < store.length; i += 1) {
          if (matchesFilters(store[i], filters)) {
            store[i] = { ...store[i], ...patch };
            outRows.push({ ...store[i] });
          }
        }
      } else if (mode === "delete") {
        const kept: Row[] = [];
        for (const row of store) {
          if (matchesFilters(row, filters)) outRows.push({ ...row });
          else kept.push(row);
        }
        tables[key] = kept;
      }

      if (orderCol) {
        outRows.sort((a, b) => {
          const av = String(a[orderCol!] ?? "");
          const bv = String(b[orderCol!] ?? "");
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (rangeBounds) outRows = outRows.slice(rangeBounds[0], rangeBounds[1] + 1);
      else if (limitN !== null) outRows = outRows.slice(0, limitN);

      if (singleMode === "single") {
        return outRows[0] ? { data: outRows[0], error: null } : { data: null, error: { message: "Row not found" } };
      }
      if (singleMode === "maybe") return { data: outRows[0] ?? null, error: null };
      return { data: outRows, error: null };
    };

    const builder: Record<string, unknown> = {
      select() { return builder; },
      insert(val: unknown) { mode = "insert"; payload = val; return builder; },
      upsert(val: unknown, opts?: { onConflict?: string }) {
        mode = "upsert"; payload = val; onConflict = opts?.onConflict ?? ""; return builder;
      },
      update(val: unknown) { mode = "update"; payload = val; return builder; },
      delete() { mode = "delete"; return builder; },
      eq(col: string, val: unknown) { filters.push({ kind: "eq", col, val }); return builder; },
      neq(col: string, val: unknown) { filters.push({ kind: "neq", col, val }); return builder; },
      in(col: string, val: unknown[]) { filters.push({ kind: "in", col, val }); return builder; },
      is(col: string, val: unknown) { filters.push({ kind: "is", col, val }); return builder; },
      gte(col: string, val: unknown) { filters.push({ kind: "gte", col, val }); return builder; },
      lte(col: string, val: unknown) { filters.push({ kind: "lte", col, val }); return builder; },
      or(expr: string) { filters.push({ kind: "or", expr }); return builder; },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col; orderAsc = opts?.ascending !== false; return builder;
      },
      limit(n: number) { limitN = n; return builder; },
      range(from: number, to: number) { rangeBounds = [from, to]; return builder; },
      maybeSingle() { return execute("maybe"); },
      single() { return execute("single"); },
      then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
        return execute("many").then(onFulfilled, onRejected);
      },
    };
    return builder;
  }

  return {
    tables,
    client: {
      schema(schemaName: string) {
        return { from: (table: string) => makeBuilder(schemaName, table) };
      },
      from(table: string) {
        return makeBuilder("public", table);
      },
    },
  };
}

const VIEWER_ID = "10000000-0000-4000-8000-000000000901";
const VIEWER_PROF = "11000000-0000-4000-8000-000000000901";
const CREATOR_ID = "20000000-0000-4000-8000-000000000902";
const CREATOR_PROF = "22000000-0000-4000-8000-000000000902";
const MINOR_ID = "30000000-0000-4000-8000-000000000903";
const OPTOUT_ID = "40000000-0000-4000-8000-000000000904";

const POST_SAFE = "55000000-0000-4000-8000-000000000901";
const POST_SHRIMP_AVOID = "55000000-0000-4000-8000-000000000902";
const POST_PEANUT_ALLERGY = "55000000-0000-4000-8000-000000000903";
const POST_THREE_WITH_BLOCKED = "55000000-0000-4000-8000-000000000904";
const POST_UNKNOWN_NUTRITION = "55000000-0000-4000-8000-000000000905";

const REF_CHICKEN = "91000000-0000-4000-8000-000000000001";
const REF_TURKEY = "91000000-0000-4000-8000-000000000002";
const REF_TOFU = "91000000-0000-4000-8000-000000000003";
const REF_COD = "91000000-0000-4000-8000-000000000004";
const REF_RICE = "91000000-0000-4000-8000-000000000005";
const REF_BROCCOLI = "91000000-0000-4000-8000-000000000006";
const REF_TILAPIA = "91000000-0000-4000-8000-000000000007";

type MockFact = {
  refId: string;
  name: string;
  nutrition: { protein: number; carbs: number; fat: number } | null;
  kind: "user" | "catalog";
  catalogFoodId: number | null;
  catalogRevisionId: number | null;
};

const state = vi.hoisted(() => ({
  authMode: "active" as "active" | "unauth" | "mismatch",
  activeUser: "10000000-0000-4000-8000-000000000901",
  db: null as ReturnType<typeof createAdaptMockDb> | null,
  avoidNames: ["Shrimp"] as string[],
  avoidAllergens: ["peanut"] as string[],
  flags: [] as string[],
  rulesVersion: 5,
  evidenceVersion: 2,
  admittedFacts: [] as MockFact[],
  admittedUniverseIds: [] as string[],
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (state.authMode === "unauth") {
        throw new actual.HttpError(401, "unauthorized", "Sign in required.");
      }
      if (state.authMode === "mismatch") {
        throw new actual.HttpError(409, "account_mismatch", "Account mismatch.");
      }
      return { userId: state.activeUser, client: state.db!.client };
    }),
  };
});

vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => state.db!.client),
}));

vi.mock("@/lib/server/account-day", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/account-day")>("@/lib/server/account-day");
  return {
    ...actual,
    accountDay: vi.fn(async () => ({ date: "2026-12-13", source: "client" as const })),
  };
});

vi.mock("@/lib/server/constraints", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/constraints")>("@/lib/server/constraints");
  return {
    ...actual,
    getRuleReviewStatus: vi.fn(async () => ({ required: false, rules: [], rev: 1 })),
  };
});

vi.mock("@/lib/server/policy-profile", () => ({
  readPolicyProfile: vi.fn(async () => ({
    rev: state.rulesVersion,
    instances: [],
    profile: {
      avoid_allergens: state.avoidAllergens,
      avoid_food_ref_ids: [],
      banned_categories: [],
      required_categories: [],
      disliked_ingredients: [],
      cuisines_preferred: [],
      conditions: [],
      profileIds: [],
      profileRules: { hardRules: [], allergenExclusions: [] },
    },
  })),
}));

vi.mock("@/lib/server/avoid-list", () => ({
  readAvoidList: vi.fn(async () => ({ refIds: [], names: state.avoidNames })),
}));

vi.mock("@/lib/server/candidate-foods", () => ({
  candidateFoods: vi.fn(async () => ({
    world: "closed" as const,
    token: { rulesVersion: state.rulesVersion, evidenceVersion: state.evidenceVersion },
    admittedRefIds: state.admittedFacts.map((f) => f.refId),
    admittedUniverseIds: state.admittedUniverseIds,
    excluded: [],
    flags: state.flags,
    admittedFacts: state.admittedFacts,
  })),
}));

vi.mock("@/lib/server/rules-clock", () => ({
  readRulesToken: vi.fn(async () => ({
    rulesVersion: state.rulesVersion,
    evidenceVersion: state.evidenceVersion,
  })),
}));

vi.mock("@/lib/server/universe-refs", () => ({
  universeFoodRefs: vi.fn(async () => ({})),
}));

import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

async function loadAdaptRoute() {
  return import("@/app/api/social/posts/[id]/adapt/route");
}

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function defaultFacts(): MockFact[] {
  return [
    {
      refId: REF_CHICKEN,
      name: "Chicken, breast, raw",
      nutrition: { protein: 23, carbs: 0, fat: 1.2 },
      kind: "user",
      catalogFoodId: null,
      catalogRevisionId: null,
    },
    {
      refId: REF_TURKEY,
      name: "Turkey, breast, roasted",
      nutrition: { protein: 29, carbs: 0, fat: 1.0 },
      kind: "user",
      catalogFoodId: null,
      catalogRevisionId: null,
    },
    {
      refId: REF_TOFU,
      name: "Tofu, firm",
      nutrition: { protein: 17.3, carbs: 2.8, fat: 8.7 },
      kind: "user",
      catalogFoodId: null,
      catalogRevisionId: null,
    },
    {
      refId: REF_COD,
      name: "Cod, Pacific, cooked",
      nutrition: { protein: 20.4, carbs: 0, fat: 0.7 },
      kind: "user",
      catalogFoodId: null,
      catalogRevisionId: null,
    },
    {
      refId: REF_TILAPIA,
      name: "Tilapia, cooked",
      nutrition: { protein: 26.2, carbs: 0, fat: 2.7 },
      kind: "user",
      catalogFoodId: null,
      catalogRevisionId: null,
    },
    {
      refId: REF_RICE,
      name: "Rice, white, long-grain, cooked",
      nutrition: { protein: 2.7, carbs: 28, fat: 0.3 },
      kind: "user",
      catalogFoodId: null,
      catalogRevisionId: null,
    },
    {
      refId: REF_BROCCOLI,
      name: "Broccoli, raw",
      nutrition: { protein: 2.8, carbs: 6.6, fat: 0.4 },
      kind: "user",
      catalogFoodId: null,
      catalogRevisionId: null,
    },
  ];
}

function seedFixture() {
  const db = state.db!;
  db.tables["public.user_settings"].push(
    { user_id: VIEWER_ID, time_zone: "UTC", birth_year: 1991 },
    {
      user_id: CREATOR_ID,
      time_zone: "UTC",
      birth_year: 1989,
      profile_inputs: { birthDate: "1989-02-19", privateSecret: "CREATOR_PRIVATE_SETTINGS_CANARY" },
      diet_prefs: { flags: ["creator_private_flag_canary"] },
    },
    { user_id: MINOR_ID, time_zone: "UTC", birth_year: 2012, profile_inputs: { birthDate: "2012-05-01" } },
    { user_id: OPTOUT_ID, time_zone: "UTC", birth_year: 1990 },
  );
  db.tables["public.constraint_profiles"].push({
    user_id: CREATOR_ID,
    conditions: ["CREATOR_HEALTH_CANARY"],
    avoid_allergens: ["sesame"],
  });
  db.tables["public.social_accounts"].push(
    {
      user_id: VIEWER_ID,
      public_profile_id: VIEWER_PROF,
      adult_verified: true,
      adult_birth_date: "1991-04-12",
      adult_verified_at: "2026-12-01T00:00:00.000Z",
      tribe: "salty",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00.000Z",
    },
    {
      user_id: CREATOR_ID,
      public_profile_id: CREATOR_PROF,
      adult_verified: true,
      adult_birth_date: "1989-02-19",
      adult_verified_at: "2026-12-01T00:00:00.000Z",
      tribe: "salty",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00.000Z",
    },
    {
      user_id: OPTOUT_ID,
      public_profile_id: "44000000-0000-4000-8000-000000000904",
      adult_verified: true,
      adult_birth_date: "1990-01-10",
      adult_verified_at: "2026-12-01T00:00:00.000Z",
      tribe: "sweet",
      social_opted_in: false,
      updated_at: "2026-12-01T00:00:00.000Z",
    },
  );
  db.tables["social.profiles"].push(
    {
      public_profile_id: VIEWER_PROF,
      user_id: VIEWER_ID,
      handle: "viewer_one",
      display_name: "Viewer One",
      bio: "Meal prep",
      avatar_path: null,
      tribe: "salty",
      city: "Austin",
      is_adult: true,
      is_active: true,
    },
    {
      public_profile_id: CREATOR_PROF,
      user_id: CREATOR_ID,
      handle: "creator_bowl",
      display_name: "Creator Bowl",
      bio: "High protein bowls",
      avatar_path: null,
      tribe: "salty",
      city: "Seattle",
      is_adult: true,
      is_active: true,
    },
  );
  db.tables["social.posts"].push(
    {
      id: POST_SAFE,
      author_profile_id: CREATOR_PROF,
      kind: "recipe",
      caption: "Simple chicken rice bowl",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "salty",
      city: "Seattle",
      tags: ["bowl"],
      recipe_payload: {
        title: "Chicken Rice Bowl",
        ingredients: [
          { name: "Chicken, breast, raw", grams: 170 },
          { name: "Rice, white, long-grain, cooked", grams: 180 },
        ],
        steps: ["Season chicken", "Cook and serve over rice"],
      },
      meal_cost_cents: null,
      status: "published",
      spectrum_score: 90,
      created_at: "2026-12-12T12:00:00.000Z",
    },
    {
      id: POST_SHRIMP_AVOID,
      author_profile_id: CREATOR_PROF,
      kind: "recipe",
      caption: "Garlic shrimp rice bowl",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "salty",
      city: "Seattle",
      tags: ["seafood"],
      recipe_payload: {
        title: "Garlic Shrimp Bowl",
        ingredients: [
          { name: "Shrimp", grams: 150 },
          { name: "Rice, white, long-grain, cooked", grams: 180 },
        ],
        steps: ["Sear shrimp", "Serve with rice"],
      },
      meal_cost_cents: null,
      status: "published",
      spectrum_score: 88,
      created_at: "2026-12-12T11:30:00.000Z",
    },
    {
      id: POST_PEANUT_ALLERGY,
      author_profile_id: CREATOR_PROF,
      kind: "recipe",
      caption: "Peanut butter rice bowl",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "sweet",
      city: "Seattle",
      tags: ["sweet"],
      recipe_payload: {
        title: "Peanut Rice Bowl",
        ingredients: [
          { name: "Peanut Butter", grams: 32 },
          { name: "Rice, white, long-grain, cooked", grams: 180 },
        ],
      },
      meal_cost_cents: null,
      status: "published",
      spectrum_score: 85,
      created_at: "2026-12-12T11:00:00.000Z",
    },
    {
      id: POST_THREE_WITH_BLOCKED,
      author_profile_id: CREATOR_PROF,
      kind: "recipe",
      caption: "Three-ingredient shrimp chicken rice bowl",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "salty",
      city: "Seattle",
      tags: ["bowl"],
      recipe_payload: {
        title: "Surf & Turf Bowl",
        ingredients: [
          { name: "Chicken, breast, raw", grams: 150 },
          { name: "Rice, white, long-grain, cooked", grams: 180 },
          { name: "Shrimp", grams: 100 },
        ],
      },
      meal_cost_cents: null,
      status: "published",
      spectrum_score: 86,
      created_at: "2026-12-12T10:30:00.000Z",
    },
    {
      id: POST_UNKNOWN_NUTRITION,
      author_profile_id: CREATOR_PROF,
      kind: "recipe",
      caption: "Bowl with mystery spice blend",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "salty",
      city: "Seattle",
      tags: ["bowl"],
      recipe_payload: {
        title: "Mystery Spice Bowl",
        ingredients: [
          { name: "Chicken, breast, raw", grams: 150 },
          { name: "Rice, white, long-grain, cooked", grams: 180 },
          { name: "Mystery Unverified Powder", grams: 15 },
        ],
      },
      meal_cost_cents: null,
      status: "published",
      spectrum_score: 84,
      created_at: "2026-12-12T10:00:00.000Z",
    },
  );
}

describe("JF-021: plain refusal wording on Save recipe", () => {
  beforeEach(() => {
    resetRateLimits();
    state.authMode = "active";
    state.activeUser = VIEWER_ID;
    state.avoidNames = ["Shrimp"];
    state.avoidAllergens = ["peanut"];
    state.flags = [];
    state.rulesVersion = 5;
    state.evidenceVersion = 2;
    state.admittedFacts = defaultFacts();
    state.admittedUniverseIds = [];
    state.db = createAdaptMockDb();
    seedFixture();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses plain person words without 'cannot be cloned' when Avoid, allergy, or unverified blocks a save", async () => {
    const avoidRes = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    expect(avoidRes.status).toBe(422);
    const avoidBody = await avoidRes.json();
    expect(avoidBody.error).toBe("recipe_policy_blocked");
    expect(avoidBody.message).toBe("Shrimp is on your Avoid list, so this meal was not saved. Adapt it instead.");
    expect(avoidBody.message).not.toMatch(/cloned/i);

    const allergyRes = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${POST_PEANUT_ALLERGY}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: POST_PEANUT_ALLERGY }) },
    );
    expect(allergyRes.status).toBe(422);
    const allergyBody = await allergyRes.json();
    expect(allergyBody.error).toBe("recipe_policy_blocked");
    expect(allergyBody.message).toContain("Peanut Butter");
    expect(allergyBody.message).toContain("peanut");
    expect(allergyBody.message).toContain("Adapt it instead.");
    expect(allergyBody.message).not.toMatch(/cloned/i);

    const unverifiedRes = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${POST_UNKNOWN_NUTRITION}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: POST_UNKNOWN_NUTRITION }) },
    );
    expect(unverifiedRes.status).toBe(422);
    const unverifiedBody = await unverifiedRes.json();
    expect(unverifiedBody.error).toBe("recipe_unverified");
    expect(unverifiedBody.message).toContain("Mystery Unverified Powder");
    expect(unverifiedBody.message).toContain("Adapt it instead.");
    expect(unverifiedBody.message).not.toMatch(/cloned/i);
  });
});

describe("JF-020: Adapt for me preview & save routes", () => {
  beforeEach(() => {
    resetRateLimits();
    state.authMode = "active";
    state.activeUser = VIEWER_ID;
    state.avoidNames = ["Shrimp"];
    state.avoidAllergens = ["peanut"];
    state.flags = [];
    state.rulesVersion = 5;
    state.evidenceVersion = 2;
    state.admittedFacts = defaultFacts();
    state.admittedUniverseIds = [];
    state.db = createAdaptMockDb();
    seedFixture();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("marks all ingredients pass when every ingredient fits viewer rules and saves with attribution and Adapted mark", async () => {
    const adaptRoute = await loadAdaptRoute();
    const previewRes = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`),
      { params: Promise.resolve({ id: POST_SAFE }) },
    );
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("cache-control")).toBe("no-store");
    const preview = await previewRes.json();

    expect(preview.title).toBe("Chicken Rice Bowl");
    expect(preview.creator).toEqual({ handle: "creator_bowl", displayName: "Creator Bowl" });
    expect(preview.steps).toEqual(["Season chicken", "Cook and serve over rice"]);
    expect(preview.rulesToken).toEqual({ rulesVersion: 5, evidenceVersion: 2 });
    expect(preview.ingredients).toHaveLength(2);
    expect(preview.ingredients.every((ing: { status: string }) => ing.status === "pass")).toBe(true);
    expect(preview.before.kcal).toBeCloseTo(400.66, 1);

    const saveRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`, "POST", {
        requestId: "req-safe-1",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "keep" },
          { seq: 1, action: "keep" },
        ],
      }),
      { params: Promise.resolve({ id: POST_SAFE }) },
    );
    expect(saveRes.status).toBe(200);
    const saved = await saveRes.json();
    expect(saved.ok).toBe(true);
    expect(saved.recipe.adapted).toBe(true);
    expect(saved.recipe.name).toBe("Chicken Rice Bowl (Adapted from @creator_bowl)");
    expect(saved.recipe.attribution).toEqual({
      postId: POST_SAFE,
      handle: "creator_bowl",
      displayName: "Creator Bowl",
    });
    expect(state.db!.tables["public.recipes"]).toHaveLength(1);
    expect(state.db!.tables["public.recipes"][0].name).toBe("Chicken Rice Bowl (Adapted from @creator_bowl)");
    expect(state.db!.tables["social.post_reactions"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ post_id: POST_SAFE, viewer_profile_id: VIEWER_PROF, kind: "save_recipe" }),
      ]),
    );
  });

  it("names the food each ingredient was matched to, which the phone's own Avoid check needs", async () => {
    state.admittedUniverseIds = ["canned-salmon-pink"];
    const post = state.db!.tables["social.posts"].find((row) => row.id === POST_SAFE)!;
    post.recipe_payload = { title: "Salmon Bowl", steps: [], ingredients: [
      { name: "Canned salmon, pink", grams: 120 }, { name: "Chicken, breast, raw", grams: 170 }] };
    const adaptRoute = await loadAdaptRoute();
    const res = await adaptRoute.GET(req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`),
      { params: Promise.resolve({ id: POST_SAFE }) });
    const preview = await res.json();
    expect(preview.ingredients).toMatchObject([
      { status: "pass", foodDbId: "canned-salmon-pink", foodRefId: null },
      { status: "pass", foodDbId: null, foodRefId: REF_CHICKEN }]);
  });

  it("blocks an Avoid ingredient with plain reason, offers at most 3 admitted replacements, and saves the replaced recipe", async () => {
    const adaptRoute = await loadAdaptRoute();
    const previewRes = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();

    const shrimp = preview.ingredients[0];
    const rice = preview.ingredients[1];
    expect(shrimp.status).toBe("blocked");
    expect(shrimp.reasonCode).toBe("avoid");
    expect(shrimp.reason).toBe("Shrimp is on your Avoid list.");
    expect(shrimp.replacements.length).toBeGreaterThanOrEqual(1);
    expect(shrimp.replacements.length).toBeLessThanOrEqual(3);
    // All 4 protein facts were admitted (chicken, turkey, tofu, cod); capped at 3.
    expect(shrimp.replacements).toHaveLength(3);
    // Rice stays passing
    expect(rice.status).toBe("pass");
    expect(rice.replacements).toEqual([]);

    const picked = shrimp.replacements[0];
    const saveRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`, "POST", {
        requestId: "req-avoid-1",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "replace", foodRefId: picked.foodRefId },
          { seq: 1, action: "keep" },
        ],
      }),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    expect(saveRes.status).toBe(200);
    const saved = await saveRes.json();
    expect(saved.recipe.ingredientCount).toBe(2);
    expect(saved.recipe.name).toBe("Garlic Shrimp Bowl (Adapted from @creator_bowl)");
    expect(state.db!.tables["public.recipe_items"].map((i) => i.food_ref_id)).toEqual([
      picked.foodRefId,
      REF_RICE,
    ]);
  });

  it("never offers a food the recipe already holds as a replacement", async () => {
    const adaptRoute = await loadAdaptRoute();
    const res = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_THREE_WITH_BLOCKED}/adapt`),
      { params: Promise.resolve({ id: POST_THREE_WITH_BLOCKED }) },
    );
    expect(res.status).toBe(200);
    const preview = await res.json();
    expect(preview.ingredients.map((i: { name: string }) => i.name)).toContain("Chicken, breast, raw");
    const blocked = preview.ingredients.find((i: { status: string }) => i.status === "blocked");
    const offered = blocked.replacements.map((r: { foodRefId: string }) => r.foodRefId);
    expect(offered.length).toBeGreaterThan(0);
    expect(offered).not.toContain(REF_CHICKEN);
  });

  it("blocks an allergy ingredient with no safe replacement and refuses leaving it out when fewer than 2 ingredients would remain", async () => {
    const adaptRoute = await loadAdaptRoute();
    // Viewer has only protein + carb admitted foods (no fat-dominant replacement for Peanut Butter).
    state.admittedFacts = defaultFacts().filter((f) => f.refId !== REF_TOFU);
    const previewRes = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_PEANUT_ALLERGY}/adapt`),
      { params: Promise.resolve({ id: POST_PEANUT_ALLERGY }) },
    );
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();

    const pb = preview.ingredients[0];
    expect(pb.status).toBe("blocked");
    expect(pb.reasonCode).toBe("policy");
    expect(pb.reason).toContain("peanut");
    expect(pb.replacements).toEqual([]);

    // Trying to omit Peanut Butter leaves only 1 ingredient (< 2) -> refused
    const omitRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_PEANUT_ALLERGY}/adapt`, "POST", {
        requestId: "req-omit-too-few",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "omit" },
          { seq: 1, action: "keep" },
        ],
      }),
      { params: Promise.resolve({ id: POST_PEANUT_ALLERGY }) },
    );
    expect(omitRes.status).toBe(422);
    expect((await omitRes.json()).error).toBe("too_few_ingredients");
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);

    // Trying to keep the blocked ingredient -> refused
    const keepRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_PEANUT_ALLERGY}/adapt`, "POST", {
        requestId: "req-keep-blocked",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "keep" },
          { seq: 1, action: "keep" },
        ],
      }),
      { params: Promise.resolve({ id: POST_PEANUT_ALLERGY }) },
    );
    expect(keepRes.status).toBe(422);
    expect((await keepRes.json()).error).toBe("recipe_policy_blocked");
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);
  });

  it("allows leaving a blocked ingredient out when at least 2 ingredients remain", async () => {
    const adaptRoute = await loadAdaptRoute();
    const previewRes = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_THREE_WITH_BLOCKED}/adapt`),
      { params: Promise.resolve({ id: POST_THREE_WITH_BLOCKED }) },
    );
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();

    const saveRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_THREE_WITH_BLOCKED}/adapt`, "POST", {
        requestId: "req-omit-ok",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "keep" },
          { seq: 1, action: "keep" },
          { seq: 2, action: "omit" },
        ],
      }),
      { params: Promise.resolve({ id: POST_THREE_WITH_BLOCKED }) },
    );
    expect(saveRes.status).toBe(200);
    const saved = await saveRes.json();
    expect(saved.recipe.ingredientCount).toBe(2);
    expect(state.db!.tables["public.recipe_items"]).toHaveLength(2);
    expect(state.db!.tables["public.recipe_items"].map((i) => i.food_ref_id)).toEqual([
      REF_CHICKEN,
      REF_RICE,
    ]);
  });

  it("keeps unknown nutrition as null (never 0) before adaptation and computes real nutrition after leaving unknown ingredient out", async () => {
    const adaptRoute = await loadAdaptRoute();
    const previewRes = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_UNKNOWN_NUTRITION}/adapt`),
      { params: Promise.resolve({ id: POST_UNKNOWN_NUTRITION }) },
    );
    expect(previewRes.status).toBe(200);
    const preview = await previewRes.json();

    expect(preview.ingredients[2].status).toBe("blocked");
    expect(preview.ingredients[2].nutrition).toBeNull();
    // Before total MUST be null (unknown), never 0
    expect(preview.before).toEqual({
      kcal: null,
      proteinG: null,
      carbsG: null,
      fatG: null,
    });

    const saveRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_UNKNOWN_NUTRITION}/adapt`, "POST", {
        requestId: "req-unknown-omit",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "keep" },
          { seq: 1, action: "keep" },
          { seq: 2, action: "omit" },
        ],
      }),
      { params: Promise.resolve({ id: POST_UNKNOWN_NUTRITION }) },
    );
    expect(saveRes.status).toBe(200);
    const saved = await saveRes.json();
    expect(saved.recipe.nutrition.kcal).toBeGreaterThan(300);
    expect(saved.recipe.nutrition.proteinG).toBeGreaterThan(35);
  });

  it("refuses saving when viewer rules change between opening and saving (token moved or newly avoided)", async () => {
    const adaptRoute = await loadAdaptRoute();
    const previewRes = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    const preview = await previewRes.json();
    const picked = preview.ingredients[0].replacements[0];

    // Case 1: rulesVersion moved between preview and save -> 409 rules_changed
    state.rulesVersion = 6;
    const staleTokenRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`, "POST", {
        requestId: "req-stale-1",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "replace", foodRefId: picked.foodRefId },
          { seq: 1, action: "keep" },
        ],
      }),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    expect(staleTokenRes.status).toBe(409);
    expect((await staleTokenRes.json()).error).toBe("rules_changed");
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);

    // Case 2: even under same token, viewer put the chosen replacement on Avoid -> refused, 0 writes
    state.rulesVersion = 5;
    state.avoidNames = ["Shrimp", picked.name];
    const newlyAvoidedRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`, "POST", {
        requestId: "req-stale-2",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "replace", foodRefId: picked.foodRefId },
          { seq: 1, action: "keep" },
        ],
      }),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    expect(newlyAvoidedRes.status).toBe(422);
    expect((await newlyAvoidedRes.json()).error).toBe("recipe_policy_blocked");
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);
  });

  it("refuses blocked creator, creator who left community, minor viewer, and opted-out viewer just like Save recipe", async () => {
    const adaptRoute = await loadAdaptRoute();

    // 1. Minor viewer -> 403
    state.activeUser = MINOR_ID;
    expect(
      (await adaptRoute.GET(req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`), {
        params: Promise.resolve({ id: POST_SAFE }),
      })).status,
    ).toBe(403);
    expect(
      (await adaptRoute.POST(
        req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`, "POST", {
          requestId: "r-minor",
          rulesToken: { rulesVersion: 5, evidenceVersion: 2 },
          choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }],
        }),
        { params: Promise.resolve({ id: POST_SAFE }) },
      )).status,
    ).toBe(403);

    // 2. Opted-out viewer -> 403
    state.activeUser = OPTOUT_ID;
    expect(
      (await adaptRoute.GET(req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`), {
        params: Promise.resolve({ id: POST_SAFE }),
      })).status,
    ).toBe(403);

    // 3. Blocked creator -> 404
    state.activeUser = VIEWER_ID;
    state.db!.tables["social.blocks"].push({
      blocker_profile_id: VIEWER_PROF,
      blocked_profile_id: CREATOR_PROF,
    });
    expect(
      (await adaptRoute.GET(req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`), {
        params: Promise.resolve({ id: POST_SAFE }),
      })).status,
    ).toBe(404);
    expect(
      (await adaptRoute.POST(
        req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`, "POST", {
          requestId: "r-blocked",
          rulesToken: { rulesVersion: 5, evidenceVersion: 2 },
          choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }],
        }),
        { params: Promise.resolve({ id: POST_SAFE }) },
      )).status,
    ).toBe(404);

    // 4. Creator left community (social_opted_in = false) -> 404
    state.db!.tables["social.blocks"] = [];
    const creatorAcct = state.db!.tables["public.social_accounts"].find((a) => a.user_id === CREATOR_ID)!;
    creatorAcct.social_opted_in = false;
    expect(
      (await adaptRoute.GET(req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`), {
        params: Promise.resolve({ id: POST_SAFE }),
      })).status,
    ).toBe(404);
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);
  });

  it("saves once for a repeated requestId and rejects reusing the same requestId with different choices", async () => {
    const adaptRoute = await loadAdaptRoute();
    const previewRes = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    const preview = await previewRes.json();
    const firstPick = preview.ingredients[0].replacements[0];
    const secondPick = preview.ingredients[0].replacements[1];

    const body1 = {
      requestId: "idem-req-42",
      rulesToken: preview.rulesToken,
      choices: [
        { seq: 0, action: "replace", foodRefId: firstPick.foodRefId },
        { seq: 1, action: "keep" },
      ],
    };

    const res1 = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`, "POST", body1),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    expect(res1.status).toBe(200);
    const json1 = await res1.json();
    expect(json1.idempotent).toBe(false);
    expect(state.db!.tables["public.recipes"]).toHaveLength(1);

    const res2 = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`, "POST", body1),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    expect(res2.status).toBe(200);
    const json2 = await res2.json();
    expect(json2.idempotent).toBe(true);
    expect(json2.recipe.recipeId).toBe(json1.recipe.recipeId);
    expect(json2.recipe.revisionId).toBe(json1.recipe.revisionId);
    expect(state.db!.tables["public.recipes"]).toHaveLength(1);
    expect(state.db!.tables["public.recipe_revisions"]).toHaveLength(1);

    // Same requestId with a different replacement -> 409 conflict
    const conflictRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SHRIMP_AVOID}/adapt`, "POST", {
        ...body1,
        choices: [
          { seq: 0, action: "replace", foodRefId: secondPick.foodRefId },
          { seq: 1, action: "keep" },
        ],
      }),
      { params: Promise.resolve({ id: POST_SHRIMP_AVOID }) },
    );
    expect(conflictRes.status).toBe(409);
    expect((await conflictRes.json()).error).toBe("request_id_conflict");
    expect(state.db!.tables["public.recipes"]).toHaveLength(1);
  });

  it("never leaks any private creator field in preview or save responses", async () => {
    const adaptRoute = await loadAdaptRoute();
    const previewRes = await adaptRoute.GET(
      req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`),
      { params: Promise.resolve({ id: POST_SAFE }) },
    );
    const previewText = await previewRes.text();
    for (const secret of [
      CREATOR_ID,
      "1989-02-19",
      "CREATOR_PRIVATE_SETTINGS_CANARY",
      "creator_private_flag_canary",
      "CREATOR_HEALTH_CANARY",
      "sesame",
    ]) {
      expect(previewText).not.toContain(secret);
    }

    const preview = JSON.parse(previewText);
    const saveRes = await adaptRoute.POST(
      req(`http://localhost/api/social/posts/${POST_SAFE}/adapt`, "POST", {
        requestId: "req-privacy-check",
        rulesToken: preview.rulesToken,
        choices: [
          { seq: 0, action: "keep" },
          { seq: 1, action: "keep" },
        ],
      }),
      { params: Promise.resolve({ id: POST_SAFE }) },
    );
    const saveText = await saveRes.text();
    for (const secret of [
      CREATOR_ID,
      "1989-02-19",
      "CREATOR_PRIVATE_SETTINGS_CANARY",
      "creator_private_flag_canary",
      "CREATOR_HEALTH_CANARY",
      "sesame",
    ]) {
      expect(saveText).not.toContain(secret);
    }
  });
});
