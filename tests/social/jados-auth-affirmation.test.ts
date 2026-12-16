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

function createMockDb() {
  const tables: Record<string, Row[]> = {
    "public.social_accounts": [],
    "public.social_metric_consents": [],
    "public.user_settings": [],
    "public.user_dietary_profiles": [],
    "public.constraint_profiles": [],
    "social.profiles": [],
    "social.circles": [
      { id: "c-sugar", slug: "sugar", name: "Sugar", tribe: "sweet", city: null, description: "Sweet tribe" },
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
            const next = { created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...obj };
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
    tables,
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
              return { data: { signedUrl: `https://signed.local/upload/${path}`, token: "tok" }, error: null };
            },
            async createSignedUrl(path: string, ttl: number) {
              return { data: { signedUrl: `https://signed.local/read/${path}?ttl=${ttl}` }, error: null };
            },
          };
        },
      },
    },
  };
}

const SUBJECT_USER = "10000000-0000-4000-8000-0000000000a1";
const SUBJECT_PROF = "11000000-0000-4000-8000-0000000000a1";
const PEER_USER = "20000000-0000-4000-8000-0000000000b2";
const PEER_PROF = "22000000-0000-4000-8000-0000000000b2";
const PEER_POST = "33000000-0000-4000-8000-0000000000c3";

const state = vi.hoisted(() => ({
  activeUser: "10000000-0000-4000-8000-0000000000a1",
  db: null as ReturnType<typeof createMockDb> | null,
  adminCalls: 0,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => ({ userId: state.activeUser, client: state.db!.client })),
  };
});

vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => {
    state.adminCalls += 1;
    return state.db!.client;
  }),
}));

vi.mock("@/lib/social/moderation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation");
  return {
    ...actual,
    moderateSocialText: vi.fn(async () => ({
      passed: true,
      spectrumScore: 80,
      domainOk: true,
      visualOk: true,
      reasonCodes: ["supportive"],
    })),
  };
});

import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as uploadRoute from "@/app/api/social/media/upload-url/route";
import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as circlesRoute from "@/app/api/social/circles/route";
import * as handleRoute from "@/app/api/social/profiles/[handle]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function protectedRouteCalls(): Array<{ name: string; run: () => Promise<Response> }> {
  return [
    { name: "GET /api/social/feed", run: () => feedRoute.GET(req("http://localhost/api/social/feed")) },
    { name: "GET /api/social/posts", run: () => postsRoute.GET(req("http://localhost/api/social/posts")) },
    {
      name: "POST /api/social/posts",
      run: () => postsRoute.POST(req("http://localhost/api/social/posts", "POST", { kind: "tip", caption: "Protein oats", tribe: "sweet" })),
    },
    {
      name: "POST /api/social/media/upload-url",
      run: () => uploadRoute.POST(req("http://localhost/api/social/media/upload-url", "POST", { mimeType: "image/jpeg", byteLength: 2048 })),
    },
    {
      name: "POST /api/social/posts/[id]/interact",
      run: () => interactRoute.POST(req(`http://localhost/api/social/posts/${PEER_POST}/interact`, "POST", { action: "like" }), { params: Promise.resolve({ id: PEER_POST }) }),
    },
    {
      name: "GET /api/social/posts/[id]/comments",
      run: () => commentsRoute.GET(req(`http://localhost/api/social/posts/${PEER_POST}/comments`), { params: Promise.resolve({ id: PEER_POST }) }),
    },
    {
      name: "POST /api/social/posts/[id]/comments",
      run: () => commentsRoute.POST(req(`http://localhost/api/social/posts/${PEER_POST}/comments`, "POST", { body: "Nice bowl!" }), { params: Promise.resolve({ id: PEER_POST }) }),
    },
    { name: "GET /api/social/messages", run: () => messagesRoute.GET(req("http://localhost/api/social/messages")) },
    {
      name: "POST /api/social/messages",
      run: () => messagesRoute.POST(req("http://localhost/api/social/messages", "POST", { recipientProfileId: PEER_PROF, body: "Great recipe!" })),
    },
    { name: "GET /api/social/circles", run: () => circlesRoute.GET(req("http://localhost/api/social/circles")) },
    {
      name: "POST /api/social/circles",
      run: () => circlesRoute.POST(req("http://localhost/api/social/circles", "POST", { circleId: "sugar", join: true })),
    },
    {
      name: "GET /api/social/profiles/[handle]",
      run: () => handleRoute.GET(req("http://localhost/api/social/profiles/peer_adult"), { params: Promise.resolve({ handle: "peer_adult" }) }),
    },
  ];
}

function seedBasePeer() {
  state.db!.tables["public.social_accounts"].push({
    user_id: PEER_USER,
    public_profile_id: PEER_PROF,
    adult_verified: true,
    adult_birth_date: "1990-05-15",
    adult_verified_at: "2026-12-01T00:00:00Z",
    tribe: "salty",
    social_opted_in: true,
    updated_at: "2026-12-01T00:00:00Z",
  });
  state.db!.tables["social.profiles"].push({
    public_profile_id: PEER_PROF,
    user_id: PEER_USER,
    handle: "peer_adult",
    display_name: "Peer Adult",
    bio: "Meal prep",
    avatar_path: null,
    tribe: "salty",
    city: "Austin",
    is_adult: true,
    is_active: true,
  });
  state.db!.tables["social.posts"].push({
    id: PEER_POST,
    author_profile_id: PEER_PROF,
    kind: "tip",
    caption: "Synthetic peer post",
    media_path: null,
    poster_path: null,
    mime_type: null,
    duration_sec: null,
    tribe: "salty",
    city: "Austin",
    tags: ["prep"],
    recipe_payload: null,
    meal_cost_cents: 650,
    status: "published",
    spectrum_score: 85,
    created_at: "2026-12-12T10:00:00Z",
  });
}

