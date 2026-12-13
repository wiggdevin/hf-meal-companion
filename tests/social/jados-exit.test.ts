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
    if (f.kind === "lt" && !(String(v ?? "") < String(f.val))) return false;
  }
  return true;
}

function createExitMockDb() {
  const tables: Record<string, Row[]> = {
    "public.social_accounts": [],
    "public.social_metric_consents": [],
    "public.user_settings": [],
    "public.user_dietary_profiles": [],
    "public.constraint_profiles": [],
    "public.log_entries": [],
    "public.health_workouts": [],
    "public.weigh_ins": [],
    "public.user_price_quotes": [],
    "public.recipes": [],
    "public.recipe_revisions": [],
    "public.recipe_items": [],
    "public.food_membership_revisions": [],
    "social.profiles": [],
    "social.circles": [
      { id: "c-sugar", slug: "sugar", name: "Sugar", tribe: "sweet", city: null, description: "Sweet tribe" },
      { id: "c-salt", slug: "salt", name: "Salt", tribe: "salty", city: null, description: "Salty tribe" },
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

  const signedMediaPaths: string[] = [];
  const failOps = new Set<string>(); // e.g. "user:update:public.social_accounts", "admin:select:public.social_accounts"
  let adminSocialAccountsReads = 0;

  function makeClient(role: "user" | "admin") {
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
        if (role === "admin" && mode === "select" && key === "public.social_accounts") {
          adminSocialAccountsReads += 1;
        }
        if (failOps.has(`${role}:${mode}:${key}`) || failOps.has(`any:${mode}:${key}`)) {
          return { data: null, error: { message: `Injected failure for ${role}:${mode}:${key}` } };
        }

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
            if (!next.id && ["social.posts", "social.comments", "social.messages", "social.conversations"].includes(key)) {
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
        lt(col: string, val: unknown) { filters.push({ kind: "lt", col, val }); return builder; },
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
              return { data: { signedUrl: `https://signed.local/upload/${path}`, token: "tok" }, error: null };
            },
            async createSignedUrl(path: string, ttl: number) {
              signedMediaPaths.push(path);
              return { data: { signedUrl: `https://signed.local/read/${path}?ttl=${ttl}` }, error: null };
            },
          };
        },
      },
    };
  }

  return {
    tables,
    signedMediaPaths,
    failOps,
    get adminSocialAccountsReads() {
      return adminSocialAccountsReads;
    },
    resetCounters() {
      signedMediaPaths.length = 0;
      adminSocialAccountsReads = 0;
    },
    userClient: makeClient("user"),
    adminClient: makeClient("admin"),
  };
}

const USER_A = "10000000-0000-4000-8000-000000000501";
const PROF_A = "11000000-0000-4000-8000-000000000501";
const USER_B = "20000000-0000-4000-8000-000000000502";
const PROF_B = "22000000-0000-4000-8000-000000000502";
const USER_C = "30000000-0000-4000-8000-000000000503";
const PROF_C = "33000000-0000-4000-8000-000000000503";
const POST_A = "44000000-0000-4000-8000-000000000504";
const POST_B = "44000000-0000-4000-8000-000000000505";
const CONV_AB = "55000000-0000-4000-8000-000000000506";
const CONV_BC = "55000000-0000-4000-8000-000000000507";

const state = vi.hoisted(() => ({
  activeUser: "10000000-0000-4000-8000-000000000501",
  db: null as ReturnType<typeof createExitMockDb> | null,
  adminCalls: 0,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => ({ userId: state.activeUser, client: state.db!.userClient })),
  };
});

vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => {
    state.adminCalls += 1;
    return state.db!.adminClient;
  }),
}));

vi.mock("@/lib/social/moderation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation");
  return {
    ...actual,
    moderateSocialText: vi.fn(async () => ({
      passed: true,
      spectrumScore: 86,
      domainOk: true,
      visualOk: true,
      reasonCodes: ["supportive"],
    })),
  };
});

