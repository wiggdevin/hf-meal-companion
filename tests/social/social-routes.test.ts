import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { JADAS_QUALITY_GATE_MESSAGE } from "@/lib/social/types";

type Row = Record<string, unknown>;

type Filter =
  | { kind: "eq"; col: string; val: unknown }
  | { kind: "neq"; col: string; val: unknown }
  | { kind: "in"; col: string; val: unknown[] }
  | { kind: "is"; col: string; val: unknown }
  | { kind: "gte"; col: string; val: unknown }
  | { kind: "lte"; col: string; val: unknown }
  | { kind: "lt"; col: string; val: unknown }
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
    const inner = expr.slice(4, -1);
    return splitTopLevelCommas(inner).every((sub) => evalSimpleCond(row, sub));
  }
  const dotEq = /^([^.]+)\.eq\.(.*)$/.exec(expr);
  if (dotEq) return String(row[dotEq[1]]) === dotEq[2];
  return false;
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
    if (f.kind === "lt") {
      const sv = String(v ?? "");
      const fv = String(f.val ?? "");
      if (/^\d{4}-\d{2}-\d{2}T/.test(sv) && /^\d{4}-\d{2}-\d{2}T/.test(fv)) {
        if (!(Date.parse(sv) < Date.parse(fv))) return false;
      } else if (!(sv < fv)) {
        return false;
      }
    }
  }
  return true;
}

function createSocialRouteDb() {
  const tables: Record<string, Row[]> = {
    "public.social_accounts": [],
    "public.social_metric_consents": [],
    "public.user_settings": [],
    "public.weigh_ins": [],
    "public.user_price_quotes": [],
    "public.log_entries": [],
    "public.log_items": [],
    "public.food_refs": [],
    "public.catalog_foods": [],
    "public.catalog_food_revisions": [],
    "public.user_foods": [],
    "public.health_workouts": [],
    "public.food_membership_revisions": [],
    "public.recipes": [],
    "public.recipe_revisions": [],
    "public.recipe_items": [],
    "social.profiles": [],
    "social.circles": [
      { id: "c-sugar", slug: "sugar", name: "Sugar", tribe: "sweet", city: null, description: "Sweet tribe" },
      { id: "c-salt", slug: "salt", name: "Salt", tribe: "salty", city: null, description: "Salty tribe" },
      { id: "c-under8", slug: "under-8-meals", name: "Under $8 Meals", tribe: null, city: null, description: "Budget meals" },
      { id: "c-la", slug: "la-lunches", name: "LA Lunches", tribe: null, city: "Los Angeles", description: "LA crowd" },
    ],
    "social.circle_members": [],
    "social.profile_badges": [],
    "social.posts": [],
    "social.follows": [],
    "social.post_reactions": [],
    "social.comments": [],
    "social.blocks": [],
    "social.conversations": [],
    "social.conversation_members": [],
    "social.messages": [],
    "social.feed_events": [],
    "social.moderation_audit": [],
  };

  const storageFiles = new Map<string, string>();
  const removedPaths: string[] = [];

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
        if (
          key === "social.profiles"
          && ctx.failNextSocialProfileSelect
          && filters.some((f) => f.kind === "in" && f.col === "public_profile_id")
        ) {
          ctx.failNextSocialProfileSelect = false;
          return { data: null, error: { message: "Transient profiles read failure" } };
        }
        outRows = store.filter((r) => matchesFilters(r, filters)).map((r) => ({ ...r }));
        if (key === "public.log_entries") {
          for (const row of outRows) {
            row.log_items = (tables["public.log_items"] ?? []).filter(
              (li) => li.log_entry_id === row.id,
            );
          }
        }
      } else if (mode === "insert") {
        if (key === "public.recipe_items" && ctx.failNextRecipeItemsInsert) {
          ctx.failNextRecipeItemsInsert = false;
          return { data: null, error: { message: "Simulated recipe_items failure" } };
        }
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const next: Row = {
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...((item ?? {}) as Row),
          };
          if (
            !next.id &&
            [
              "social.posts",
              "social.comments",
              "social.messages",
              "social.conversations",
              "public.recipes",
              "public.recipe_revisions",
            ].includes(key)
          ) {
            next.id = crypto.randomUUID();
          }
          store.push(next);
          outRows.push({ ...next });
        }
      } else if (mode === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const conflictCols = onConflict
          ? onConflict.split(",").map((s) => s.trim())
          : ["id"];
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
      if (rangeBounds) {
        outRows = outRows.slice(rangeBounds[0], rangeBounds[1] + 1);
      } else if (limitN !== null) {
        outRows = outRows.slice(0, limitN);
      }

      if (singleMode === "single") {
        return outRows[0]
          ? { data: outRows[0], error: null }
          : { data: null, error: { message: "Row not found" } };
      }
      if (singleMode === "maybe") {
        return { data: outRows[0] ?? null, error: null };
      }
      return { data: outRows, error: null };
    };

    const builder: Record<string, unknown> = {
      select() { return builder; },
      insert(val: unknown) { mode = "insert"; payload = val; return builder; },
      upsert(val: unknown, opts?: { onConflict?: string }) {
        mode = "upsert";
        payload = val;
        onConflict = opts?.onConflict ?? "";
        return builder;
      },
      update(val: unknown) { mode = "update"; payload = val; return builder; },
      delete() { mode = "delete"; return builder; },
      eq(col: string, val: unknown) { filters.push({ kind: "eq", col, val }); return builder; },
      neq(col: string, val: unknown) { filters.push({ kind: "neq", col, val }); return builder; },
      in(col: string, val: unknown[]) { filters.push({ kind: "in", col, val }); return builder; },
      is(col: string, val: unknown) { filters.push({ kind: "is", col, val }); return builder; },
      gte(col: string, val: unknown) { filters.push({ kind: "gte", col, val }); return builder; },
      lte(col: string, val: unknown) { filters.push({ kind: "lte", col, val }); return builder; },
      lt(col: string, val: unknown) { filters.push({ kind: "lt", col, val }); return builder; },
      or(expr: string) { filters.push({ kind: "or", expr }); return builder; },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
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
    storageFiles,
    removedPaths,
    client: {
      schema(schemaName: string) {
        return { from: (table: string) => makeBuilder(schemaName, table) };
      },
      from(table: string) {
        return makeBuilder("public", table);
      },
      storage: {
        from() {
          return {
            async createSignedUploadUrl(path: string) {
              return { data: { signedUrl: `https://signed.local/upload/${path}`, token: "upload-tok" }, error: null };
            },
            async createSignedUrl(path: string, ttl: number) {
              return { data: { signedUrl: `https://signed.local/view/${path}?ttl=${ttl}` }, error: null };
            },
            async list(folder: string, opts?: { search?: string }) {
              const out: { name: string }[] = [];
              for (const fullPath of storageFiles.keys()) {
                const slash = fullPath.lastIndexOf("/");
                const dir = slash >= 0 ? fullPath.slice(0, slash) : "";
                const name = slash >= 0 ? fullPath.slice(slash + 1) : fullPath;
                if (dir === folder && (!opts?.search || name.includes(opts.search))) {
                  out.push({ name });
                }
              }
              return { data: out, error: null };
            },
            async download(path: string) {
              const content = storageFiles.get(path);
              if (!content) return { data: null, error: { message: "Not found" } };
              return { data: new Blob([Buffer.from(content, "base64")]), error: null };
            },
            async remove(paths: string[]) {
              for (const p of paths) {
                removedPaths.push(p);
                storageFiles.delete(p);
              }
              return { data: [], error: null };
            },
          };
        },
      },
    },
  };
}