function seedSubjectProfile() {
  state.db!.tables["social.profiles"].push({
    public_profile_id: SUBJECT_PROF,
    user_id: SUBJECT_USER,
    handle: "synth_subject",
    display_name: "Synthetic Subject",
    bio: "Oats",
    avatar_path: null,
    tribe: "sweet",
    city: "Austin",
    is_adult: true,
    is_active: true,
  });
}

describe("JF-001: explicit 18+ affirmation and birthday boundary in social-auth", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = SUBJECT_USER;
    state.adminCalls = 0;
    seedBasePeer();
    state.db.tables["public.user_settings"].push({
      user_id: SUBJECT_USER,
      time_zone: "UTC",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("JF-001a: denies 403 on all 12 protected community endpoints when adult_verified is false despite adult DOB", async () => {
    state.db!.tables["public.social_accounts"].push({
      user_id: SUBJECT_USER,
      public_profile_id: SUBJECT_PROF,
      adult_verified: false,
      adult_birth_date: "1992-04-10",
      adult_verified_at: null,
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00Z",
    });
    seedSubjectProfile();
    state.db!.tables["social.dm_preferences"] = [
      { profile_id: PEER_PROF, allow_dms_from: "members", daily_cap: 20, cooldown_seconds: 30, updated_at: "2026-12-12T00:00:00Z" },
    ];

    for (const { name, run } of protectedRouteCalls()) {
      const res = await run();
      expect(res.status, `${name} must fail closed with 403`).toBe(403);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await res.json()).error).toBe("adult_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it("JF-001b: denies 403 when social_accounts row is absent even if user_settings holds an adult birth_date", async () => {
    state.db!.tables["public.user_settings"][0].birth_date = "1992-04-10";
    seedSubjectProfile();
    state.db!.tables["social.dm_preferences"] = [
      { profile_id: PEER_PROF, allow_dms_from: "members", daily_cap: 20, cooldown_seconds: 30, updated_at: "2026-12-12T00:00:00Z" },
    ];

    for (const { name, run } of protectedRouteCalls()) {
      const res = await run();
      expect(res.status, `${name} must fail closed with 403`).toBe(403);
      expect((await res.json()).error).toBe("adult_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it("denies 403 when birth date is missing (including birth_year only without exact date)", async () => {
    state.db!.tables["public.user_settings"][0].birth_year = 1992;
    state.db!.tables["public.social_accounts"].push({
      user_id: SUBJECT_USER,
      public_profile_id: SUBJECT_PROF,
      adult_verified: true,
      adult_birth_date: null,
      adult_verified_at: "2026-12-01T00:00:00Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-01T00:00:00Z",
    });
    seedSubjectProfile();
    state.db!.tables["social.dm_preferences"] = [
      { profile_id: PEER_PROF, allow_dms_from: "members", daily_cap: 20, cooldown_seconds: 30, updated_at: "2026-12-12T00:00:00Z" },
    ];

    for (const { name, run } of protectedRouteCalls()) {
      const res = await run();
      expect(res.status, `${name} must fail closed with 403`).toBe(403);
    }
    expect(state.adminCalls).toBe(0);
  });

  it("allows consenting adult and exact 18th birthday boundary (2008-12-12 on 2026-12-12) across protected endpoints", async () => {
    state.db!.tables["public.user_settings"][0].birth_year = 2008;
    state.db!.tables["public.social_accounts"].push({
      user_id: SUBJECT_USER,
      public_profile_id: SUBJECT_PROF,
      adult_verified: true,
      adult_birth_date: "2008-12-12",
      adult_verified_at: "2026-12-12T00:00:00Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-12T00:00:00Z",
    });
    seedSubjectProfile();
    state.db!.tables["social.dm_preferences"] = [
      { profile_id: PEER_PROF, allow_dms_from: "members", daily_cap: 20, cooldown_seconds: 30, updated_at: "2026-12-12T00:00:00Z" },
    ];

    for (const { name, run } of protectedRouteCalls()) {
      const res = await run();
      expect([200, 201], `${name} should allow exact 18th birthday boundary`).toContain(res.status);
    }
  });

  it("denies 403 for pre-birthday teen turning 18 tomorrow (2008-12-13 on 2026-12-12)", async () => {
    state.db!.tables["public.user_settings"][0].birth_year = 2008;
    state.db!.tables["public.social_accounts"].push({
      user_id: SUBJECT_USER,
      public_profile_id: SUBJECT_PROF,
      adult_verified: true,
      adult_birth_date: "2008-12-13",
      adult_verified_at: "2026-12-12T00:00:00Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-12T00:00:00Z",
    });
    seedSubjectProfile();
    state.db!.tables["social.dm_preferences"] = [
      { profile_id: PEER_PROF, allow_dms_from: "members", daily_cap: 20, cooldown_seconds: 30, updated_at: "2026-12-12T00:00:00Z" },
    ];

    for (const { name, run } of protectedRouteCalls()) {
      const res = await run();
      expect(res.status, `${name} must deny pre-birthday teen with 403`).toBe(403);
    }
    expect(state.adminCalls).toBe(0);
  });
});
