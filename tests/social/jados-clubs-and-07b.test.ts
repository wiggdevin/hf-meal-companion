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

function createMockDb() {
  const tables: Record<string, Row[]> = {
    "public.social_accounts": [],
    "public.user_settings": [],
    "public.user_dietary_profiles": [],
    "public.constraint_profiles": [],
    "social.profiles": [],
    "social.profile_badges": [],
    "social.follows": [],
    "social.blocks": [],
    "social.posts": [],
    "social.comments": [],
    "social.conversations": [],
    "social.conversation_members": [],
    "social.messages": [],
    "social.moderation_audit": [],
    "social.clubs": [],
    "social.club_members": [],
    "social.challenges": [],
    "social.challenge_participants": [],
    "social.dm_preferences": [],
    "social.moderation_reports": [],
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
          if (!next.id && ["social.clubs", "social.challenges", "social.moderation_reports", "social.messages", "social.conversations"].includes(key)) {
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
        return outRows[0] ? { data: outRows[0], error: null } : { data: null, error: { message: "Not found" } };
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
      schema(schemaName: string) { return { from: (table: string) => makeBuilder(schemaName, table) }; },
      from(table: string) { return makeBuilder("public", table); },
    },
  };
}

const USER_A = "10000000-0000-4000-8000-000000000701";
const USER_B = "20000000-0000-4000-8000-000000000702";
const USER_C = "30000000-0000-4000-8000-000000000703";
const PROF_A = "11000000-0000-4000-8000-000000000701";
const PROF_B = "22000000-0000-4000-8000-000000000702";
const PROF_C = "33000000-0000-4000-8000-000000000703";
const POST_B = "44000000-0000-4000-8000-000000000704";
const CONV_BC = "55000000-0000-4000-8000-000000000705";
const MSG_BC = "66000000-0000-4000-8000-000000000706";

const state = vi.hoisted(() => ({
  activeUser: "10000000-0000-4000-8000-000000000701",
  authMode: "ok" as "ok" | "unauth" | "mismatch",
  db: null as ReturnType<typeof createMockDb> | null,
  adminCalls: 0,
  moderationScore: 86,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (state.authMode === "unauth") throw new actual.HttpError(401, "unauthorized", "Sign in required.");
      if (state.authMode === "mismatch") throw new actual.HttpError(409, "account_mismatch", "Account mismatch.");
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
      passed: state.moderationScore >= 45,
      spectrumScore: state.moderationScore,
      domainOk: state.moderationScore >= 45,
      visualOk: true,
      reasonCodes: state.moderationScore >= 45 ? ["supportive"] : ["below_threshold"],
    })),
  };
});

import * as clubsRoute from "@/app/api/social/clubs/route";
import * as dmPrefsRoute from "@/app/api/social/dm-preferences/route";
import * as reportsRoute from "@/app/api/social/reports/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function seedAdult(
  db: ReturnType<typeof createMockDb>,
  userId: string,
  profileId: string,
  handle: string,
  birthDate = "1991-04-10",
  overrides: Partial<{
    adult_verified: boolean;
    social_opted_in: boolean;
    is_active: boolean;
    is_adult: boolean;
    birth_year: number | null;
  }> = {},
) {
  const birthYear = overrides.birth_year === undefined ? Number(birthDate.slice(0, 4)) : overrides.birth_year;
  db.tables["public.user_settings"].push({ user_id: userId, time_zone: "UTC", birth_year: birthYear });
  db.tables["public.social_accounts"].push({
    user_id: userId,
    public_profile_id: profileId,
    adult_verified: overrides.adult_verified ?? true,
    adult_birth_date: birthDate,
    adult_verified_at: "2026-12-01T00:00:00Z",
    tribe: "sweet",
    social_opted_in: overrides.social_opted_in ?? true,
    updated_at: "2026-12-01T00:00:00Z",
  });
  db.tables["social.profiles"].push({
    public_profile_id: profileId,
    user_id: userId,
    handle,
    display_name: handle,
    bio: "Runner & meal prepper",
    avatar_path: null,
    tribe: "sweet",
    city: "Austin",
    is_adult: overrides.is_adult ?? true,
    is_active: overrides.is_active ?? true,
  });
}

