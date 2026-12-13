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

function createWithdrawMockDb() {
  const tables: Record<string, Row[]> = {
    "public.social_accounts": [],
    "public.social_metric_consents": [],
    "public.user_settings": [],
    "public.user_dietary_profiles": [],
    "public.constraint_profiles": [],
    "public.recipes": [],
    "public.recipe_revisions": [],
    "public.recipe_items": [],
    "public.food_membership_revisions": [],
    "social.profiles": [],
    "social.circles": [
      { id: "c-sugar", slug: "sugar", name: "Sugar", tribe: "sweet", city: null, description: "Sweet tribe" },
      { id: "c-salt", slug: "salt", name: "Salt", tribe: "salty", city: null, description: "Salty tribe" },
      { id: "c-under8", slug: "under-8-meals", name: "Under $8 Meals", tribe: null, city: null, description: "Budget meals" },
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
  const removedMediaPaths: string[] = [];
  const failOps = new Set<string>();
  const postUpdateCalls: { filters: Filter[]; patch: Row; matched: number }[] = [];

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
          if (key === "social.posts") {
            postUpdateCalls.push({ filters: [...filters], patch: { ...patch }, matched: outRows.length });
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
            async createSignedUrl(path: string, ttl: number) {
              signedMediaPaths.push(path);
              return { data: { signedUrl: `https://signed.local/read/${path}?ttl=${ttl}` }, error: null };
            },
            async remove(paths: string[]) {
              removedMediaPaths.push(...paths);
              return { data: [], error: null };
            },
          };
        },
      },
    };
  }

  return {
    tables,
    signedMediaPaths,
    removedMediaPaths,
    failOps,
    postUpdateCalls,
    resetSigned() {
      signedMediaPaths.length = 0;
    },
    userClient: makeClient("user"),
    adminClient: makeClient("admin"),
  };
}

const USER_A = "10000000-0000-4000-8000-000000000701";
const PROF_A = "11000000-0000-4000-8000-000000000701";
const USER_B = "20000000-0000-4000-8000-000000000702";
const PROF_B = "22000000-0000-4000-8000-000000000702";
const USER_NO_PROFILE = "30000000-0000-4000-8000-000000000703";

const POST_A1 = "44000000-0000-4000-8000-000000000701";
const POST_A2 = "44000000-0000-4000-8000-000000000702";
const POST_A_PENDING = "44000000-0000-4000-8000-000000000703";
const POST_A_REJECTED = "44000000-0000-4000-8000-000000000704";
const POST_A_MOD_REMOVED = "44000000-0000-4000-8000-000000000705";
const POST_B1 = "44000000-0000-4000-8000-000000000706";
const POST_UNKNOWN = "44000000-0000-4000-8000-000000000799";
const CONV_AB = "55000000-0000-4000-8000-000000000701";
const SAVED_RECIPE_ID = "66000000-0000-4000-8000-000000000701";

const state = vi.hoisted(() => ({
  authMode: "active" as "active" | "unauth" | "mismatch",
  activeUser: "10000000-0000-4000-8000-000000000701",
  db: null as ReturnType<typeof createWithdrawMockDb> | null,
  adminCalls: 0,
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
      return { userId: state.activeUser, client: state.db!.userClient };
    }),
  };
});

vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => {
    state.adminCalls += 1;
    return state.db!.adminClient;
  }),
}));

