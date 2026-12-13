import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { evaluateStrictAdultEligibility } from "@/lib/social/adult";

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
    "public.log_entries": [],
    "public.health_workouts": [],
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
          const next: Row = { created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...((item ?? {}) as Row) };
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
      schema(schemaName: string) { return { from: (table: string) => makeBuilder(schemaName, table) }; },
      from(table: string) { return makeBuilder("public", table); },
      storage: {
        from() {
          return {
            async createSignedUrl(path: string, ttl: number) {
              return { data: { signedUrl: `https://signed.local/read/${path}?ttl=${ttl}` }, error: null };
            },
          };
        },
      },
    },
  };
}

const USER_1 = "10000000-0000-4000-8000-000000000101";
const PROF_1 = "11000000-0000-4000-8000-000000000101";
const USER_2 = "20000000-0000-4000-8000-000000000102";
const PROF_2 = "22000000-0000-4000-8000-000000000102";
const USER_3 = "30000000-0000-4000-8000-000000000103";
const PROF_3 = "33000000-0000-4000-8000-000000000103";
const POST_2 = "44000000-0000-4000-8000-000000000104";
const CONV_23 = "55000000-0000-4000-8000-000000000105";
const CONV_12 = "66000000-0000-4000-8000-000000000106";

const state = vi.hoisted(() => ({
  activeUser: "10000000-0000-4000-8000-000000000101",
  mismatch: false,
  db: null as ReturnType<typeof createMockDb> | null,
  adminCalls: 0,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (state.mismatch) {
        throw new actual.HttpError(409, "account_mismatch", "Account mismatch.");
      }
      return { userId: state.activeUser, client: state.db!.client };
    }),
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
      passed: true, spectrumScore: 84, domainOk: true, visualOk: true, reasonCodes: ["ok"],
    })),
  };
});

import * as profileRoute from "@/app/api/social/profile/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as feedRoute from "@/app/api/social/feed/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { moderateSocialText } from "@/lib/social/moderation";

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("evaluateStrictAdultEligibility (07a pure boundary matrix)", () => {
  const TODAY = "2026-12-12";

  it("allows consenting adult and exact 18th birthday boundary", () => {
    expect(evaluateStrictAdultEligibility({
      birthDate: "1992-04-10",
      birthYear: 1992,
      onDate: TODAY,
      adultVerified: true,
      socialOptedIn: true,
      dietaryProfiles: [],
    })).toEqual({ allowed: true, birthDate: "1992-04-10", birthYear: 1992 });

    expect(evaluateStrictAdultEligibility({
      birthDate: "2008-12-12",
      birthYear: 2008,
      onDate: TODAY,
      adultVerified: true,
      socialOptedIn: true,
      dietaryProfiles: [],
    })).toEqual({ allowed: true, birthDate: "2008-12-12", birthYear: 2008 });

    // Leap-day boundary
    expect(evaluateStrictAdultEligibility({
      birthDate: "2008-02-29",
      birthYear: 2008,
      onDate: "2026-02-28",
      adultVerified: true,
      socialOptedIn: true,
    })).toEqual({ allowed: false, reason: "adult_required" });

    expect(evaluateStrictAdultEligibility({
      birthDate: "2008-02-29",
      birthYear: 2008,
      onDate: "2026-03-01",
      adultVerified: true,
      socialOptedIn: true,
    })).toEqual({ allowed: true, birthDate: "2008-02-29", birthYear: 2008 });
  });

  it("denies every ineligible or conflicting 07a subject", () => {
    // Missing affirmation
    expect(evaluateStrictAdultEligibility({
      birthDate: "1992-04-10", onDate: TODAY, adultVerified: false, socialOptedIn: true,
    })).toEqual({ allowed: false, reason: "adult_required" });

    // Pre-birthday teen
    expect(evaluateStrictAdultEligibility({
      birthDate: "2008-12-13", birthYear: 2008, onDate: TODAY, adultVerified: true, socialOptedIn: true,
    })).toEqual({ allowed: false, reason: "adult_required" });

    // Minor profile with adult birth year and DOB
    expect(evaluateStrictAdultEligibility({
      birthDate: "1992-04-10",
      birthYear: 1992,
      onDate: TODAY,
      adultVerified: true,
      socialOptedIn: true,
      dietaryProfiles: [{ profileId: "minor_under_18" }],
    })).toEqual({ allowed: false, reason: "adult_required" });

    // Conflicting minor birth year vs adult birth date
    expect(evaluateStrictAdultEligibility({
      birthDate: "1992-04-10", birthYear: 2011, onDate: TODAY, adultVerified: true, socialOptedIn: true,
    })).toEqual({ allowed: false, reason: "adult_required" });

    // Missing birth date
    expect(evaluateStrictAdultEligibility({
      birthDate: null, birthYear: 1992, onDate: TODAY, adultVerified: true, socialOptedIn: true,
    })).toEqual({ allowed: false, reason: "adult_required" });

    // Social opt-out
    expect(evaluateStrictAdultEligibility({
      birthDate: "1992-04-10", birthYear: 1992, onDate: TODAY, adultVerified: true, socialOptedIn: false,
    })).toEqual({ allowed: false, reason: "social_opt_in_required" });
  });
});