const USER_1 = "10000000-0000-4000-8000-000000000001";
const USER_2 = "20000000-0000-4000-8000-000000000002";

const ctx = vi.hoisted(() => ({
  activeUser: "10000000-0000-4000-8000-000000000001",
  db: null as ReturnType<typeof createSocialRouteDb> | null,
  avoidNames: ["Salmon"] as string[],
  avoidAllergens: ["peanut"] as string[],
  textModSpy: null as ReturnType<typeof vi.fn> | null,
  mediaModSpy: null as ReturnType<typeof vi.fn> | null,
  failNextRecipeItemsInsert: false,
  failNextSocialProfileSelect: false,
  admittedFacts: [
    {
      refId: "ref-chicken",
      name: "Chicken, breast, raw",
      nutrition: { protein: 23, carbs: 0, fat: 1.2 },
      kind: "catalog" as const,
      catalogFoodId: 101,
      catalogRevisionId: 501,
    },
    {
      refId: "ref-rice",
      name: "Rice, white, long-grain, cooked",
      nutrition: { protein: 2.7, carbs: 28, fat: 0.3 },
      kind: "catalog" as const,
      catalogFoodId: 102,
      catalogRevisionId: 502,
    },
  ],
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => ({ userId: ctx.activeUser, client: ctx.db!.client })),
  };
});

vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => ctx.db!.client),
}));

vi.mock("@/lib/server/account-day", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/account-day")>("@/lib/server/account-day");
  return {
    ...actual,
    accountDay: vi.fn(async () => ({ date: "2026-12-12", source: "client" as const })),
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
    rev: 1,
    instances: [],
    profile: {
      avoid_allergens: ctx.avoidAllergens,
      banned_categories: [],
      required_categories: [],
      disliked_ingredients: [],
      cuisines_preferred: [],
      profileIds: [],
      profileRules: { hardRules: [], allergenExclusions: [] },
    },
  })),
}));

vi.mock("@/lib/server/avoid-list", () => ({
  readAvoidList: vi.fn(async () => ({ refIds: [], names: ctx.avoidNames })),
}));

vi.mock("@/lib/server/candidate-foods", () => ({
  candidateFoods: vi.fn(async () => ({
    world: "closed" as const,
    token: { rulesRev: 1, evidenceRev: 1 },
    admittedRefIds: ctx.admittedFacts.map((f) => f.refId),
    admittedUniverseIds: [],
    excluded: [],
    flags: [],
    admittedFacts: ctx.admittedFacts,
  })),
}));

vi.mock("@/lib/server/universe-refs", () => ({
  universeFoodRefs: vi.fn(async () => ({})),
}));

vi.mock("@/lib/social/moderation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation");
  const textFn = vi.fn(async (args: { text: string; kind: string; parentTopic?: string }) => {
    const lower = args.text.toLowerCase();
    if (lower.includes("toxic_slur") || lower.includes("free crypto")) {
      return {
        passed: false,
        spectrumScore: 28,
        domainOk: false,
        visualOk: true,
        reasonCodes: ["toxic_or_spam"],
      };
    }
    if (lower.includes("earned") || lower.includes("banter")) {
      return {
        passed: true,
        spectrumScore: 52,
        domainOk: true,
        visualOk: true,
        reasonCodes: ["witty_banter_above_threshold"],
      };
    }
    return {
      passed: true,
      spectrumScore: 82,
      domainOk: true,
      visualOk: true,
      reasonCodes: ["helpful_jadas_content"],
    };
  });
  const mediaFn = vi.fn(async (args: { caption: string }) => {
    const lower = args.caption.toLowerCase();
    if (lower.includes("nudity_blocked")) {
      return {
        passed: false,
        spectrumScore: 15,
        domainOk: true,
        visualOk: false,
        reasonCodes: ["explicit_nudity"],
      };
    }
    if (lower.includes("swimwear")) {
      return {
        passed: true,
        spectrumScore: 68,
        domainOk: true,
        visualOk: true,
        reasonCodes: ["non_sexual_swimwear"],
      };
    }
    return {
      passed: true,
      spectrumScore: 85,
      domainOk: true,
      visualOk: true,
      reasonCodes: ["food_photo_verified"],
    };
  });
  ctx.textModSpy = textFn;
  ctx.mediaModSpy = mediaFn;
  return {
    ...actual,
    moderateSocialText: textFn,
    moderateSocialMedia: mediaFn,
  };
});