import * as postByIdRoute from "@/app/api/social/posts/[id]/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as handleRoute from "@/app/api/social/profiles/[handle]/route";
import * as circlesRoute from "@/app/api/social/circles/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { cloneRecipeToUserDraft, type SocialPostDbRow } from "@/lib/server/social-store";

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function seedFixture() {
  const db = state.db!;
  db.tables["public.user_settings"].push(
    { user_id: USER_A, time_zone: "UTC", birth_year: 1991 },
    { user_id: USER_B, time_zone: "UTC", birth_year: 1990 },
  );
  db.tables["public.social_accounts"].push(
    {
      user_id: USER_A,
      public_profile_id: PROF_A,
      adult_verified: true,
      adult_birth_date: "1991-04-12",
      adult_verified_at: "2026-12-01T00:00:00.000Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00.000Z",
    },
    {
      user_id: USER_B,
      public_profile_id: PROF_B,
      adult_verified: true,
      adult_birth_date: "1990-06-18",
      adult_verified_at: "2026-12-01T00:00:00.000Z",
      tribe: "salty",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00.000Z",
    },
  );
  db.tables["social.profiles"].push(
    {
      public_profile_id: PROF_A,
      user_id: USER_A,
      handle: "author_alpha",
      display_name: "Author Alpha",
      bio: "Oats and protein bowls",
      avatar_path: null,
      tribe: "sweet",
      city: "Los Angeles",
      is_adult: true,
      is_active: true,
    },
    {
      public_profile_id: PROF_B,
      user_id: USER_B,
      handle: "peer_beta",
      display_name: "Peer Beta",
      bio: "Savory meal prep",
      avatar_path: null,
      tribe: "salty",
      city: "Los Angeles",
      is_adult: true,
      is_active: true,
    },
  );
  db.tables["social.circle_members"].push(
    { circle_id: "c-sugar", public_profile_id: PROF_A },
    { circle_id: "c-sugar", public_profile_id: PROF_B },
    { circle_id: "c-under8", public_profile_id: PROF_A },
  );
  db.tables["social.posts"].push(
    {
      id: POST_A1,
      author_profile_id: PROF_A,
      kind: "recipe",
      caption: "Withdrawable cinnamon oats under $6",
      media_path: `${PROF_A}/oats-photo.jpg`,
      poster_path: `${PROF_A}/oats-poster.jpg`,
      mime_type: "image/jpeg",
      duration_sec: null,
      tribe: "sweet",
      city: "Los Angeles",
      tags: ["oats", "budget"],
      recipe_payload: {
        title: "Cinnamon Oats",
        kcal: 380,
        proteinG: 32,
        carbsG: 45,
        fatG: 7,
        ingredients: [{ name: "Oats, rolled", grams: 60 }],
      },
      meal_cost_cents: 550,
      status: "published",
      spectrum_score: 90,
      created_at: "2026-12-12T12:00:00.000Z",
      updated_at: "2026-12-12T12:00:00.000Z",
    },
    {
      id: POST_A2,
      author_profile_id: PROF_A,
      kind: "tip",
      caption: "Second live post from Alpha",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "sweet",
      city: "Los Angeles",
      tags: ["tips"],
      recipe_payload: null,
      meal_cost_cents: 600,
      status: "published",
      spectrum_score: 88,
      created_at: "2026-12-12T11:00:00.000Z",
      updated_at: "2026-12-12T11:00:00.000Z",
    },
    {
      id: POST_A_PENDING,
      author_profile_id: PROF_A,
      kind: "tip",
      caption: "Pending review draft from Alpha",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "sweet",
      city: "Los Angeles",
      tags: [],
      recipe_payload: null,
      meal_cost_cents: null,
      status: "pending_review",
      spectrum_score: 70,
      created_at: "2026-12-12T10:30:00.000Z",
      updated_at: "2026-12-12T10:30:00.000Z",
    },
    {
      id: POST_A_REJECTED,
      author_profile_id: PROF_A,
      kind: "tip",
      caption: "Moderator rejected post",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "sweet",
      city: "Los Angeles",
      tags: [],
      recipe_payload: null,
      meal_cost_cents: null,
      status: "rejected",
      spectrum_score: 20,
      created_at: "2026-12-12T09:00:00.000Z",
      updated_at: "2026-12-12T09:05:00.000Z",
    },
    {
      id: POST_A_MOD_REMOVED,
      author_profile_id: PROF_A,
      kind: "tip",
      caption: "Moderator removed post",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "sweet",
      city: "Los Angeles",
      tags: [],
      recipe_payload: null,
      meal_cost_cents: null,
      status: "removed",
      spectrum_score: 30,
      created_at: "2026-12-12T08:00:00.000Z",
      updated_at: "2026-12-12T08:15:00.000Z",
    },
    {
      id: POST_B1,
      author_profile_id: PROF_B,
      kind: "tip",
      caption: "Peer Beta savory rice bowl",
      media_path: `${PROF_B}/bowl.jpg`,
      poster_path: null,
      mime_type: "image/jpeg",
      duration_sec: null,
      tribe: "salty",
      city: "Los Angeles",
      tags: ["savory"],
      recipe_payload: null,
      meal_cost_cents: 700,
      status: "published",
      spectrum_score: 86,
      created_at: "2026-12-12T10:00:00.000Z",
      updated_at: "2026-12-12T10:00:00.000Z",
    },
  );
  db.tables["social.comments"].push({
    id: "77000000-0000-4000-8000-000000000701",
    post_id: POST_A1,
    author_profile_id: PROF_B,
    body: "Looks delicious!",
    spectrum_score: 90,
    status: "published",
    created_at: "2026-12-12T12:05:00.000Z",
  });
  db.tables["social.post_reactions"].push(
    { post_id: POST_A1, viewer_profile_id: PROF_B, kind: "save_recipe" },
    { post_id: POST_A1, viewer_profile_id: PROF_B, kind: "like" },
  );
  // Pre-existing saved recipe cloned by Beta into their own recipes table
  db.tables["public.recipes"].push({
    id: SAVED_RECIPE_ID,
    user_id: USER_B,
    name: "Cinnamon Oats",
    rev: 1,
    deleted_at: null,
  });
  db.tables["social.conversations"].push({
    id: CONV_AB,
    updated_at: "2026-12-12T12:15:00.000Z",
  });
  db.tables["social.conversation_members"].push(
    { conversation_id: CONV_AB, profile_id: PROF_A, last_read_at: null },
    { conversation_id: CONV_AB, profile_id: PROF_B, last_read_at: null },
  );
  db.tables["social.messages"].push(
    {
      id: "88000000-0000-4000-8000-000000000701",
      conversation_id: CONV_AB,
      sender_profile_id: PROF_B,
      body: "Here is Beta's bowl",
      shared_post_id: POST_B1,
      spectrum_score: 90,
      created_at: "2026-12-12T12:10:00.000Z",
    },
    {
      id: "88000000-0000-4000-8000-000000000702",
      conversation_id: CONV_AB,
      sender_profile_id: PROF_A,
      body: "Try my oats recipe",
      shared_post_id: POST_A1,
      spectrum_score: 90,
      created_at: "2026-12-12T12:15:00.000Z",
    },
  );
}