import * as profileRoute from "@/app/api/social/profile/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as uploadRoute from "@/app/api/social/media/upload-url/route";
import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as circlesRoute from "@/app/api/social/circles/route";
import * as handleRoute from "@/app/api/social/profiles/[handle]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import {
  cloneRecipeToUserDraft,
  hydrateProfiles,
  type SocialPostDbRow,
} from "@/lib/server/social-store";

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function seedCommunity() {
  const db = state.db!;
  db.tables["public.user_settings"].push(
    { user_id: USER_A, time_zone: "UTC", birth_year: 1991 },
    { user_id: USER_B, time_zone: "UTC", birth_year: 1990 },
    { user_id: USER_C, time_zone: "UTC", birth_year: 1989 },
  );
  db.tables["public.social_accounts"].push(
    {
      user_id: USER_A,
      public_profile_id: PROF_A,
      adult_verified: true,
      adult_birth_date: "1991-04-12",
      adult_verified_at: "2026-12-01T00:00:00Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00Z",
    },
    {
      user_id: USER_B,
      public_profile_id: PROF_B,
      adult_verified: true,
      adult_birth_date: "1990-06-15",
      adult_verified_at: "2026-12-01T00:00:00Z",
      tribe: "salty",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00Z",
    },
    {
      user_id: USER_C,
      public_profile_id: PROF_C,
      adult_verified: true,
      adult_birth_date: "1989-08-20",
      adult_verified_at: "2026-12-01T00:00:00Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00Z",
    },
  );
  db.tables["public.social_metric_consents"].push(
    {
      user_id: USER_A,
      metric: "active_streak",
      enabled: true,
      consent_version: 1,
      enabled_at: "2026-12-01T00:00:00Z",
      revoked_at: null,
      updated_at: "2026-12-01T00:00:00Z",
    },
    {
      user_id: USER_A,
      metric: "avg_meal_cost",
      enabled: true,
      consent_version: 1,
      enabled_at: "2026-12-01T00:00:00Z",
      revoked_at: null,
      updated_at: "2026-12-01T00:00:00Z",
    },
    {
      user_id: USER_A,
      metric: "weight_milestone",
      enabled: false,
      consent_version: 1,
      enabled_at: null,
      revoked_at: "2026-11-15T00:00:00Z",
      updated_at: "2026-11-15T00:00:00Z",
    },
  );
  db.tables["social.profiles"].push(
    {
      public_profile_id: PROF_A,
      user_id: USER_A,
      handle: "leaver_chef",
      display_name: "Leaver Chef",
      bio: "Berry oats",
      avatar_path: `${PROF_A}/avatar.jpg`,
      tribe: "sweet",
      city: "Austin",
      is_adult: true,
      is_active: true,
    },
    {
      public_profile_id: PROF_B,
      user_id: USER_B,
      handle: "viewer_chef",
      display_name: "Viewer Chef",
      bio: "Savory bowls",
      avatar_path: `${PROF_B}/avatar.jpg`,
      tribe: "salty",
      city: "Austin",
      is_adult: true,
      is_active: true,
    },
    {
      public_profile_id: PROF_C,
      user_id: USER_C,
      handle: "third_chef",
      display_name: "Third Chef",
      bio: "Fruit bowls",
      avatar_path: null,
      tribe: "sweet",
      city: "Austin",
      is_adult: true,
      is_active: true,
    },
  );
  db.tables["social.profile_badges"].push({
    public_profile_id: PROF_A,
    metric: "active_streak",
    label: "Active streak",
    display_value: "12-day active streak",
    window_label: "Current streak",
    as_of: "2026-12-12",
    consent_version: 1,
  });
  db.tables["social.circle_members"].push(
    { circle_id: "c-sugar", public_profile_id: PROF_A },
    { circle_id: "c-sugar", public_profile_id: PROF_B },
    { circle_id: "c-sugar", public_profile_id: PROF_C },
  );
  db.tables["social.follows"].push(
    { follower_profile_id: PROF_A, following_profile_id: PROF_B },
    { follower_profile_id: PROF_B, following_profile_id: PROF_A },
    { follower_profile_id: PROF_C, following_profile_id: PROF_B },
  );
  db.tables["social.posts"].push(
    {
      id: POST_A,
      author_profile_id: PROF_A,
      kind: "recipe",
      caption: "Leaver special cinnamon bowl",
      media_path: `${PROF_A}/bowl.jpg`,
      poster_path: `${PROF_A}/poster.jpg`,
      mime_type: "image/jpeg",
      duration_sec: null,
      tribe: "sweet",
      city: "Austin",
      tags: ["oats"],
      recipe_payload: {
        title: "Leaver Bowl",
        kcal: 420,
        proteinG: 35,
        carbsG: 48,
        fatG: 8,
        ingredients: [{ name: "Oats", grams: 80 }],
      },
      meal_cost_cents: 550,
      status: "published",
      spectrum_score: 90,
      created_at: "2026-12-12T12:00:00.000Z",
    },
    {
      id: POST_B,
      author_profile_id: PROF_B,
      kind: "tip",
      caption: "Viewer savory chicken prep",
      media_path: `${PROF_B}/prep.jpg`,
      poster_path: null,
      mime_type: "image/jpeg",
      duration_sec: null,
      tribe: "salty",
      city: "Austin",
      tags: ["prep"],
      recipe_payload: null,
      meal_cost_cents: 650,
      status: "published",
      spectrum_score: 88,
      created_at: "2026-12-12T11:00:00.000Z",
    },
  );
  db.tables["social.post_reactions"].push(
    { post_id: POST_B, viewer_profile_id: PROF_A, kind: "like" },
    { post_id: POST_B, viewer_profile_id: PROF_C, kind: "like" },
  );
  db.tables["social.comments"].push(
    {
      id: "66000000-0000-4000-8000-000000000511",
      post_id: POST_A,
      author_profile_id: PROF_B,
      body: "Comment on leaver post",
      spectrum_score: 85,
      status: "published",
      created_at: "2026-12-12T12:05:00.000Z",
    },
    {
      id: "66000000-0000-4000-8000-000000000512",
      post_id: POST_B,
      author_profile_id: PROF_A,
      body: "Leaver comment on peer post",
      spectrum_score: 85,
      status: "published",
      created_at: "2026-12-12T11:05:00.000Z",
    },
    {
      id: "66000000-0000-4000-8000-000000000513",
      post_id: POST_B,
      author_profile_id: PROF_C,
      body: "Third member comment on peer post",
      spectrum_score: 85,
      status: "published",
      created_at: "2026-12-12T11:06:00.000Z",
    },
  );
  db.tables["social.conversations"].push(
    { id: CONV_AB, updated_at: "2026-12-12T12:10:00.000Z" },
    { id: CONV_BC, updated_at: "2026-12-12T12:00:00.000Z" },
  );
  db.tables["social.conversation_members"].push(
    { conversation_id: CONV_AB, profile_id: PROF_A, last_read_at: null },
    { conversation_id: CONV_AB, profile_id: PROF_B, last_read_at: null },
    { conversation_id: CONV_BC, profile_id: PROF_B, last_read_at: null },
    { conversation_id: CONV_BC, profile_id: PROF_C, last_read_at: null },
  );
  db.tables["social.messages"].push(
    {
      id: "77000000-0000-4000-8000-000000000521",
      conversation_id: CONV_AB,
      sender_profile_id: PROF_A,
      body: "Private DM from leaver",
      shared_post_id: null,
      spectrum_score: 88,
      created_at: "2026-12-12T12:10:00.000Z",
    },
    {
      id: "77000000-0000-4000-8000-000000000522",
      conversation_id: CONV_BC,
      sender_profile_id: PROF_C,
      body: "Private DM from third member",
      shared_post_id: null,
      spectrum_score: 88,
      created_at: "2026-12-12T12:00:00.000Z",
    },
  );
}