import * as profileRoute from "@/app/api/social/profile/route";
import * as handleRoute from "@/app/api/social/profiles/[handle]/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as uploadRoute from "@/app/api/social/media/upload-url/route";
import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as circlesRoute from "@/app/api/social/circles/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function setupAdultUsers() {
  ctx.activeUser = USER_1;
  await profileRoute.PUT(
    req("http://localhost/api/social/profile", "PUT", {
      handle: "sweet_chef",
      displayName: "Sweet Chef",
      bio: "High protein berry oats and iced matcha every morning",
      tribe: "sweet",
      city: "Austin",
      birthDate: "1992-04-10",
    }),
  );

  ctx.activeUser = USER_2;
  await profileRoute.PUT(
    req("http://localhost/api/social/profile", "PUT", {
      handle: "salty_grill",
      displayName: "Salty Grill",
      bio: "Budget meal prep bowls under $8 around Los Angeles",
      tribe: "salty",
      city: "Los Angeles",
      birthDate: "1990-08-20",
    }),
  );
  ctx.activeUser = USER_1;
}

describe("JADOS social end-to-end route behavior", () => {
  beforeEach(() => {
    resetRateLimits();
    ctx.db = createSocialRouteDb();
    ctx.activeUser = USER_1;
    ctx.avoidNames = ["Salmon"];
    ctx.avoidAllergens = ["peanut"];
    ctx.failNextRecipeItemsInsert = false;
    ctx.failNextSocialProfileSelect = false;
    ctx.admittedFacts = [
      {
        refId: "ref-chicken",
        name: "Chicken, breast, raw",
        nutrition: { protein: 23, carbs: 0, fat: 1.2 },
        kind: "catalog" as const,
        catalogFoodId: 101,
        catalogRevisionId: 501,
      },
      {
        refId: "ref-rice",
        name: "Rice, white, long-grain, cooked",
        nutrition: { protein: 2.7, carbs: 28, fat: 0.3 },
        kind: "catalog" as const,
        catalogFoodId: 102,
        catalogRevisionId: 502,
      },
    ];
    ctx.textModSpy?.mockClear();
    ctx.mediaModSpy?.mockClear();
  });

  it("handles profile creation, 409 handle conflict, < 4.5 bio rejection without raw audit text, and auto-joins tribe circle", async () => {
    const badRes = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "toxic_chef",
        displayName: "Spammer",
        bio: "Join free crypto pumps now",
        tribe: "sweet",
        birthDate: "1992-04-10",
      }),
    );
    expect(badRes.status).toBe(422);
    const badJson = await badRes.json();
    expect(badJson.error).toBe("jadas_quality_gate");
    expect(badJson.message).toBe(JADAS_QUALITY_GATE_MESSAGE);
    expect(JSON.stringify(ctx.db!.tables["social.moderation_audit"])).not.toContain("free crypto");

    await setupAdultUsers();

    // User 1 was auto-joined to sugar circle
    const cRes = await circlesRoute.GET(req("http://localhost/api/social/circles"));
    const cJson = await cRes.json();
    const sugar = cJson.circles.find((c: { slug: string }) => c.slug === "sugar");
    expect(sugar.joined).toBe(true);

    // Handle conflict returns 409
    const dupRes = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "salty_grill",
        displayName: "Copycat",
        bio: "Overnight oats",
        tribe: "sweet",
      }),
    );
    expect(dupRes.status).toBe(409);
  });

  it("computes Flex Chips strictly from consented data and immediately deletes badge on consent revocation", async () => {
    await setupAdultUsers();

    // Seed manual weigh-ins (180 -> 164 lbs across 2026-03 to 2026-12), quotes+logs, and active streak
    ctx.db!.tables["public.weigh_ins"].push(
      { user_id: USER_1, local_date: "2026-03-10", value: 180, unit: "lb", source_kind: "manual" },
      { user_id: USER_1, local_date: "2026-12-10", value: 164, unit: "lb", source_kind: "manual" },
    );
    const refChickenId = "90000000-0000-4000-8000-000000000001";
    ctx.db!.tables["public.food_refs"].push({
      id: refChickenId,
      kind: "catalog",
      catalog_food_id: 101,
      user_food_id: null,
    });
    ctx.db!.tables["public.catalog_foods"].push({
      id: 101,
      source: "fdc_sr_legacy",
      source_id: "171077",
    });
    ctx.db!.tables["public.catalog_food_revisions"].push({
      id: 501,
      catalog_food_id: 101,
      description: "Chicken, breast, raw",
      is_active: true,
    });
    ctx.db!.tables["public.user_price_quotes"].push({
      id: "q1",
      user_id: USER_1,
      food_key: `["${refChickenId}"]`,
      store_id: "s1",
      store_name: "Market",
      basis: "per_weight",
      amount: 3.71,
      quantity: 1,
      unit: "lb",
      grams_per_unit: 100,
      currency: "USD",
      source: "manual",
      observed_at: "2026-12-01T00:00:00Z",
      created_at: "2026-12-01T00:00:00Z",
      deleted_at: null,
    });
    for (const [idx, day] of ["2026-12-10", "2026-12-11", "2026-12-12"].entries()) {
      const logId = `log-${idx}`;
      ctx.db!.tables["public.log_entries"].push({
        id: logId,
        user_id: USER_1,
        local_date: day,
        deleted_at: null,
      });
      ctx.db!.tables["public.log_items"].push({
        log_entry_id: logId,
        seq: 0,
        qty: 200,
        unit: "g",
        grams: 200,
        food_ref_id: refChickenId,
        food_revision_id: 501,
      });
    }

    const enabledRes = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "sweet_chef",
        displayName: "Sweet Chef",
        bio: "High protein berry oats and iced matcha every morning",
        tribe: "sweet",
        consents: {
          weight_milestone: true,
          avg_meal_cost: true,
          active_streak: true,
        },
      }),
    );
    expect(enabledRes.status).toBe(200);
    const enabledJson = await enabledRes.json();
    expect(enabledJson.badges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ metric: "weight_milestone", displayValue: "Lost 16 lbs since March" }),
        expect.objectContaining({ metric: "avg_meal_cost", displayValue: "$7.42 / meal" }),
        expect.objectContaining({ metric: "active_streak", displayValue: "3-day active streak" }),
      ]),
    );
    // The raw weigh-ins must not appear. Random ids are stripped: one can hold these digits by chance.
    const serialized = JSON.stringify(enabledJson).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "");
    expect(serialized).not.toContain("180");
    expect(serialized).not.toContain("164");

    // Revoke weight_milestone immediately deletes profile_badges row and drops from public profile
    const revokedRes = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "sweet_chef",
        displayName: "Sweet Chef",
        bio: "High protein berry oats and iced matcha every morning",
        tribe: "sweet",
        consents: { weight_milestone: false },
      }),
    );
    const revokedJson = await revokedRes.json();
    expect(revokedJson.badges.some((b: { metric: string }) => b.metric === "weight_milestone")).toBe(false);
    expect(
      ctx.db!.tables["social.profile_badges"].some((r) => r.metric === "weight_milestone"),
    ).toBe(false);

    ctx.activeUser = USER_2;
    const pubProfile = await handleRoute.GET(
      req("http://localhost/api/social/profiles/sweet_chef"),
      { params: Promise.resolve({ handle: "sweet_chef" }) },
    );
    const pubJson = await pubProfile.json();
    expect(pubJson.profile.badges.some((b: { metric: string }) => b.metric === "weight_milestone")).toBe(false);
    expect(pubJson.profile.badges.some((b: { metric: string }) => b.metric === "active_streak")).toBe(true);
  });

  it("validates upload-url size/duration caps and gates post creation on JADOS < 4.5, witty >= 4.5 banter, and swimwear vs nudity", async () => {
    await setupAdultUsers();
    const profAId = String(ctx.db!.tables["social.profiles"][0].public_profile_id);

    // Reject oversized image (> 12 MiB) & video > 60s
    const tooBigImg = await uploadRoute.POST(
      req("http://localhost/api/social/media/upload-url", "POST", {
        mimeType: "image/jpeg",
        byteLength: 13 * 1024 * 1024,
      }),
    );
    expect(tooBigImg.status).toBe(400);

    const tooLongVid = await uploadRoute.POST(
      req("http://localhost/api/social/media/upload-url", "POST", {
        mimeType: "video/mp4",
        byteLength: 10 * 1024 * 1024,
        durationSec: 65,
      }),
    );
    expect(tooLongVid.status).toBe(400);

    const okUpload = await uploadRoute.POST(
      req("http://localhost/api/social/media/upload-url", "POST", {
        mimeType: "image/jpeg",
        byteLength: 2 * 1024 * 1024,
      }),
    );
    expect(okUpload.status).toBe(200);
    const upJson = await okUpload.json();
    expect(upJson.path).toMatch(new RegExp(`^${profAId}/[0-9a-f-]+\\.jpg$`));

    // Toxic/spam post (< 45) -> 422 exact JADOS copy + quarantined media deleted + zero raw text in audit
    ctx.db!.storageFiles.set(upJson.path, "ZmFrZS1qcGc=");
    const rejectedText = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "photo",
        caption: "toxic_slur roast session",
        mediaPath: upJson.path,
        mimeType: "image/jpeg",
        previewFramesBase64: ["ZmFrZS1qcGc="],
        tribe: "sweet",
      }),
    );
    expect(rejectedText.status).toBe(422);
    const rejTextJson = await rejectedText.json();
    expect(rejTextJson.error).toBe("jadas_quality_gate");
    expect(rejTextJson.message).toBe(JADAS_QUALITY_GATE_MESSAGE);
    expect(ctx.db!.removedPaths).toContain(upJson.path);
    expect(JSON.stringify(ctx.db!.tables["social.moderation_audit"])).not.toContain("toxic_slur");

    // Nudity fails visual check -> 422 + quarantined media deleted
    const nudePath = `${profAId}/nude.jpg`;
    ctx.db!.storageFiles.set(nudePath, "ZmFrZS1qcGc=");
    const rejectedMedia = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "photo",
        caption: "nudity_blocked check",
        mediaPath: nudePath,
        mimeType: "image/jpeg",
        previewFramesBase64: ["ZmFrZS1qcGc="],
        tribe: "sweet",
      }),
    );
    expect(rejectedMedia.status).toBe(422);
    expect((await rejectedMedia.json()).message).toBe(JADAS_QUALITY_GATE_MESSAGE);
    expect(ctx.db!.removedPaths).toContain(nudePath);

    // Non-sexual swimwear & witty banter (>= 45) passes and receives 300s signed URL!
    const swimPath = `${profAId}/swimwear.jpg`;
    ctx.db!.storageFiles.set(swimPath, "ZmFrZS1qcGc=");
    const okSwim = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "photo",
        caption: "Beach swimwear recovery day — sweaty leg workout earned this meal!",
        mediaPath: swimPath,
        mimeType: "image/jpeg",
        previewFramesBase64: ["ZmFrZS1qcGc="],
        tribe: "sweet",
        city: "Austin",
        tags: ["workout", "swimwear"],
      }),
    );
    expect(okSwim.status).toBe(201);
    const okSwimJson = await okSwim.json();
    expect(okSwimJson.post.spectrumScore).toBe(52);
    expect(okSwimJson.post.mediaUrl).toContain("?ttl=300");
  });

  it("supports feed filtering/pagination and enforces recipe cloning dietary/Avoid safety", async () => {
    await setupAdultUsers();

    // User 2 publishes an under-$8 LA salty chicken rice recipe and a blocked salmon recipe
    ctx.activeUser = USER_2;
    const safeRecipeRes = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "recipe",
        caption: "My $6 LA grilled chicken rice bowl",
        tribe: "salty",
        city: "LA",
        tags: ["mealprep", "budget"],
        mealCostCents: 600,
        recipePayload: {
          title: "LA Chicken Rice Bowl",
          kcal: 540,
          proteinG: 46,
          carbsG: 58,
          fatG: 11,
          ingredients: [
            { name: "Chicken, breast, raw", grams: 170 },
            { name: "Rice, white, long-grain, cooked", grams: 180 },
          ],
          steps: ["Season chicken", "Grill and serve over rice"],
        },
      }),
    );
    expect(safeRecipeRes.status).toBe(201);
    const safePostId = (await safeRecipeRes.json()).post.id as string;

    const avoidSalmonRes = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "recipe",
        caption: "Salmon dinner bowl",
        tribe: "salty",
        city: "LA",
        tags: ["mealprep"],
        mealCostCents: 750,
        recipePayload: {
          title: "Salmon Bowl",
          ingredients: [{ name: "Salmon", grams: 160 }],
        },
      }),
    );
    const salmonPostId = (await avoidSalmonRes.json()).post.id as string;

    const allergenPbRes = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "recipe",
        caption: "Peanut shake",
        tribe: "sweet",
        recipePayload: {
          title: "Peanut Shake",
          ingredients: [{ name: "Peanut Butter", grams: 32 }],
        },
      }),
    );
    const pbPostId = (await allergenPbRes.json()).post.id as string;

    const unverifiedRes = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "recipe",
        caption: "Mystery shake",
        tribe: "sweet",
        recipePayload: {
          title: "Mystery Shake",
          ingredients: [{ name: "Mystery Unverified Powder", grams: 40 }],
        },
      }),
    );
    const unverifiedPostId = (await unverifiedRes.json()).post.id as string;

    // User 1 queries feed by circle & limit/cursor
    ctx.activeUser = USER_1;
    const feedPage1 = await feedRoute.GET(
      req("http://localhost/api/social/feed?filter=salty&circle=under-8-meals&city=Los%20Angeles&limit=1"),
    );
    expect(feedPage1.status).toBe(200);
    const f1 = await feedPage1.json();
    expect(f1.items).toHaveLength(1);
    expect(f1.nextCursor).toBeTruthy();

    const feedPage2 = await feedRoute.GET(
      req(`http://localhost/api/social/feed?filter=salty&circle=under-8-meals&city=Los%20Angeles&limit=1&cursor=${encodeURIComponent(f1.nextCursor)}`),
    );
    const f2 = await feedPage2.json();
    expect(f2.items).toHaveLength(1);
    expect(f2.items[0].id).not.toBe(f1.items[0].id);

    // Avoid, Allergen, and Unverified recipe clones MUST be rejected with 0 DB writes
    const rSalmon = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${salmonPostId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: salmonPostId }) },
    );
    expect(rSalmon.status).toBe(422);
    expect((await rSalmon.json()).error).toBe("recipe_policy_blocked");

    const rPeanut = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${pbPostId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: pbPostId }) },
    );
    expect(rPeanut.status).toBe(422);
    expect((await rPeanut.json()).error).toBe("recipe_policy_blocked");

    const rUnverified = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${unverifiedPostId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: unverifiedPostId }) },
    );
    expect(rUnverified.status).toBe(422);
    expect((await rUnverified.json()).error).toBe("recipe_unverified");
    expect(ctx.db!.tables["public.recipes"]).toHaveLength(0);

    // Safe admitted ingredients clone cleanly, compute macros from admitted foods (ignoring tampered author macros), and are idempotent
    const rSafe = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${safePostId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: safePostId }) },
    );
    expect(rSafe.status).toBe(200);
    const safeJson = await rSafe.json();
    expect(safeJson.cloned.ingredientCount).toBe(2);
    expect(ctx.db!.tables["public.recipes"]).toHaveLength(1);
    expect(ctx.db!.tables["public.recipe_revisions"]).toHaveLength(1);
    expect(ctx.db!.tables["public.recipe_items"]).toHaveLength(2);
    // Author claimed kcal: 540, proteinG: 46, carbsG: 58, fatG: 11; computed from admitted 170g chicken + 180g rice:
    expect(ctx.db!.tables["public.recipe_revisions"][0].nutrients_per_serving).toEqual({
      protein: 43.96,
      carbohydrate: 50.4,
      fat_total: 2.58,
      energy_kcal: 400.66,
    });

    // Idempotent second save returns same recipeId/revisionId without duplicating rows
    const rSafeRepeat = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${safePostId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: safePostId }) },
    );
    expect(rSafeRepeat.status).toBe(200);
    const repeatJson = await rSafeRepeat.json();
    expect(repeatJson.cloned.recipeId).toBe(safeJson.cloned.recipeId);
    expect(repeatJson.cloned.revisionId).toBe(safeJson.cloned.revisionId);
    expect(ctx.db!.tables["public.recipes"]).toHaveLength(1);
    expect(ctx.db!.tables["public.recipe_items"]).toHaveLength(2);

    // Missing grams, fuzzy swap, tampered macros, and failed recipe_items rollback
    ctx.activeUser = USER_2;
    const missingGramsPost = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "recipe",
        caption: "No grams recipe",
        tribe: "salty",
        recipePayload: {
          title: "No Grams Chicken",
          ingredients: [{ name: "Chicken, breast, raw" }],
        },
      }),
    );
    const missingGramsId = (await missingGramsPost.json()).post.id as string;

    const fuzzySwapPost = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "recipe",
        caption: "Fuzzy chicken name",
        tribe: "salty",
        recipePayload: {
          title: "Fuzzy Chicken",
          ingredients: [{ name: "Chicken", grams: 170 }],
        },
      }),
    );
    const fuzzySwapId = (await fuzzySwapPost.json()).post.id as string;

    const tamperedMacroPost = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "recipe",
        caption: "Tampered macro claims",
        tribe: "salty",
        recipePayload: {
          title: "Tampered Chicken Rice",
          kcal: 9999,
          proteinG: 999,
          carbsG: 999,
          fatG: 999,
          ingredients: [
            { name: "Chicken, breast, raw", grams: 100 },
            { name: "Rice, white, long-grain, cooked", grams: 100 },
          ],
        },
      }),
    );
    const tamperedId = (await tamperedMacroPost.json()).post.id as string;

    ctx.activeUser = USER_1;
    const rMissingGrams = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${missingGramsId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: missingGramsId }) },
    );
    expect(rMissingGrams.status).toBe(422);
    expect((await rMissingGrams.json()).error).toBe("recipe_unverified");

    const rFuzzy = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${fuzzySwapId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: fuzzySwapId }) },
    );
    expect(rFuzzy.status).toBe(422);
    expect((await rFuzzy.json()).error).toBe("recipe_unverified");

    // Failed recipe_items insert rolls back inserted recipes & recipe_revisions
    ctx.failNextRecipeItemsInsert = true;
    const rRollback = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${tamperedId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: tamperedId }) },
    );
    expect(rRollback.status).toBe(503);
    expect(ctx.db!.tables["public.recipes"]).toHaveLength(1);
    expect(ctx.db!.tables["public.recipe_revisions"]).toHaveLength(1);

    // Successful clone ignores tampered author macros completely
    const rTamperedOk = await interactRoute.POST(
      req(`http://localhost/api/social/posts/${tamperedId}/interact`, "POST", { action: "save_recipe" }),
      { params: Promise.resolve({ id: tamperedId }) },
    );
    expect(rTamperedOk.status).toBe(200);
    const tamperedJson = await rTamperedOk.json();
    const tamperedRev = ctx.db!.tables["public.recipe_revisions"].find(
      (r) => r.id === tamperedJson.cloned.revisionId,
    );
    expect(tamperedRev?.nutrients_per_serving).toEqual({
      protein: 25.7,
      carbohydrate: 28,
      fat_total: 1.5,
      energy_kcal: 228.3,
    });
  });

  it("paginates 110 synthetic posts across 4 pages via /api/social/feed with 0 repeats and rejects malformed cursors with 400", async () => {
    await setupAdultUsers();
    const authorIds: string[] = [];
    for (let a = 0; a < 15; a += 1) {
      const profileId = `88888888-0000-4000-8000-${String(a + 1).padStart(12, "0")}`;
      const authorUserId = `77777777-0000-4000-8000-${String(a + 1).padStart(12, "0")}`;
      authorIds.push(profileId);
      ctx.db!.tables["public.social_accounts"].push({
        user_id: authorUserId,
        public_profile_id: profileId,
        adult_verified: true,
        adult_birth_date: "1990-01-01",
        adult_verified_at: "2026-12-01T00:00:00Z",
        tribe: "salty",
        social_opted_in: true,
        updated_at: "2026-12-01T00:00:00Z",
      });
      ctx.db!.tables["social.profiles"].push({
        public_profile_id: profileId,
        user_id: authorUserId,
        handle: `feed_author_${a}`,
        display_name: `Feed Author ${a}`,
        bio: "Daily bowls",
        avatar_path: null,
        tribe: "salty",
        city: "Los Angeles",
        is_adult: true,
        is_active: true,
      });
    }
    const baseMs = Date.parse("2026-12-12T18:00:00.000Z");

    for (let i = 0; i < 110; i += 1) {
      ctx.db!.tables["social.posts"].push({
        id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
        author_profile_id: authorIds[i % authorIds.length],
        kind: "tip",
        caption: `Synthetic feed post ${i}`,
        media_path: null,
        poster_path: null,
        mime_type: null,
        duration_sec: null,
        tribe: "salty",
        city: "Los Angeles",
        tags: ["mealprep"],
        recipe_payload: null,
        meal_cost_cents: 600,
        status: "published",
        spectrum_score: 80,
        created_at: new Date(baseMs - i * 60_000).toISOString(),
      });
    }

    const seen = new Set<string>();
    let cursor: string | null = null;
    const counts: number[] = [];

    for (let page = 0; page < 4; page += 1) {
      const qs = cursor ? `limit=30&cursor=${encodeURIComponent(cursor)}` : "limit=30";
      const res = await feedRoute.GET(req(`http://localhost/api/social/feed?${qs}`));
      expect(res.status).toBe(200);
      const body = await res.json();
      counts.push(body.items.length);
      for (const item of body.items as { id: string }[]) {
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      if (page < 3) {
        expect(body.nextCursor).toBeTruthy();
        expect(String(body.nextCursor).length).toBeLessThanOrEqual(256);
        cursor = body.nextCursor as string;
      } else {
        expect(body.nextCursor).toBeNull();
      }
    }

    expect(counts).toEqual([30, 30, 30, 20]);
    expect(seen.size).toBe(110);

    // Malformed non-empty cursors MUST return 400 invalid_cursor
    for (const bad of ["not-a-cursor", "abc!@#", "a".repeat(300)]) {
      const badRes = await feedRoute.GET(
        req(`http://localhost/api/social/feed?cursor=${encodeURIComponent(bad)}`),
      );
      expect(badRes.status).toBe(400);
      expect((await badRes.json()).error).toBe("invalid_cursor");
    }
  });

  it("never deletes published media on post-insert hydration failure (WARN #5) and refreshes stale Flex Chips softly on GET /profile (WARN #12)", async () => {
    await setupAdultUsers();
    const profAId = String(ctx.db!.tables["social.profiles"][0].public_profile_id);
    const keepMedia = `${profAId}/committed-post.jpg`;
    ctx.db!.storageFiles.set(keepMedia, "ZmFrZS1qcGc=");
    ctx.failNextSocialProfileSelect = true;

    const res = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "photo",
        caption: "High protein berry oatmeal post",
        mediaPath: keepMedia,
        mimeType: "image/jpeg",
        previewFramesBase64: ["ZmFrZS1qcGc="],
        tribe: "sweet",
      }),
    );
    // The post is stored, so the reply says so: a 503 here made people publish it twice (JF-013t).
    expect(res.status).toBe(201);
    expect(ctx.db!.tables["social.posts"].some((p) => p.media_path === keepMedia)).toBe(true);
    expect(ctx.db!.removedPaths).not.toContain(keepMedia);
    expect(ctx.db!.storageFiles.has(keepMedia)).toBe(true);

    // WARN #12: enabled consent with stale as_of < today triggers soft recomputeFlexChips on GET /profile
    ctx.db!.tables["public.social_metric_consents"].push({
      user_id: USER_1,
      metric: "active_streak",
      enabled: true,
      consent_version: 1,
    });
    ctx.db!.tables["social.profile_badges"].push({
      public_profile_id: profAId,
      metric: "active_streak",
      label: "Active streak",
      display_value: "1-day active streak",
      window_label: "Current streak",
      as_of: "2026-12-10",
      consent_version: 1,
    });
    for (const [idx, day] of ["2026-12-10", "2026-12-11", "2026-12-12"].entries()) {
      ctx.db!.tables["public.log_entries"].push({
        id: `streak-${idx}`,
        user_id: USER_1,
        local_date: day,
        deleted_at: null,
      });
    }

    const meRes = await profileRoute.GET(req("http://localhost/api/social/profile"));
    expect(meRes.status).toBe(200);
    const meJson = await meRes.json();
    expect(meJson.badges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metric: "active_streak",
          displayValue: "3-day active streak",
          asOf: "2026-12-12",
        }),
      ]),
    );
  });

  it("returns newest 100 comments/messages chronologically with ?before cursor and fetches per-conversation DM previews (WARN #9, NIT #1)", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
    await setupAdultUsers();
    const profAId = String(ctx.db!.tables["social.profiles"][0].public_profile_id);
    const profBId = String(ctx.db!.tables["social.profiles"][1].public_profile_id);

    const pRes = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "tip",
        caption: "High protein berry oats",
        tribe: "sweet",
      }),
    );
    const postId = (await pRes.json()).post.id as string;

    const baseMs = Date.parse("2026-12-12T12:00:00.000Z");
    for (let i = 0; i < 105; i += 1) {
      ctx.db!.tables["social.comments"].push({
        id: `c-${String(i).padStart(3, "0")}`,
        post_id: postId,
        author_profile_id: profBId,
        body: `Comment ${i}`,
        spectrum_score: 80,
        status: "published",
        created_at: new Date(baseMs + i * 1000).toISOString(),
      });
    }

    const commentsRes = await commentsRoute.GET(
      req(`http://localhost/api/social/posts/${postId}/comments`),
      { params: Promise.resolve({ id: postId }) },
    );
    expect(commentsRes.status).toBe(200);
    const commentsJson = await commentsRes.json();
    expect(commentsJson.items).toHaveLength(100);
    expect(commentsJson.items[0].id).toBe("c-005");
    expect(commentsJson.items[99].id).toBe("c-104");

    const olderCommentsRes = await commentsRoute.GET(
      req(`http://localhost/api/social/posts/${postId}/comments?before=${encodeURIComponent(commentsJson.items[0].createdAt)}`),
      { params: Promise.resolve({ id: postId }) },
    );
    const olderCommentsJson = await olderCommentsRes.json();
    expect(olderCommentsJson.items).toHaveLength(5);
    expect(olderCommentsJson.items.map((c: { id: string }) => c.id)).toEqual([
      "c-000",
      "c-001",
      "c-002",
      "c-003",
      "c-004",
    ]);

    // Seed two conversations where conv-busy has 105 messages and conv-quiet has 1 older message
    const convBusy = "44444444-4444-4444-8444-444444444441";
    const convQuiet = "44444444-4444-4444-8444-444444444442";
    const user3 = "30000000-0000-4000-8000-000000000003";
    const profCId = "33333333-3333-4333-8333-333333333339";
    ctx.db!.tables["public.social_accounts"].push({
      user_id: user3,
      public_profile_id: profCId,
      adult_verified: true,
      adult_birth_date: "1991-01-01",
      adult_verified_at: "2026-12-01T00:00:00Z",
      tribe: "salty",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00Z",
    });
    ctx.db!.tables["social.profiles"].push({
      public_profile_id: profCId,
      user_id: user3,
      handle: "quiet_chef",
      display_name: "Quiet Chef",
      bio: "Soup prep",
      avatar_path: null,
      tribe: "salty",
      city: "Seattle",
      is_adult: true,
      is_active: true,
    });
    ctx.db!.tables["social.conversations"].push(
      { id: convBusy, updated_at: "2026-12-12T15:00:00.000Z" },
      { id: convQuiet, updated_at: "2026-12-12T11:00:00.000Z" },
    );
    ctx.db!.tables["social.conversation_members"].push(
      { conversation_id: convBusy, profile_id: profAId, last_read_at: null },
      { conversation_id: convBusy, profile_id: profBId, last_read_at: null },
      { conversation_id: convQuiet, profile_id: profAId, last_read_at: null },
      { conversation_id: convQuiet, profile_id: profCId, last_read_at: null },
    );
    for (let i = 0; i < 105; i += 1) {
      ctx.db!.tables["social.messages"].push({
        id: `m-${String(i).padStart(3, "0")}`,
        conversation_id: convBusy,
        sender_profile_id: profBId,
        body: `Msg ${i}`,
        shared_post_id: null,
        spectrum_score: 85,
        created_at: new Date(baseMs + i * 1000).toISOString(),
      });
    }
    ctx.db!.tables["social.messages"].push({
      id: "m-quiet-1",
      conversation_id: convQuiet,
      sender_profile_id: profCId,
      body: "Quiet thread preview",
      shared_post_id: null,
      spectrum_score: 88,
      created_at: "2026-12-12T11:00:00.000Z",
    });

    const convsRes = await messagesRoute.GET(req("http://localhost/api/social/messages"));
    const convsJson = await convsRes.json();
    expect(convsJson.conversations).toHaveLength(2);
    expect(convsJson.conversations.find((c: { conversationId: string }) => c.conversationId === convBusy)?.lastMessage?.id).toBe("m-104");
    expect(convsJson.conversations.find((c: { conversationId: string }) => c.conversationId === convQuiet)?.lastMessage?.id).toBe("m-quiet-1");

    const threadRes = await messagesRoute.GET(
      req(`http://localhost/api/social/messages?conversationId=${convBusy}`),
    );
    const threadJson = await threadRes.json();
    expect(threadJson.messages).toHaveLength(100);
    expect(threadJson.messages[0].id).toBe("m-005");
    expect(threadJson.messages[99].id).toBe("m-104");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("moderates comments with parentTopic and supports DMs + circles", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
    await setupAdultUsers();

    const pRes = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "tip",
        caption: "Protein oatmeal overnight tip with chia seeds",
        tribe: "sweet",
      }),
    );
    const postId = (await pRes.json()).post.id as string;

    // User 2 comments (<45 rejected, >=45 accepted)
    ctx.activeUser = USER_2;
    const badComment = await commentsRoute.POST(
      req(`http://localhost/api/social/posts/${postId}/comments`, "POST", { body: "toxic_slur garbage" }),
      { params: Promise.resolve({ id: postId }) },
    );
    expect(badComment.status).toBe(422);
    expect((await badComment.json()).message).toBe(JADAS_QUALITY_GATE_MESSAGE);
    expect(ctx.textModSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "comment",
        parentTopic: "Protein oatmeal overnight tip with chia seeds",
      }),
    );

    const goodComment = await commentsRoute.POST(
      req(`http://localhost/api/social/posts/${postId}/comments`, "POST", {
        body: "Adding cinnamon and Greek yogurt makes that overnight oatmeal taste amazing!",
      }),
      { params: Promise.resolve({ id: postId }) },
    );
    expect(goodComment.status).toBe(201);

    const listCommentsRes = await commentsRoute.GET(
      req(`http://localhost/api/social/posts/${postId}/comments`),
      { params: Promise.resolve({ id: postId }) },
    );
    expect((await listCommentsRes.json()).items).toHaveLength(1);

    // DMs (<45 rejected, >=45 accepted with sharedPostId once recipient opts in under 07b)
    const sweetProfile = ctx.db!.tables["social.profiles"].find((p) => p.handle === "sweet_chef");
    ctx.db!.tables["social.dm_preferences"] = [
      {
        profile_id: sweetProfile!.public_profile_id,
        allow_dms_from: "members",
        daily_cap: 20,
        cooldown_seconds: 30,
        updated_at: "2026-12-12T00:00:00Z",
      },
    ];
    const badDm = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", {
        recipientHandle: "sweet_chef",
        body: "free crypto spam message",
      }),
    );
    expect(badDm.status).toBe(422);

    const goodDm = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", {
        recipientHandle: "sweet_chef",
        body: "Loved your oatmeal tip — swapping notes for lunch!",
        sharedPostId: postId,
      }),
    );
    expect(goodDm.status).toBe(201);
    const convId = (await goodDm.json()).message.conversationId as string;

    ctx.activeUser = USER_1;
    const convsRes = await messagesRoute.GET(req("http://localhost/api/social/messages"));
    const convsJson = await convsRes.json();
    expect(convsJson.conversations).toHaveLength(1);
    expect(convsJson.conversations[0].peer.handle).toBe("salty_grill");
    expect(JSON.stringify(convsJson)).not.toContain(USER_2);

    const threadRes = await messagesRoute.GET(
      req(`http://localhost/api/social/messages?conversationId=${convId}`),
    );
    expect((await threadRes.json()).messages).toHaveLength(1);

    // Circle join/leave toggle
    const joinRes = await circlesRoute.POST(
      req("http://localhost/api/social/circles", "POST", { circleId: "under-8-meals", join: true }),
    );
    expect((await joinRes.json()).circle.joined).toBe(true);
    const leaveRes = await circlesRoute.POST(
      req("http://localhost/api/social/circles", "POST", { circleId: "under-8-meals", join: false }),
    );
    expect((await leaveRes.json()).circle.joined).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