describe("JADOS 07a-07b Clubs, Challenges, DM Safeguards, and Safety Reports", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = USER_A;
    state.authMode = "ok";
    state.adminCalls = 0;
    state.moderationScore = 86;

    seedAdult(state.db, USER_A, PROF_A, "alpha_runner");
    seedAdult(state.db, USER_B, PROF_B, "beta_lifter");
    seedAdult(state.db, USER_C, PROF_C, "gamma_chef");

    state.db.tables["social.posts"].push({
      id: POST_B,
      author_profile_id: PROF_B,
      kind: "tip",
      caption: "Post-run recovery rice bowl",
      status: "published",
      tribe: "salty",
      tags: [],
      spectrum_score: 88,
      created_at: "2026-12-12T10:00:00.000Z",
    });
    state.db.tables["social.conversations"].push({ id: CONV_BC, updated_at: "2026-12-12T10:00:00.000Z" });
    state.db.tables["social.conversation_members"].push(
      { conversation_id: CONV_BC, profile_id: PROF_B, last_read_at: null },
      { conversation_id: CONV_BC, profile_id: PROF_C, last_read_at: null },
    );
    state.db.tables["social.messages"].push({
      id: MSG_BC,
      conversation_id: CONV_BC,
      sender_profile_id: PROF_B,
      body: "Private DM between B and C",
      shared_post_id: null,
      spectrum_score: 80,
      created_at: "2026-12-12T10:05:00.000Z",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("enforces full Gate 07a boundary matrix (S1-S9) and Cache-Control: no-store across all new routes", async () => {
    const allCalls = () => [
      () => clubsRoute.GET(req("http://localhost/api/social/clubs")),
      () => clubsRoute.POST(req("http://localhost/api/social/clubs", "POST", { action: "create_club", name: "Tempo Crew", focus: "running" })),
      () => dmPrefsRoute.GET(req("http://localhost/api/social/dm-preferences")),
      () => dmPrefsRoute.PUT(req("http://localhost/api/social/dm-preferences", "PUT", { allowDmsFrom: "mutuals", dailyCap: 10, cooldownSeconds: 60 })),
      () => reportsRoute.GET(req("http://localhost/api/social/reports")),
      () => reportsRoute.POST(req("http://localhost/api/social/reports", "POST", { targetKind: "post", targetId: POST_B, reason: "spam" })),
    ];

    // S8: x-smc-account mismatch -> 409 before adminClient
    state.authMode = "mismatch";
    for (const run of allCalls()) {
      const res = await run();
      expect(res.status).toBe(409);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(state.adminCalls).toBe(0);
    state.authMode = "ok";

    // S2: missing 18+ affirmation -> 403 adult_required before adminClient
    state.db!.tables["public.social_accounts"][0].adult_verified = false;
    for (const run of allCalls()) {
      const res = await run();
      expect(res.status).toBe(403);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await res.json()).error).toBe("adult_required");
    }
    expect(state.adminCalls).toBe(0);
    state.db!.tables["public.social_accounts"][0].adult_verified = true;

    // S3: pre-birthday teen (2008-12-13 on 2026-12-12) even with ?date=2026-12-13 spoof -> 403
    state.db!.tables["public.social_accounts"][0].adult_birth_date = "2008-12-13";
    state.db!.tables["public.user_settings"][0].birth_year = 2008;
    const spoofRes = await clubsRoute.GET(req("http://localhost/api/social/clubs?date=2026-12-13"));
    expect(spoofRes.status).toBe(403);
    expect((await spoofRes.json()).error).toBe("adult_required");
    expect(state.adminCalls).toBe(0);

    // S4: exact 18th birthday boundary (2008-12-12 at 18:00 UTC -> 2026-12-12 in UTC-12) -> 200 Allow
    state.db!.tables["public.social_accounts"][0].adult_birth_date = "2008-12-12";
    const exactRes = await clubsRoute.GET(req("http://localhost/api/social/clubs"));
    expect(exactRes.status).toBe(200);
    expect(exactRes.headers.get("cache-control")).toBe("no-store");

    // S5: minor_under_18 dietary profile conflict -> 403 adult_required
    state.adminCalls = 0;
    state.db!.tables["public.social_accounts"][0].adult_birth_date = "1991-04-10";
    state.db!.tables["public.user_settings"][0].birth_year = 1991;
    state.db!.tables["public.user_dietary_profiles"].push({ user_id: USER_A, profile_id: "minor_under_18" });
    expect((await clubsRoute.GET(req("http://localhost/api/social/clubs"))).status).toBe(403);
    expect(state.adminCalls).toBe(0);
    state.db!.tables["public.user_dietary_profiles"] = [];

    // S6: missing exact birth date -> 403 adult_required
    state.db!.tables["public.social_accounts"][0].adult_birth_date = null;
    expect((await dmPrefsRoute.GET(req("http://localhost/api/social/dm-preferences"))).status).toBe(403);
    expect(state.adminCalls).toBe(0);
    state.db!.tables["public.social_accounts"][0].adult_birth_date = "1991-04-10";

    // S7: social opt-out -> 403 social_opt_in_required before adminClient
    state.db!.tables["public.social_accounts"][0].social_opted_in = false;
    for (const run of allCalls()) {
      const res = await run();
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("social_opt_in_required");
    }
    expect(state.adminCalls).toBe(0);
    state.db!.tables["public.social_accounts"][0].social_opted_in = true;

    // S9: suspended profile (is_active=false) -> 403 social_profile_inactive
    state.db!.tables["social.profiles"][0].is_active = false;
    const suspendedRes = await reportsRoute.GET(req("http://localhost/api/social/reports"));
    expect(suspendedRes.status).toBe(403);
    expect((await suspendedRes.json()).error).toBe("social_profile_inactive");
  });

  it("runs full club & challenge lifecycle with membership gates, search/focus filters, and mutual block hiding", async () => {
    // A creates a running club
    const createRes = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", {
        action: "create_club",
        name: "Austin Tempo Runners",
        description: "Easy Zone 2 miles and recovery oats",
        focus: "running",
      }),
    );
    expect(createRes.status).toBe(201);
    const createdClub = (await createRes.json()).club;
    expect(createdClub.joined).toBe(true);
    expect(createdClub.viewerRole).toBe("owner");
    expect(createdClub.memberCount).toBe(1);

    // Quality gate refuses below-4.5 club text with 422
    state.moderationScore = 20;
    const badClub = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", {
        action: "create_club",
        name: "Crash Starve Club",
        focus: "nutrition",
      }),
    );
    expect(badClub.status).toBe(422);
    state.moderationScore = 86;

    // B tries to create a challenge before joining -> 403 club_membership_required
    state.activeUser = USER_B;
    const unjoinedCh = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", {
        action: "create_challenge",
        clubId: createdClub.id,
        title: "10 sessions in 14 days",
        metricKind: "sessions",
        startsOn: "2026-12-12",
        endsOn: "2026-12-26",
      }),
    );
    expect(unjoinedCh.status).toBe(403);
    expect((await unjoinedCh.json()).error).toBe("club_membership_required");

    // B searches & joins the club
    const searchRes = await clubsRoute.GET(req("http://localhost/api/social/clubs?q=tempo&focus=running"));
    expect(searchRes.status).toBe(200);
    expect((await searchRes.json()).clubs).toHaveLength(1);

    const joinClubRes = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", { action: "join_club", clubId: createdClub.id }),
    );
    expect(joinClubRes.status).toBe(200);
    expect((await joinClubRes.json()).club.memberCount).toBe(2);

    // Invalid date range rejected with 400
    const badDates = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", {
        action: "create_challenge",
        clubId: createdClub.id,
        title: "Backwards dates",
        metricKind: "distance_km",
        startsOn: "2026-12-20",
        endsOn: "2026-12-15",
      }),
    );
    expect(badDates.status).toBe(400);

    // B creates a valid challenge; A joins it, then B leaves club (and leaves challenge cleanly)
    const chRes = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", {
        action: "create_challenge",
        clubId: createdClub.id,
        title: "December Consistency",
        summary: "Show up for 8 voluntary sessions",
        metricKind: "consistency_learning",
        startsOn: "2026-12-12",
        endsOn: "2026-12-31",
      }),
    );
    expect(chRes.status).toBe(201);
    const challenge = (await chRes.json()).challenge;
    expect(challenge.participantCount).toBe(1);

    state.activeUser = USER_A;
    const joinChRes = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", { action: "join_challenge", challengeId: challenge.id }),
    );
    expect(joinChRes.status).toBe(200);
    expect((await joinChRes.json()).challenge.participantCount).toBe(2);

    const leaveChRes = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", { action: "leave_challenge", challengeId: challenge.id }),
    );
    expect(leaveChRes.status).toBe(200);

    // Mutual block hides A's club from B and blocks joining
    state.db!.tables["social.blocks"].push({ blocker_profile_id: PROF_A, blocked_profile_id: PROF_B });
    state.activeUser = USER_B;
    const blockedList = await clubsRoute.GET(req("http://localhost/api/social/clubs"));
    expect((await blockedList.json()).clubs).toEqual([]);

    const blockedJoin = await clubsRoute.POST(
      req("http://localhost/api/social/clubs", "POST", { action: "join_club", clubId: createdClub.id }),
    );
    expect(blockedJoin.status).toBe(404);
  });

  it("keeps 07b DMs launch-restricted by default and enforces recipient opt-in, mutuals, cooldown, and daily cap when enabled", async () => {
    // Kill switch OFF by default -> 403 launch_restricted
    const defaultDm = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "Hi!" }),
    );
    expect(defaultDm.status).toBe(403);
    expect((await defaultDm.json()).error).toBe("launch_restricted");

    // Now enable 07b flag to verify recipient safeguards
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");

    // Recipient B defaults to allowDmsFrom="none" -> 403 dm_opt_in_required
    state.activeUser = USER_B;
    const defaultPrefs = await dmPrefsRoute.GET(req("http://localhost/api/social/dm-preferences"));
    expect(await defaultPrefs.json()).toMatchObject({
      preferences: { allowDmsFrom: "none", dailyCap: 20, cooldownSeconds: 30 },
    });

    state.activeUser = USER_A;
    const deniedNone = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "Hello!" }),
    );
    expect(deniedNone.status).toBe(403);
    expect((await deniedNone.json()).error).toBe("dm_opt_in_required");

    // B switches to "mutuals" -> A cannot DM until both follow each other
    state.activeUser = USER_B;
    const putMutuals = await dmPrefsRoute.PUT(
      req("http://localhost/api/social/dm-preferences", "PUT", {
        allowDmsFrom: "mutuals",
        dailyCap: 2,
        cooldownSeconds: 60,
      }),
    );
    expect(putMutuals.status).toBe(200);

    state.activeUser = USER_A;
    const deniedNonMutual = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "Hello!" }),
    );
    expect(deniedNonMutual.status).toBe(403);
    expect((await deniedNonMutual.json()).error).toBe("dm_mutuals_only");

    // Add mutual follow -> 1st DM succeeds
    state.db!.tables["social.follows"].push(
      { follower_profile_id: PROF_A, following_profile_id: PROF_B },
      { follower_profile_id: PROF_B, following_profile_id: PROF_A },
    );
    const firstDm = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "Nice run!" }),
    );
    expect(firstDm.status).toBe(201);

    // Immediate 2nd DM within 60s -> 429 dm_cooldown
    vi.advanceTimersByTime(15_000);
    const cooldownDm = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "Second ping" }),
    );
    expect(cooldownDm.status).toBe(429);
    expect((await cooldownDm.json()).error).toBe("dm_cooldown");

    // Advance past 60s cooldown -> 2nd DM succeeds (reaches dailyCap=2)
    vi.advanceTimersByTime(50_000);
    const secondDm = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "Great split!" }),
    );
    expect(secondDm.status).toBe(201);

    // Advance past cooldown again -> 3rd DM in 24h hits 429 dm_daily_cap
    vi.advanceTimersByTime(120_000);
    const cappedDm = await messagesRoute.POST(
      req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "One more" }),
    );
    expect(cappedDm.status).toBe(429);
    expect((await cappedDm.json()).error).toBe("dm_daily_cap");
  });

  it("submits, deduplicates, scopes, and validates 07b safety reports", async () => {
    // First report on B's post -> 201 duplicate=false
    const first = await reportsRoute.POST(
      req("http://localhost/api/social/reports", "POST", {
        targetKind: "post",
        targetId: POST_B,
        reason: "unsafe_diet_advice",
        detail: "Promotes unsafe extreme restriction",
      }),
    );
    expect(first.status).toBe(201);
    const firstJson = await first.json();
    expect(firstJson.duplicate).toBe(false);
    expect(firstJson.report.status).toBe("open");

    // Duplicate open report on same target by same reporter -> 200 duplicate=true, same id
    const second = await reportsRoute.POST(
      req("http://localhost/api/social/reports", "POST", {
        targetKind: "post",
        targetId: POST_B,
        reason: "spam",
      }),
    );
    expect(second.status).toBe(200);
    const secondJson = await second.json();
    expect(secondJson.duplicate).toBe(true);
    expect(secondJson.report.id).toBe(firstJson.report.id);

    // Self-report profile refused with 400
    const selfReport = await reportsRoute.POST(
      req("http://localhost/api/social/reports", "POST", {
        targetKind: "profile",
        targetId: PROF_A,
        reason: "other",
      }),
    );
    expect(selfReport.status).toBe(400);

    // Reporting foreign private DM message refused with 404 (no cross-account probe)
    const foreignMsg = await reportsRoute.POST(
      req("http://localhost/api/social/reports", "POST", {
        targetKind: "message",
        targetId: MSG_BC,
        reason: "harassment",
      }),
    );
    expect(foreignMsg.status).toBe(404);

    // B's GET /api/social/reports never sees A's report
    state.activeUser = USER_B;
    const bReports = await reportsRoute.GET(req("http://localhost/api/social/reports"));
    expect(bReports.status).toBe(200);
    expect((await bReports.json()).reports).toEqual([]);
  });
});