describe("DELETE /api/social/posts/[id] — withdraw own post", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T10:00:00.000Z"));
    resetRateLimits();
    state.authMode = "active";
    state.activeUser = USER_A;
    state.adminCalls = 0;
    state.db = createWithdrawMockDb();
    seedFixture();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("enforces requireUser (401/409), rate limit (429), and UUID validation (400) before touching adminClient", async () => {
    state.authMode = "unauth";
    const unauth = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("cache-control")).toBe("no-store");
    expect(state.adminCalls).toBe(0);

    state.authMode = "mismatch";
    const mismatch = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(mismatch.status).toBe(409);
    expect(mismatch.headers.get("cache-control")).toBe("no-store");
    expect(state.adminCalls).toBe(0);

    state.authMode = "active";
    const badId = await postByIdRoute.DELETE(
      req("http://localhost/api/social/posts/not-a-uuid", "DELETE"),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );
    expect(badId.status).toBe(400);
    expect(badId.headers.get("cache-control")).toBe("no-store");
    expect(state.adminCalls).toBe(0);

    // Rate limit: 20 per 60s (shared posts write bucket)
    resetRateLimits();
    for (let i = 0; i < 20; i += 1) {
      const ok = await postByIdRoute.DELETE(
        req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE"),
        { params: Promise.resolve({ id: POST_A1 }) },
      );
      expect(ok.status).toBe(200);
    }
    const limited = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("cache-control")).toBe("no-store");
  });

  it("lets owner withdraw published and pending_review posts in one conditional author-scoped write without deleting media or saved recipes", async () => {
    const db = state.db!;
    const res = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}?authorProfileId=${PROF_B}`, "DELETE", {
        authorProfileId: PROF_B,
      }),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, id: POST_A1, status: "removed" });

    // Single conditional update scoped by id, caller's author_profile_id, and allowed source states
    expect(db.postUpdateCalls).toHaveLength(1);
    expect(db.postUpdateCalls[0].filters).toEqual(
      expect.arrayContaining([
        { kind: "eq", col: "id", val: POST_A1 },
        { kind: "eq", col: "author_profile_id", val: PROF_A },
        { kind: "in", col: "status", val: ["published", "pending_review"] },
      ]),
    );
    expect(db.tables["social.posts"].find((p) => p.id === POST_A1)?.status).toBe("removed");
    expect(db.removedMediaPaths).toEqual([]);
    expect(db.tables["public.recipes"].find((r) => r.id === SAVED_RECIPE_ID)).toBeTruthy();
    expect(db.tables["social.moderation_audit"]).toHaveLength(0);

    // Owner can also withdraw a pending_review post
    const pendingRes = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A_PENDING}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A_PENDING }) },
    );
    expect(pendingRes.status).toBe(200);
    expect(db.tables["social.posts"].find((p) => p.id === POST_A_PENDING)?.status).toBe("removed");
  });

  it("returns the same 404 for another member's post and an unknown post and changes nothing", async () => {
    const db = state.db!;
    state.activeUser = USER_B;
    const beforePostA1 = { ...db.tables["social.posts"].find((p) => p.id === POST_A1)! };

    const foreignRes = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE", { authorProfileId: PROF_A }),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    const foreignBody = await foreignRes.json();

    const unknownRes = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_UNKNOWN}`, "DELETE"),
      { params: Promise.resolve({ id: POST_UNKNOWN }) },
    );
    const unknownBody = await unknownRes.json();

    expect(foreignRes.status).toBe(404);
    expect(unknownRes.status).toBe(404);
    expect(foreignBody).toEqual(unknownBody);
    expect(db.tables["social.posts"].find((p) => p.id === POST_A1)).toEqual(beforePostA1);

    // Also 404 for a user with no social profile at all
    state.activeUser = USER_NO_PROFILE;
    const noProfRes = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(noProfRes.status).toBe(404);
    expect(await noProfRes.json()).toEqual(unknownBody);
  });

  it("is idempotent on repeat withdrawal and changes nothing on the second call", async () => {
    const db = state.db!;
    const first = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(first.status).toBe(200);
    const afterFirst = { ...db.tables["social.posts"].find((p) => p.id === POST_A1)! };

    vi.advanceTimersByTime(60_000);
    const second = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ok: true, id: POST_A1, status: "removed" });
    expect(db.tables["social.posts"].find((p) => p.id === POST_A1)).toEqual(afterFirst);
    expect(db.postUpdateCalls[1].matched).toBe(0);
  });

  it("never relabels or mutates a moderator-rejected or moderator-removed post", async () => {
    const db = state.db!;
    const beforeRejected = { ...db.tables["social.posts"].find((p) => p.id === POST_A_REJECTED)! };
    const beforeModRemoved = { ...db.tables["social.posts"].find((p) => p.id === POST_A_MOD_REMOVED)! };

    const rejRes = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A_REJECTED}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A_REJECTED }) },
    );
    expect(rejRes.status).toBe(409);
    expect((await rejRes.json()).error).toBe("post_moderated");
    expect(db.tables["social.posts"].find((p) => p.id === POST_A_REJECTED)).toEqual(beforeRejected);

    const modRemRes = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A_MOD_REMOVED}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A_MOD_REMOVED }) },
    );
    expect(modRemRes.status).toBe(200);
    expect(db.tables["social.posts"].find((p) => p.id === POST_A_MOD_REMOVED)).toEqual(beforeModRemoved);
    expect(db.postUpdateCalls.every((c) => c.matched === 0)).toBe(true);
    expect(db.tables["social.moderation_audit"]).toHaveLength(0);
  });

  it("allows opted-out, suspended, and non-adult-verified owners to withdraw their own posts as a private exit action without granting community reads", async () => {
    const db = state.db!;
    const cases: Array<{ label: string; postId: string; setup: () => void }> = [
      {
        label: "opted-out",
        postId: POST_A1,
        setup: () => {
          db.tables["public.social_accounts"][0].social_opted_in = false;
        },
      },
      {
        label: "suspended",
        postId: POST_A2,
        setup: () => {
          db.tables["public.social_accounts"][0].social_opted_in = true;
          db.tables["social.profiles"][0].is_active = false;
        },
      },
      {
        label: "lost-adult-verification",
        postId: POST_A_PENDING,
        setup: () => {
          db.tables["social.profiles"][0].is_active = true;
          db.tables["social.profiles"][0].is_adult = false;
          db.tables["public.social_accounts"][0].adult_verified = false;
        },
      },
    ];

    for (const c of cases) {
      c.setup();
      const res = await postByIdRoute.DELETE(
        req(`http://localhost/api/social/posts/${c.postId}`, "DELETE"),
        { params: Promise.resolve({ id: c.postId }) },
      );
      expect(res.status, `${c.label} owner must be able to withdraw own post`).toBe(200);
      const body = await res.json();
      expect(body).toEqual({ ok: true, id: c.postId, status: "removed" });
      expect(db.tables["social.posts"].find((p) => p.id === c.postId)?.status).toBe("removed");

      // Still cannot read or touch another member's post
      const peerAttempt = await postByIdRoute.DELETE(
        req(`http://localhost/api/social/posts/${POST_B1}`, "DELETE"),
        { params: Promise.resolve({ id: POST_B1 }) },
      );
      expect(peerAttempt.status).toBe(404);
      const peerText = await peerAttempt.text();
      expect(peerText).not.toContain("Peer Beta");
      expect(peerText).not.toContain(PROF_B);
    }
  });

  it("hides a withdrawn post from every reader and mints zero signed media URLs for it", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    const db = state.db!;

    // Capture a feed cursor BEFORE withdrawing POST_A1 (limit=1 so cursor points to next page)
    state.activeUser = USER_B;
    const beforePage1Res = await feedRoute.GET(req("http://localhost/api/social/feed?limit=1"));
    expect(beforePage1Res.status).toBe(200);
    const beforePage1 = await beforePage1Res.json();
    expect(beforePage1.nextCursor).toBeTruthy();

    // Owner withdraws POST_A1
    state.activeUser = USER_A;
    const withdrawRes = await postByIdRoute.DELETE(
      req(`http://localhost/api/social/posts/${POST_A1}`, "DELETE"),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(withdrawRes.status).toBe(200);

    // Check EVERY reader as another member (Beta) and reset signed URL log
    state.activeUser = USER_B;
    db.resetSigned();

    // 1. Feed (initial)
    const feedRes = await feedRoute.GET(req("http://localhost/api/social/feed"));
    expect(feedRes.status).toBe(200);
    const feedBody = await feedRes.json();
    expect(feedBody.items.map((p: { id: string }) => p.id)).not.toContain(POST_A1);
    expect(feedBody.items.map((p: { id: string }) => p.id)).toEqual(
      expect.arrayContaining([POST_A2, POST_B1]),
    );

    // 2. Feed cursor (page 2 using cursor minted before withdrawal)
    const cursorRes = await feedRoute.GET(
      req(`http://localhost/api/social/feed?limit=1&cursor=${encodeURIComponent(beforePage1.nextCursor)}`),
    );
    expect(cursorRes.status).toBe(200);
    const cursorBody = await cursorRes.json();
    expect(cursorBody.items.map((p: { id: string }) => p.id)).not.toContain(POST_A1);

    // 3. Posts list (unfiltered & by authorHandle)
    const postsRes = await postsRoute.GET(req("http://localhost/api/social/posts"));
    expect(postsRes.status).toBe(200);
    expect((await postsRes.json()).items.map((p: { id: string }) => p.id)).not.toContain(POST_A1);

    const byHandlePostsRes = await postsRoute.GET(req("http://localhost/api/social/posts?authorHandle=author_alpha"));
    expect(byHandlePostsRes.status).toBe(200);
    expect((await byHandlePostsRes.json()).items.map((p: { id: string }) => p.id)).toEqual([POST_A2]);

    // 4. Profile by handle
    const handleRes = await handleRoute.GET(
      req("http://localhost/api/social/profiles/author_alpha"),
      { params: Promise.resolve({ handle: "author_alpha" }) },
    );
    expect(handleRes.status).toBe(200);
    const handleBody = await handleRes.json();
    expect(handleBody.posts.map((p: { id: string }) => p.id)).toEqual([POST_A2]);

    // 5. Circle lists, member counts, and circle-filtered feed
    const circlesRes = await circlesRoute.GET(req("http://localhost/api/social/circles"));
    expect(circlesRes.status).toBe(200);
    const circlesBody = await circlesRes.json();
    expect(circlesBody.circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(2);

    const circleFeedRes = await feedRoute.GET(req("http://localhost/api/social/feed?circle=under-8-meals"));
    expect(circleFeedRes.status).toBe(200);
    const circleFeedBody = await circleFeedRes.json();
    expect(circleFeedBody.items.map((p: { id: string }) => p.id)).not.toContain(POST_A1);
    expect(circleFeedBody.items.map((p: { id: string }) => p.id)).toContain(POST_A2);

    // 6. Comments (GET and POST)
    const commentsGetRes = await commentsRoute.GET(
      req(`http://localhost/api/social/posts/${POST_A1}/comments`),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(commentsGetRes.status).toBe(404);

    const commentsPostRes = await commentsRoute.POST(
      req(`http://localhost/api/social/posts/${POST_A1}/comments`, "POST", { body: "Still there?" }),
      { params: Promise.resolve({ id: POST_A1 }) },
    );
    expect(commentsPostRes.status).toBe(404);

    // 7. Interact actions (every action must return 404)
    const interactPayloads = [
      { action: "like" },
      { action: "unlike" },
      { action: "save_recipe" },
      { action: "follow" },
      { action: "unfollow" },
      { action: "not_interested" },
      { action: "report", reason: "test" },
      { action: "block" },
      { action: "watch_event", watchMs: 3000, completed: true },
    ];
    for (const payload of interactPayloads) {
      const iRes = await interactRoute.POST(
        req(`http://localhost/api/social/posts/${POST_A1}/interact`, "POST", payload),
        { params: Promise.resolve({ id: POST_A1 }) },
      );
      expect(iRes.status, `interact ${payload.action} on withdrawn post must return 404`).toBe(404);
    }

    // 8. Saved posts: direct cloneRecipeToUserDraft rejects withdrawn post, while already-saved recipe remains
    const withdrawnRow = db.tables["social.posts"].find((p) => p.id === POST_A1) as unknown as SocialPostDbRow;
    await expect(
      cloneRecipeToUserDraft(db.adminClient as never, USER_B, withdrawnRow, db.userClient as never),
    ).rejects.toMatchObject({ status: 404, code: "post_not_found" });
    expect(db.tables["public.recipes"].find((r) => r.id === SAVED_RECIPE_ID)).toBeTruthy();

    // 9. Shared posts in messages:
    //    a) Cannot share withdrawn post in a new DM
    const shareDmRes = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", {
        recipientProfileId: PROF_A,
        body: "Sharing withdrawn post",
        sharedPostId: POST_A1,
      }),
    );
    expect(shareDmRes.status).toBe(404);

    //    b) Existing conversation list clears sharedPostId on lastMessage when shared post is withdrawn
    const convListRes = await messagesRoute.GET(req("http://localhost/api/social/messages"));
    expect(convListRes.status).toBe(200);
    const convListBody = await convListRes.json();
    expect(convListBody.conversations).toHaveLength(1);
    expect(convListBody.conversations[0].lastMessage.body).toBe("Try my oats recipe");
    expect(convListBody.conversations[0].lastMessage.sharedPostId).toBeNull();

    //    c) Existing conversation messages clear sharedPostId for withdrawn POST_A1 while keeping live POST_B1
    const convMsgsRes = await messagesRoute.GET(
      req(`http://localhost/api/social/messages?conversationId=${CONV_AB}`),
    );
    expect(convMsgsRes.status).toBe(200);
    const convMsgsBody = await convMsgsRes.json();
    const liveShareMsg = convMsgsBody.messages.find((m: { body: string }) => m.body === "Here is Beta's bowl");
    const withdrawnShareMsg = convMsgsBody.messages.find((m: { body: string }) => m.body === "Try my oats recipe");
    expect(liveShareMsg.sharedPostId).toBe(POST_B1);
    expect(withdrawnShareMsg.sharedPostId).toBeNull();

    // 10. Signed media URLs: zero URLs signed for withdrawn post's media or poster
    expect(
      db.signedMediaPaths.filter((p) => p === `${PROF_A}/oats-photo.jpg` || p === `${PROF_A}/oats-poster.jpg`),
    ).toEqual([]);
  });
});