describe("Cross-account isolation & executable route defect register (JF-004, JF-005, JF-008, JF-010b)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = USER_1;
    state.mismatch = false;
    state.adminCalls = 0;

    state.db.tables["public.user_settings"].push(
      { user_id: USER_1, time_zone: "UTC", birth_year: 1992 },
      { user_id: USER_2, time_zone: "UTC", birth_year: 1990 },
      { user_id: USER_3, time_zone: "UTC", birth_year: 1989 },
    );
    state.db.tables["public.social_accounts"].push(
      {
        user_id: USER_1, public_profile_id: PROF_1, adult_verified: true,
        adult_birth_date: "1992-04-10", adult_verified_at: "2026-12-01T00:00:00Z",
        tribe: "sweet", social_opted_in: true, updated_at: "2026-12-01T00:00:00Z",
      },
      {
        user_id: USER_2, public_profile_id: PROF_2, adult_verified: true,
        adult_birth_date: "1990-05-15", adult_verified_at: "2026-12-01T00:00:00Z",
        tribe: "salty", social_opted_in: true, updated_at: "2026-12-01T00:00:00Z",
      },
      {
        user_id: USER_3, public_profile_id: PROF_3, adult_verified: true,
        adult_birth_date: "1989-01-10", adult_verified_at: "2026-12-01T00:00:00Z",
        tribe: "salty", social_opted_in: true, updated_at: "2026-12-01T00:00:00Z",
      },
    );
    state.db.tables["social.profiles"].push(
      {
        public_profile_id: PROF_1, user_id: USER_1, handle: "adult_one", display_name: "Adult One",
        bio: "Prep", avatar_path: `${PROF_1}/avatar.jpg`, tribe: "sweet", city: "Austin", is_adult: true, is_active: true,
      },
      {
        public_profile_id: PROF_2, user_id: USER_2, handle: "adult_two", display_name: "Adult Two",
        bio: "Prep", avatar_path: null, tribe: "salty", city: "Austin", is_adult: true, is_active: true,
      },
      {
        public_profile_id: PROF_3, user_id: USER_3, handle: "adult_three", display_name: "Adult Three",
        bio: "Prep", avatar_path: null, tribe: "salty", city: "Austin", is_adult: true, is_active: true,
      },
    );
    state.db.tables["social.posts"].push({
      id: POST_2, author_profile_id: PROF_2, kind: "tip", caption: "Peer post",
      media_path: null, poster_path: null, mime_type: null, duration_sec: null,
      tribe: "salty", city: "Austin", tags: ["prep"], recipe_payload: null,
      meal_cost_cents: 600, status: "published", spectrum_score: 80, created_at: "2026-12-12T10:00:00Z",
    });
    state.db.tables["social.conversations"].push(
      { id: CONV_23, updated_at: "2026-12-12T11:00:00Z" },
      { id: CONV_12, updated_at: "2026-12-12T12:00:00Z" },
    );
    state.db.tables["social.conversation_members"].push(
      { conversation_id: CONV_23, profile_id: PROF_2, last_read_at: null },
      { conversation_id: CONV_23, profile_id: PROF_3, last_read_at: null },
      { conversation_id: CONV_12, profile_id: PROF_1, last_read_at: null },
      { conversation_id: CONV_12, profile_id: PROF_2, last_read_at: null },
    );
    state.db.tables["social.messages"].push(
      {
        id: "m-23", conversation_id: CONV_23, sender_profile_id: PROF_2,
        body: "Private between 2 and 3", shared_post_id: null, spectrum_score: 80, created_at: "2026-12-12T11:00:00Z",
      },
      {
        id: "m-12", conversation_id: CONV_12, sender_profile_id: PROF_2,
        body: "Message from deactivated peer", shared_post_id: null, spectrum_score: 80, created_at: "2026-12-12T12:00:00Z",
      },
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("denies cross-account DM conversation read, foreign mediaPath attach, and x-smc-account mismatch", async () => {
    // Another account's DM conversation
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
      const foreignConv = await messagesRoute.GET(req(`http://localhost/api/social/messages?conversationId=${CONV_23}`));
      expect(foreignConv.status).toBe(404);
      expect(await foreignConv.text()).not.toContain("Private between 2 and 3");
    } finally {
      vi.unstubAllEnvs();
    }

    // Foreign mediaPath
    const foreignMedia = await postsRoute.POST(
      req("http://localhost/api/social/posts", "POST", {
        kind: "photo",
        caption: "Foreign photo",
        mediaPath: `${PROF_2}/stolen.jpg`,
        mimeType: "image/jpeg",
        previewFramesBase64: ["aGVsbG8="],
        tribe: "sweet",
      }),
    );
    expect(foreignMedia.status).toBe(400);

    // Cross-account header mismatch before adminClient
    state.adminCalls = 0;
    state.mismatch = true;
    const mismatchRes = await feedRoute.GET(req("http://localhost/api/social/feed"));
    expect(mismatchRes.status).toBe(409);
    expect(state.adminCalls).toBe(0);
  });

  it("JF-004a: GET /api/social/profile must not report adultVerified=true or sign avatarUrl when adult_verified is false", async () => {
    state.adminCalls = 0;
    state.db!.tables["public.social_accounts"][0].adult_verified = false;
    const res = await profileRoute.GET(req("http://localhost/api/social/profile"));
    const body = await res.json();
    expect(body.adultVerified).toBe(false);
    expect(body.profile).toBeNull();
    expect(body.avatarUrl).toBeNull();
    expect(state.adminCalls).toBe(0);
  });

  it("JF-004b: GET /api/social/profile must not hydrate social profile, sign avatarUrl, or write badges when social_opted_in is false", async () => {
    state.adminCalls = 0;
    state.db!.tables["public.social_accounts"][0].social_opted_in = false;
    state.db!.tables["public.social_metric_consents"].push({
      user_id: USER_1, metric: "active_streak", enabled: true, consent_version: 1,
    });
    state.db!.tables["public.log_entries"].push({ id: "l1", user_id: USER_1, local_date: "2026-12-12", deleted_at: null });

    const res = await profileRoute.GET(req("http://localhost/api/social/profile"));
    const body = await res.json();
    expect(body.adultVerified).toBe(false);
    expect(body.profile).toBeNull();
    expect(body.avatarUrl).toBeNull();
    expect(state.db!.tables["social.profile_badges"]).toHaveLength(0);
    expect(state.adminCalls).toBe(0);
  });

  it("JF-004c: GET /api/social/profile must report adultVerified=false and skip Flex Chips when minor_under_18 is set", async () => {
    state.adminCalls = 0;
    state.db!.tables["public.user_dietary_profiles"].push({ user_id: USER_1, profile_id: "minor_under_18" });
    state.db!.tables["public.social_metric_consents"].push({
      user_id: USER_1, metric: "active_streak", enabled: true, consent_version: 1,
    });
    state.db!.tables["public.log_entries"].push({ id: "l1", user_id: USER_1, local_date: "2026-12-12", deleted_at: null });

    const res = await profileRoute.GET(req("http://localhost/api/social/profile"));
    const body = await res.json();
    expect(body.adultVerified).toBe(false);
    expect(body.profile).toBeNull();
    expect(body.avatarUrl).toBeNull();
    expect(state.db!.tables["social.profile_badges"]).toHaveLength(0);
    expect(state.adminCalls).toBe(0);
  });

  it("JF-005a: PUT /api/social/profile must deny 403 when minor_under_18 dietary profile is set despite adult birthDate in body", async () => {
    state.adminCalls = 0;
    state.db!.tables["public.user_dietary_profiles"].push({ user_id: USER_1, profile_id: "minor_under_18" });

    const res = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "minor_bypass",
        displayName: "Minor Bypass",
        bio: "Oats",
        tribe: "sweet",
        birthDate: "1992-04-10",
      }),
    );
    expect(res.status).toBe(403);
    expect(state.adminCalls).toBe(0);
  });

  it("JF-005b: PUT /api/social/profile must deny 403 when user_settings.birth_year is minor despite adult birthDate in body", async () => {
    state.adminCalls = 0;
    state.db!.tables["public.user_settings"][0].birth_year = 2011;

    const res = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "birth_year_conflict",
        displayName: "Conflict",
        bio: "Oats",
        tribe: "sweet",
        birthDate: "1992-04-10",
      }),
    );
    expect(res.status).toBe(403);
    expect(state.adminCalls).toBe(0);
  });

  it("JF-005c: PUT /api/social/profile must deny 403 when social.profiles.is_active is false instead of self-reactivating", async () => {
    state.db!.tables["social.profiles"][0].is_active = false;

    const res = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "adult_one",
        displayName: "Self Reactivated",
        bio: "Back online",
        tribe: "sweet",
      }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("social_profile_inactive");
    expect(state.db!.tables["social.profiles"][0].is_active).toBe(false);
  });

  it("JF-005e: PUT /api/social/profile must deny 403 when social.profiles.is_adult is false instead of flipping it back to true", async () => {
    state.db!.tables["social.profiles"][0].is_adult = false;

    const res = await profileRoute.PUT(
      req("http://localhost/api/social/profile", "PUT", {
        handle: "adult_one",
        displayName: "Self Restored Adult",
        bio: "Back online",
        tribe: "sweet",
        birthDate: "1992-04-10",
      }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("adult_required");
    expect(state.db!.tables["social.profiles"][0].is_adult).toBe(false);
  });

  it.each([
    ["is_active", "suspended"],
    ["is_adult", "marked not adult"],
  ])("JF-005f: a profile %s = false set while the text check runs (%s) survives the save", async (flag) => {
    const row = state.db!.tables["social.profiles"][0];
    vi.mocked(moderateSocialText).mockImplementationOnce(async () => {
      state.db!.tables["social.profiles"][0] = { ...row, [flag]: false };
      return { passed: true, spectrumScore: 84, domainOk: true, visualOk: true, reasonCodes: ["ok"] };
    });
    const res = await profileRoute.PUT(req("http://localhost/api/social/profile", "PUT", {
      handle: "adult_one", displayName: "Raced", bio: "Back online", tribe: "sweet",
    }));
    expect(res.status).toBe(403);
    expect(state.db!.tables["social.profiles"][0]).toMatchObject({ [flag]: false, display_name: "Adult One" });
  });

  it("JF-005g: a first save creates an adult, active profile", async () => {
    state.db!.tables["social.profiles"] = state.db!.tables["social.profiles"].slice(1);
    const res = await profileRoute.PUT(req("http://localhost/api/social/profile", "PUT", {
      handle: "adult_one", displayName: "First save", bio: "", tribe: "sweet", birthDate: "1992-04-10",
    }));
    expect(res.status).toBe(200);
    expect(state.db!.tables["social.profiles"].find((r) => r.user_id === USER_1))
      .toMatchObject({ public_profile_id: PROF_1, display_name: "First save", is_adult: true, is_active: true });
  });

  it("JF-005d: PUT /api/social/profile must deny 403 when pre-birthday teen (2008-12-13) spoofs ?date=2026-12-13 or stored time_zone", async () => {
    state.adminCalls = 0;
    state.db!.tables["public.user_settings"][0].birth_year = 2008;
    state.db!.tables["public.user_settings"][0].time_zone = "Pacific/Kiritimati";
    state.db!.tables["public.social_accounts"] = [];
    state.db!.tables["social.profiles"] = [];

    const res = await profileRoute.PUT(
      req("http://localhost/api/social/profile?date=2026-12-13", "PUT", {
        handle: "spoof_teen",
        displayName: "Spoof Teen",
        bio: "Oats",
        tribe: "sweet",
        birthDate: "2008-12-13",
      }),
    );
    expect(res.status).toBe(403);
    expect(state.adminCalls).toBe(0);
  });

  it("JF-008a: GET and POST /api/social/posts/[id]/comments must remain launch-restricted (403) under 07b", async () => {
    state.adminCalls = 0;
    const getRes = await commentsRoute.GET(
      req(`http://localhost/api/social/posts/${POST_2}/comments`),
      { params: Promise.resolve({ id: POST_2 }) },
    );
    expect(getRes.status).toBe(403);
    expect((await getRes.json()).error).toBe("launch_restricted");

    const postRes = await commentsRoute.POST(
      req(`http://localhost/api/social/posts/${POST_2}/comments`, "POST", { body: "Free text comment at launch" }),
      { params: Promise.resolve({ id: POST_2 }) },
    );
    expect(postRes.status).toBe(403);
    expect((await postRes.json()).error).toBe("launch_restricted");
    expect(state.adminCalls).toBe(0);
  });

  it("JF-008b: GET and POST /api/social/messages must remain launch-restricted (403) under 07b", async () => {
    state.adminCalls = 0;
    const getRes = await messagesRoute.GET(req("http://localhost/api/social/messages"));
    expect(getRes.status).toBe(403);
    expect((await getRes.json()).error).toBe("launch_restricted");

    const postRes = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", {
        recipientProfileId: PROF_2,
        body: "Unsolicited direct message at launch",
      }),
    );
    expect(postRes.status).toBe(403);
    expect((await postRes.json()).error).toBe("launch_restricted");
    expect(state.adminCalls).toBe(0);
  });

  it("JF-010b: GET /api/social/messages?conversationId= must not return messages from a deactivated peer (is_active=false)", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    state.db!.tables["social.profiles"][1].is_active = false;
    const res = await messagesRoute.GET(req(`http://localhost/api/social/messages?conversationId=${CONV_12}`));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("social_profile_inactive");
    expect(JSON.stringify(body)).not.toContain("Message from deactivated peer");
  });
});