describe("JF-013: community exit, revocation of consents, and visibility enforcement", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createExitMockDb();
    state.activeUser = USER_A;
    state.adminCalls = 0;
    seedCommunity();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("JF-013a: DELETE /api/social/profile opts out, revokes enabled consents, keeps content, and denies all 12 protected routes with 403", async () => {
    const delRes = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(delRes.status).toBe(200);
    expect(delRes.headers.get("cache-control")).toBe("no-store");
    expect(await delRes.json()).toEqual({
      ok: true,
      socialOptedIn: false,
      consents: {
        weight_milestone: false,
        avg_meal_cost: false,
        active_streak: false,
      },
    });
    expect(state.adminCalls).toBe(0);

    // social_accounts updated; consents revoked with revoked_at; already-off consent kept its revoked_at
    const acct = state.db!.tables["public.social_accounts"].find((r) => r.user_id === USER_A);
    expect(acct?.social_opted_in).toBe(false);
    const consents = state.db!.tables["public.social_metric_consents"].filter((r) => r.user_id === USER_A);
    for (const c of consents) {
      expect(c.enabled).toBe(false);
      expect(c.revoked_at).toBeTruthy();
    }
    expect(consents.find((c) => c.metric === "weight_milestone")?.revoked_at).toBe("2026-11-15T00:00:00Z");

    // Moderation flags and content are NOT deleted or modified
    const profA = state.db!.tables["social.profiles"].find((r) => r.user_id === USER_A);
    expect(profA).toMatchObject({ is_active: true, is_adult: true });
    expect(state.db!.tables["social.posts"].some((r) => r.id === POST_A)).toBe(true);

    // GET /api/social/profile still returns 200 status with socialOptedIn: false and no profile/badges
    const getRes = await profileRoute.GET(req("http://localhost/api/social/profile"));
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody).toMatchObject({
      socialOptedIn: false,
      hasProfile: false,
      profile: null,
      avatarUrl: null,
      badges: [],
      consents: {
        weight_milestone: false,
        avg_meal_cost: false,
        active_streak: false,
      },
    });

    // All 12 protected routes return 403 social_opt_in_required without loading adminClient
    const protectedCalls: Array<{ name: string; run: () => Promise<Response> }> = [
      { name: "GET /api/social/feed", run: () => feedRoute.GET(req("http://localhost/api/social/feed")) },
      { name: "GET /api/social/posts", run: () => postsRoute.GET(req("http://localhost/api/social/posts")) },
      {
        name: "POST /api/social/posts",
        run: () => postsRoute.POST(req("http://localhost/api/social/posts", "POST", { kind: "tip", caption: "Hi", tribe: "sweet" })),
      },
      {
        name: "POST /api/social/media/upload-url",
        run: () => uploadRoute.POST(req("http://localhost/api/social/media/upload-url", "POST", { mimeType: "image/jpeg", byteLength: 1024 })),
      },
      {
        name: "POST /api/social/posts/[id]/interact",
        run: () => interactRoute.POST(req(`http://localhost/api/social/posts/${POST_B}/interact`, "POST", { action: "like" }), { params: Promise.resolve({ id: POST_B }) }),
      },
      {
        name: "GET /api/social/posts/[id]/comments",
        run: () => commentsRoute.GET(req(`http://localhost/api/social/posts/${POST_B}/comments`), { params: Promise.resolve({ id: POST_B }) }),
      },
      {
        name: "POST /api/social/posts/[id]/comments",
        run: () => commentsRoute.POST(req(`http://localhost/api/social/posts/${POST_B}/comments`, "POST", { body: "Hi" }), { params: Promise.resolve({ id: POST_B }) }),
      },
      { name: "GET /api/social/messages", run: () => messagesRoute.GET(req("http://localhost/api/social/messages")) },
      {
        name: "POST /api/social/messages",
        run: () => messagesRoute.POST(req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "Hi" })),
      },
      { name: "GET /api/social/circles", run: () => circlesRoute.GET(req("http://localhost/api/social/circles")) },
      {
        name: "POST /api/social/circles",
        run: () => circlesRoute.POST(req("http://localhost/api/social/circles", "POST", { circleId: "sugar", join: false })),
      },
      {
        name: "GET /api/social/profiles/[handle]",
        run: () => handleRoute.GET(req("http://localhost/api/social/profiles/viewer_chef"), { params: Promise.resolve({ handle: "viewer_chef" }) }),
      },
    ];

    for (const { name, run } of protectedCalls) {
      const res = await run();
      expect(res.status, `${name} must return 403 after leave`).toBe(403);
      expect((await res.json()).error).toBe("social_opt_in_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it("JF-013b: DELETE /api/social/profile works for under-18, unverified, and suspended users without touching moderation flags", async () => {
    const db = state.db!;
    const cases: Array<{ label: string; setup: () => void; expectProfile: { is_active: boolean; is_adult: boolean } }> = [
      {
        label: "under-18",
        setup: () => {
          db.tables["public.user_settings"][0].birth_year = 2012;
          db.tables["public.user_dietary_profiles"].push({ user_id: USER_A, profile_id: "minor_under_18", source: "self_selected" });
          db.tables["public.social_accounts"][0].adult_birth_date = "2012-05-01";
          db.tables["public.social_accounts"][0].social_opted_in = true;
          db.tables["social.profiles"][0].is_adult = false;
          db.tables["social.profiles"][0].is_active = true;
        },
        expectProfile: { is_active: true, is_adult: false },
      },
      {
        label: "unverified",
        setup: () => {
          db.tables["public.social_accounts"][0].adult_verified = false;
          db.tables["public.social_accounts"][0].social_opted_in = true;
          db.tables["social.profiles"][0].is_adult = true;
          db.tables["social.profiles"][0].is_active = true;
        },
        expectProfile: { is_active: true, is_adult: true },
      },
      {
        label: "suspended",
        setup: () => {
          db.tables["public.social_accounts"][0].adult_verified = true;
          db.tables["public.social_accounts"][0].social_opted_in = true;
          db.tables["social.profiles"][0].is_active = false;
          db.tables["social.profiles"][0].is_adult = true;
        },
        expectProfile: { is_active: false, is_adult: true },
      },
    ];

    for (const c of cases) {
      db.tables["public.social_metric_consents"][0].enabled = true;
      db.tables["public.social_metric_consents"][0].revoked_at = null;
      c.setup();
      state.adminCalls = 0;

      const res = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
      expect(res.status, `${c.label} caller must be able to leave`).toBe(200);
      expect((await res.json()).socialOptedIn).toBe(false);
      expect(state.adminCalls).toBe(0);
      expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);
      expect(db.tables["public.social_metric_consents"][0].enabled).toBe(false);
      expect(db.tables["social.profiles"][0]).toMatchObject(c.expectProfile);
    }
  });

  it("JF-013c: DELETE is idempotent, succeeds with no account/consent rows without creating any, and shares PUT rate limit", async () => {
    const first = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(first.status).toBe(200);
    const firstRevokedAt = state.db!.tables["public.social_metric_consents"][0].revoked_at;

    vi.advanceTimersByTime(5_000);
    const second = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, socialOptedIn: false });
    expect(state.db!.tables["public.social_metric_consents"][0].revoked_at).toBe(firstRevokedAt);

    // Caller with no social_accounts or social_metric_consents row at all
    const NO_ROW_USER = "90000000-0000-4000-8000-000000000599";
    state.activeUser = NO_ROW_USER;
    const beforeAccts = state.db!.tables["public.social_accounts"].length;
    const beforeConsents = state.db!.tables["public.social_metric_consents"].length;
    const noRowRes = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(noRowRes.status).toBe(200);
    expect(await noRowRes.json()).toMatchObject({ ok: true, socialOptedIn: false });
    expect(state.db!.tables["public.social_accounts"]).toHaveLength(beforeAccts);
    expect(state.db!.tables["public.social_metric_consents"]).toHaveLength(beforeConsents);

    // Rate limit matches PUT (20 per 60s on social:profile:write:<userId>)
    for (let i = 1; i < 20; i += 1) {
      const ok = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
      expect(ok.status).toBe(200);
    }
    const limited = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(limited.status).toBe(429);
  });

  it("JF-013d: failed write returns 503, ends access first if consent write fails, and retry finishes the job", async () => {
    const db = state.db!;

    // 1. Account write fails -> 503, user still opted in and consents untouched
    db.failOps.add("user:update:public.social_accounts");
    const failAcct = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(failAcct.status).toBe(503);
    expect((await failAcct.json()).error).toBe("social_unavailable");
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(true);
    expect(db.tables["public.social_metric_consents"][0].enabled).toBe(true);
    db.failOps.delete("user:update:public.social_accounts");

    // 2. Account write succeeds, consent write fails -> 503, BUT access has ALREADY ended
    db.failOps.add("user:update:public.social_metric_consents");
    const failConsent = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(failConsent.status).toBe(503);
    expect((await failConsent.json()).error).toBe("social_unavailable");
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);
    expect(db.tables["public.social_metric_consents"][0].enabled).toBe(true);

    // Access already ended immediately even before retry
    const feedWhileHalfDone = await feedRoute.GET(req("http://localhost/api/social/feed"));
    expect(feedWhileHalfDone.status).toBe(403);
    expect((await feedWhileHalfDone.json()).error).toBe("social_opt_in_required");

    // 3. Retry succeeds and finishes revoking consents
    db.failOps.delete("user:update:public.social_metric_consents");
    const retryRes = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(retryRes.status).toBe(200);
    expect((await retryRes.json()).socialOptedIn).toBe(false);
    expect(db.tables["public.social_metric_consents"][0].enabled).toBe(false);
    expect(db.tables["public.social_metric_consents"][0].revoked_at).toBeTruthy();
  });

  it("JF-013e: suspension (is_active=false) and is_adult=false survive leave and attempted return via PUT", async () => {
    const db = state.db!;
    db.tables["social.profiles"][0].is_active = false;

    const delRes = await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"));
    expect(delRes.status).toBe(200);
    expect(db.tables["social.profiles"][0].is_active).toBe(false);
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);

    const putRes = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "leaver_chef",
        displayName: "Leaver Chef",
        bio: "Trying to return",
        tribe: "sweet",
        birthDate: "1991-04-12",
      }),
    );
    expect(putRes.status).toBe(403);
    expect((await putRes.json()).error).toBe("social_profile_inactive");
    expect(db.tables["social.profiles"][0].is_active).toBe(false);
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);

    // Same for is_adult=false moderation flag
    db.tables["social.profiles"][0].is_active = true;
    db.tables["social.profiles"][0].is_adult = false;
    const putAdultRes = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "leaver_chef",
        displayName: "Leaver Chef",
        bio: "Trying to return",
        tribe: "sweet",
        birthDate: "1991-04-12",
      }),
    );
    expect(putAdultRes.status).toBe(403);
    expect((await putAdultRes.json()).error).toBe("adult_required");
    expect(db.tables["social.profiles"][0].is_adult).toBe(false);
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);
  });

  it("JF-013f: once A leaves (or has no social_accounts row), B stops seeing A on EVERY read path and zero media URLs are signed for A", async () => {
    const db = state.db!;

    // Sanity before A leaves: B sees A across feed, handle, comments, DMs, circles
    state.activeUser = USER_B;
    const beforeFeed = await (await feedRoute.GET(req("http://localhost/api/social/feed"))).json();
    expect(beforeFeed.items.map((p: { id: string }) => p.id)).toContain(POST_A);
    const beforeCircles = await (await circlesRoute.GET(req("http://localhost/api/social/circles"))).json();
    expect(beforeCircles.circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(3);

    // A leaves
    state.activeUser = USER_A;
    expect((await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"))).status).toBe(200);

    // Now check EVERY read path as B
    state.activeUser = USER_B;
    db.resetCounters();

    // 1. Feed (uses one batched service-client query to public.social_accounts)
    db.resetCounters();
    const feedRes = await feedRoute.GET(req("http://localhost/api/social/feed"));
    expect(feedRes.status).toBe(200);
    expect(db.adminSocialAccountsReads).toBe(1);
    const feedBody = await feedRes.json();
    expect(feedBody.items.map((p: { id: string }) => p.id)).toEqual([POST_B]);
    expect(feedBody.items[0].commentCount).toBe(1); // only C's comment, not A's
    expect(feedBody.items[0].likeCount).toBe(1); // only C's like, not A's
    expect(feedBody.items[0].author.followerCount).toBe(1); // only C, not A
    expect(feedBody.items[0].author.followingCount).toBe(0); // B follows A who is out

    // 2. Posts list (unfiltered and ?authorHandle=leaver_chef)
    db.resetCounters();
    const postsRes = await postsRoute.GET(req("http://localhost/api/social/posts"));
    expect(postsRes.status).toBe(200);
    expect(db.adminSocialAccountsReads).toBe(1);
    const postsBody = await postsRes.json();
    expect(postsBody.items.map((p: { id: string }) => p.id)).toEqual([POST_B]);
    const byHandlePostsRes = await postsRoute.GET(req("http://localhost/api/social/posts?authorHandle=leaver_chef"));
    expect(byHandlePostsRes.status).toBe(200);
    expect((await byHandlePostsRes.json()).items).toEqual([]);

    // 3. Profile by handle
    const handleRes = await handleRoute.GET(
      req("http://localhost/api/social/profiles/leaver_chef"),
      { params: Promise.resolve({ handle: "leaver_chef" }) },
    );
    expect(handleRes.status).toBe(404);
    expect((await handleRes.json()).error).toBe("profile_not_found");

    // 4. hydrateProfiles directly (also verify missing social_accounts row counts as out)
    const hydrated = await hydrateProfiles(db.adminClient as never, [PROF_A, PROF_B], PROF_B);
    expect(hydrated.has(PROF_A)).toBe(false);
    expect(hydrated.get(PROF_B)?.followerCount).toBe(1);
    expect(hydrated.get(PROF_B)?.followingCount).toBe(0);

    // 5. Comments on A's post -> 404; comments on B's post -> A's comment hidden, C's kept
    const commentsOnARes = await commentsRoute.GET(
      req(`http://localhost/api/social/posts/${POST_A}/comments`),
      { params: Promise.resolve({ id: POST_A }) },
    );
    expect(commentsOnARes.status).toBe(404);
    const commentsOnBRes = await commentsRoute.GET(
      req(`http://localhost/api/social/posts/${POST_B}/comments`),
      { params: Promise.resolve({ id: POST_B }) },
    );
    expect(commentsOnBRes.status).toBe(200);
    const commentsOnB = await commentsOnBRes.json();
    expect(commentsOnB.items).toHaveLength(1);
    expect(commentsOnB.items[0].body).toBe("Third member comment on peer post");

    // 6. Creating comment on A's post -> 404
    const createCommentRes = await commentsRoute.POST(
      req(`http://localhost/api/social/posts/${POST_A}/comments`, "POST", { body: "Hello?" }),
      { params: Promise.resolve({ id: POST_A }) },
    );
    expect(createCommentRes.status).toBe(404);

    // 7. Interacting with A's post (like, save_recipe, follow, block) -> 404
    for (const action of ["like", "save_recipe", "follow", "block"] as const) {
      const iRes = await interactRoute.POST(
        req(`http://localhost/api/social/posts/${POST_A}/interact`, "POST", { action }),
        { params: Promise.resolve({ id: POST_A }) },
      );
      expect(iRes.status, `interact ${action} on opted-out post must be 404`).toBe(404);
    }

    // 8. cloneRecipeToUserDraft directly on A's recipe post -> throws 404
    const postARow = db.tables["social.posts"].find((r) => r.id === POST_A) as unknown as SocialPostDbRow;
    await expect(
      cloneRecipeToUserDraft(db.adminClient as never, USER_B, postARow, db.userClient as never),
    ).rejects.toMatchObject({ status: 404, code: "post_not_found" });

    // 9. Conversations list omits CONV_AB and keeps CONV_BC
    const convsRes = await messagesRoute.GET(req("http://localhost/api/social/messages"));
    expect(convsRes.status).toBe(200);
    const convsBody = await convsRes.json();
    expect(convsBody.conversations.map((c: { conversationId: string }) => c.conversationId)).toEqual([CONV_BC]);
    expect(JSON.stringify(convsBody)).not.toContain("Private DM from leaver");

    // 10. Conversation messages for CONV_AB -> 404 and hides messages
    const msgsRes = await messagesRoute.GET(req(`http://localhost/api/social/messages?conversationId=${CONV_AB}`));
    expect(msgsRes.status).toBe(404);
    expect(JSON.stringify(await msgsRes.json())).not.toContain("Private DM from leaver");

    // 11. Send DM to A by conversationId, recipientProfileId, recipientHandle, or sharing A's post -> 404
    for (const payload of [
      { conversationId: CONV_AB, body: "Ping" },
      { recipientProfileId: PROF_A, body: "Ping" },
      { recipientHandle: "leaver_chef", body: "Ping" },
      { recipientProfileId: PROF_C, body: "Check this out", sharedPostId: POST_A },
    ]) {
      const dmRes = await messagesRoute.POST(req("http://localhost/api/social/messages", "POST", payload));
      expect(dmRes.status).toBe(404);
    }

    // 12. Circle member counts exclude A (3 -> 2) on both GET and POST
    const circlesRes = await circlesRoute.GET(req("http://localhost/api/social/circles"));
    expect(circlesRes.status).toBe(200);
    const circlesBody = await circlesRes.json();
    expect(circlesBody.circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(2);

    const toggleCircleRes = await circlesRoute.POST(
      req("http://localhost/api/social/circles", "POST", { circleId: "sugar", join: true }),
    );
    expect(toggleCircleRes.status).toBe(200);
    expect((await toggleCircleRes.json()).circle.memberCount).toBe(2);

    // 13. Zero signed media URLs generated for A across ALL of the above calls
    expect(db.signedMediaPaths.filter((p) => p.startsWith(`${PROF_A}/`))).toEqual([]);

    // 14. Missing social_accounts row for C ALSO counts as out
    db.tables["public.social_accounts"] = db.tables["public.social_accounts"].filter((r) => r.user_id !== USER_C);
    const missingRowHandle = await handleRoute.GET(
      req("http://localhost/api/social/profiles/third_chef"),
      { params: Promise.resolve({ handle: "third_chef" }) },
    );
    expect(missingRowHandle.status).toBe(404);
    const missingRowHydrated = await hydrateProfiles(db.adminClient as never, [PROF_C], PROF_B);
    expect(missingRowHydrated.size).toBe(0);
  });

  it("JF-013g: opt-in read failure on service client fails closed and hides content across read paths with zero signed media URLs", async () => {
    const db = state.db!;
    state.activeUser = USER_B;
    db.resetCounters();
    db.failOps.add("admin:select:public.social_accounts");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const feedRes = await feedRoute.GET(req("http://localhost/api/social/feed"));
      expect(feedRes.status).toBe(200);
      expect(await feedRes.json()).toEqual({ items: [], nextCursor: null, totalEligible: 0 });

      const postsRes = await postsRoute.GET(req("http://localhost/api/social/posts"));
      expect(postsRes.status).toBe(200);
      expect((await postsRes.json()).items).toEqual([]);

      const handleRes = await handleRoute.GET(
        req("http://localhost/api/social/profiles/leaver_chef"),
        { params: Promise.resolve({ handle: "leaver_chef" }) },
      );
      expect(handleRes.status).toBe(404);

      const commentsRes = await commentsRoute.GET(
        req(`http://localhost/api/social/posts/${POST_A}/comments`),
        { params: Promise.resolve({ id: POST_A }) },
      );
      expect(commentsRes.status).toBe(404);

      const convsRes = await messagesRoute.GET(req("http://localhost/api/social/messages"));
      expect(convsRes.status).toBe(200);
      expect((await convsRes.json()).conversations).toEqual([]);

      const msgsRes = await messagesRoute.GET(req(`http://localhost/api/social/messages?conversationId=${CONV_AB}`));
      expect(msgsRes.status).toBe(404);

      const dmRes = await messagesRoute.POST(
        req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_A, body: "Hi" }),
      );
      expect(dmRes.status).toBe(404);

      const interactRes = await interactRoute.POST(
        req(`http://localhost/api/social/posts/${POST_A}/interact`, "POST", { action: "like" }),
        { params: Promise.resolve({ id: POST_A }) },
      );
      expect(interactRes.status).toBe(404);

      const circlesRes = await circlesRoute.GET(req("http://localhost/api/social/circles"));
      expect(circlesRes.status).toBe(200);
      const sugar = (await circlesRes.json()).circles.find((c: { slug: string }) => c.slug === "sugar");
      expect(sugar.memberCount).toBe(0);

      expect(db.signedMediaPaths).toEqual([]);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("JF-013h: feed and post paging continue past fully hidden pages (including >2000 hidden scan cap) with usable cursors", async () => {
    const db = state.db!;
    // Opt A out
    db.tables["public.social_accounts"][0].social_opted_in = false;
    db.tables["social.posts"] = [];

    const baseMs = Date.parse("2026-12-12T18:00:00.000Z");

    // Seed 2005 newest posts from opted-out A (exceeding the 2000-row per-request scan cap),
    // followed by 8 older posts from opted-in B and C (4 each).
    for (let i = 0; i < 2005; i += 1) {
      db.tables["social.posts"].push({
        id: `a0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
        author_profile_id: PROF_A,
        kind: "tip",
        caption: `Hidden leaver post ${i}`,
        media_path: `${PROF_A}/hidden-${i}.jpg`,
        poster_path: null,
        mime_type: "image/jpeg",
        duration_sec: null,
        tribe: "sweet",
        city: "Austin",
        tags: ["oats"],
        recipe_payload: null,
        meal_cost_cents: 500,
        status: "published",
        spectrum_score: 85,
        created_at: new Date(baseMs - i * 1000).toISOString(),
      });
    }
    const visibleIds: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const id = `b0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      visibleIds.push(id);
      db.tables["social.posts"].push({
        id,
        author_profile_id: i % 2 === 0 ? PROF_B : PROF_C,
        kind: "tip",
        caption: `Visible post ${i}`,
        media_path: null,
        poster_path: null,
        mime_type: null,
        duration_sec: null,
        tribe: "salty",
        city: "Austin",
        tags: ["prep"],
        recipe_payload: null,
        meal_cost_cents: 600,
        status: "published",
        spectrum_score: 85,
        created_at: new Date(baseMs - (2010 + i) * 1000).toISOString(),
      });
    }

    state.activeUser = USER_B;
    db.resetCounters();

    // Page 1 hits the 2000-row scan cap where every scanned row is hidden -> must still hand back a usable cursor
    const page1Res = await feedRoute.GET(req("http://localhost/api/social/feed?limit=4"));
    expect(page1Res.status).toBe(200);
    const page1 = await page1Res.json();
    expect(page1.items).toEqual([]);
    expect(page1.nextCursor).toBeTruthy();

    // Follow cursors until null; must recover all 8 visible posts with 0 duplicates and 0 hidden posts
    const collected: string[] = [];
    let cursor: string | null = page1.nextCursor as string;
    let safety = 0;
    while (cursor && safety < 10) {
      safety += 1;
      const res = await feedRoute.GET(
        req(`http://localhost/api/social/feed?limit=4&cursor=${encodeURIComponent(cursor)}`),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      for (const item of body.items as { id: string; author: { publicProfileId: string } }[]) {
        expect(item.author.publicProfileId).not.toBe(PROF_A);
        expect(collected).not.toContain(item.id);
        collected.push(item.id);
      }
      cursor = body.nextCursor as string | null;
    }

    expect(cursor).toBeNull();
    expect(collected.sort()).toEqual([...visibleIds].sort());
    expect(db.signedMediaPaths.filter((p) => p.startsWith(`${PROF_A}/`))).toEqual([]);

    // Also verify GET /api/social/posts skips past hidden newest rows (15 hidden + 8 visible)
    db.tables["social.posts"] = [
      ...db.tables["social.posts"].slice(0, 15),
      ...db.tables["social.posts"].slice(2005),
    ];
    const postsListRes = await postsRoute.GET(req("http://localhost/api/social/posts?limit=5"));
    expect(postsListRes.status).toBe(200);
    const postsList = await postsListRes.json();
    expect(postsList.items).toHaveLength(5);
    for (const item of postsList.items as { author: { publicProfileId: string } }[]) {
      expect(item.author.publicProfileId).not.toBe(PROF_A);
    }
  });

  it("JF-013i: returning via PUT shows profile and posts again with consents staying OFF and badges cleared", async () => {
    const db = state.db!;

    // 1. A leaves
    state.activeUser = USER_A;
    expect((await profileRoute.DELETE(req("http://localhost/api/social/profile", "DELETE"))).status).toBe(200);

    // 2. A returns via PUT without re-enabling consents
    const returnRes = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "leaver_chef",
        displayName: "Leaver Chef",
        bio: "Back with berry oats",
        tribe: "sweet",
        city: "Austin",
        birthDate: "1991-04-12",
      }),
    );
    expect(returnRes.status).toBe(200);
    const returnBody = await returnRes.json();
    expect(returnBody).toMatchObject({
      adultVerified: true,
      hasProfile: true,
      socialOptedIn: true,
      consents: {
        weight_milestone: false,
        avg_meal_cost: false,
        active_streak: false,
      },
      badges: [],
    });
    expect(db.tables["social.profile_badges"].filter((b) => b.public_profile_id === PROF_A)).toEqual([]);

    // 3. B sees A's profile, posts, media URL, comments, conversations, and circle count again (with 0 badges)
    state.activeUser = USER_B;
    const handleRes = await handleRoute.GET(
      req("http://localhost/api/social/profiles/leaver_chef"),
      { params: Promise.resolve({ handle: "leaver_chef" }) },
    );
    expect(handleRes.status).toBe(200);
    const handleBody = await handleRes.json();
    expect(handleBody.profile.handle).toBe("leaver_chef");
    expect(handleBody.profile.badges).toEqual([]);
    expect(handleBody.posts.map((p: { id: string }) => p.id)).toEqual([POST_A]);
    expect(handleBody.posts[0].mediaUrl).toContain(`${PROF_A}/bowl.jpg`);

    const circlesRes = await circlesRoute.GET(req("http://localhost/api/social/circles"));
    expect((await circlesRes.json()).circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(3);
  });
});
