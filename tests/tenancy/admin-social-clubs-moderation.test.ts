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

function createCanaryMockDb() {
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

    const execute = async (singleMode: "many" | "single" | "maybe") => {
      const store = tables[key] ?? (tables[key] = []);
      let outRows: Row[] = [];
      if (mode === "select") {
        outRows = store.filter((r) => matchesFilters(r, filters)).map((r) => ({ ...r }));
      } else if (mode === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const next = { created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...((item ?? {}) as Row) };
          store.push(next);
          outRows.push({ ...next });
        }
      } else if (mode === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const cols = onConflict ? onConflict.split(",").map((s) => s.trim()) : ["id"];
        for (const item of items) {
          const obj = (item ?? {}) as Row;
          const idx = store.findIndex((r) => cols.every((c) => r[c] === obj[c]));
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
      if (limitN !== null) outRows = outRows.slice(0, limitN);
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
      range(from: number, to: number) { limitN = to - from + 1; return builder; },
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

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_C_MINOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PROF_A = "11111111-1111-4111-8111-111111111111";
const PROF_B = "22222222-2222-4222-8222-222222222222";
const CLUB_B = "33333333-3333-4333-8333-333333333333";
const CHALLENGE_B = "44444444-4444-4444-8444-444444444444";
const CONV_B = "55555555-5555-4555-8555-555555555555";
const MSG_B = "66666666-6666-4666-8666-666666666666";

const mocks = vi.hoisted(() => ({
  authMode: "userA" as "unauth" | "mismatch" | "userA" | "userB" | "minorC",
  db: null as ReturnType<typeof createCanaryMockDb> | null,
  adminCalls: 0,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async (req: Request) => {
      if (mocks.authMode === "unauth") throw new actual.HttpError(401, "unauthorized", "Sign in required.");
      const header = req.headers.get("x-smc-account");
      if (mocks.authMode === "mismatch" || header === "wrong-account") {
        throw new actual.HttpError(409, "account_mismatch", "Account mismatch.");
      }
      const userId =
        mocks.authMode === "userB" ? USER_B : mocks.authMode === "minorC" ? USER_C_MINOR : USER_A;
      return { userId, client: mocks.db!.client };
    }),
  };
});

vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => {
    mocks.adminCalls += 1;
    return mocks.db!.client;
  }),
}));

vi.mock("@/lib/social/moderation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation");
  return {
    ...actual,
    moderateSocialText: vi.fn(async () => ({
      passed: true, spectrumScore: 88, domainOk: true, visualOk: true, reasonCodes: ["ok"],
    })),
  };
});

import * as clubsRoute from "@/app/api/social/clubs/route";
import * as dmPrefsRoute from "@/app/api/social/dm-preferences/route";
import * as reportsRoute from "@/app/api/social/reports/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

function makeReq(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("JADOS social clubs & 07b moderation tenancy canary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    mocks.db = createCanaryMockDb();
    mocks.authMode = "userA";
    mocks.adminCalls = 0;

    mocks.db.tables["public.user_settings"].push(
      { user_id: USER_A, time_zone: "UTC", birth_year: 1991 },
      { user_id: USER_B, time_zone: "UTC", birth_year: 1990 },
      { user_id: USER_C_MINOR, time_zone: "UTC", birth_year: 2012 },
    );
    mocks.db.tables["public.social_accounts"].push(
      {
        user_id: USER_A, public_profile_id: PROF_A, adult_verified: true,
        adult_birth_date: "1991-03-14", adult_verified_at: "2026-12-01T00:00:00Z",
        tribe: "sweet", social_opted_in: true, updated_at: "2026-12-01T00:00:00Z",
      },
      {
        user_id: USER_B, public_profile_id: PROF_B, adult_verified: true,
        adult_birth_date: "1990-07-07", adult_verified_at: "2026-12-01T00:00:00Z",
        tribe: "salty", social_opted_in: true, updated_at: "2026-12-01T00:00:00Z",
      },
    );
    mocks.db.tables["social.profiles"].push(
      {
        public_profile_id: PROF_A, user_id: USER_A, handle: "canary_alpha",
        display_name: "Canary Alpha", bio: "", avatar_path: null, tribe: "sweet",
        city: "Austin", is_adult: true, is_active: true,
      },
      {
        public_profile_id: PROF_B, user_id: USER_B, handle: "canary_beta",
        display_name: "Canary Beta", bio: "", avatar_path: null, tribe: "salty",
        city: "LA", is_adult: true, is_active: true,
      },
    );
    mocks.db.tables["social.clubs"].push({
      id: CLUB_B,
      slug: "canary-beta-club",
      name: "Canary Beta Secret Club",
      description: "Canary secret club description",
      focus: "strength",
      creator_profile_id: PROF_B,
      is_active: true,
      created_at: "2026-12-12T08:00:00.000Z",
      updated_at: "2026-12-12T08:00:00.000Z",
    });
    mocks.db.tables["social.club_members"].push({
      club_id: CLUB_B, profile_id: PROF_B, role: "owner", joined_at: "2026-12-12T08:00:00.000Z",
    });
    mocks.db.tables["social.challenges"].push({
      id: CHALLENGE_B,
      club_id: CLUB_B,
      title: "Canary Beta Secret Challenge",
      summary: "Canary challenge",
      metric_kind: "sessions",
      starts_on: "2026-12-12",
      ends_on: "2026-12-26",
      created_by: PROF_B,
      is_active: true,
      created_at: "2026-12-12T08:00:00.000Z",
    });
    mocks.db.tables["social.dm_preferences"].push({
      profile_id: PROF_B, allow_dms_from: "mutuals", daily_cap: 7, cooldown_seconds: 120,
      updated_at: "2026-12-12T08:00:00.000Z",
    });
    mocks.db.tables["social.moderation_reports"].push({
      id: "77777777-7777-4777-8777-777777777777",
      reporter_profile_id: PROF_B,
      target_kind: "club",
      target_id: CLUB_B,
      reason: "harassment",
      detail: "CANARY_SECRET_REPORT_B",
      status: "open",
      created_at: "2026-12-12T09:00:00.000Z",
    });
    mocks.db.tables["social.conversations"].push({ id: CONV_B, updated_at: "2026-12-12T09:00:00.000Z" });
    mocks.db.tables["social.conversation_members"].push({ conversation_id: CONV_B, profile_id: PROF_B, last_read_at: null });
    mocks.db.tables["social.messages"].push({
      id: MSG_B,
      conversation_id: CONV_B,
      sender_profile_id: PROF_B,
      body: "CANARY_PRIVATE_DM_B",
      shared_post_id: null,
      spectrum_score: 80,
      created_at: "2026-12-12T09:00:00.000Z",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("enforces requireUser & x-smc-account and 18+ gate BEFORE adminClient on clubs, dm-preferences, and reports", async () => {
    const calls: (() => Promise<Response>)[] = [
      () => clubsRoute.GET(makeReq("http://localhost/api/social/clubs")),
      () => clubsRoute.POST(makeReq("http://localhost/api/social/clubs", "POST", { action: "join_club", clubId: CLUB_B })),
      () => dmPrefsRoute.GET(makeReq("http://localhost/api/social/dm-preferences")),
      () => dmPrefsRoute.PUT(makeReq("http://localhost/api/social/dm-preferences", "PUT", { allowDmsFrom: "none", dailyCap: 10, cooldownSeconds: 30 })),
      () => reportsRoute.GET(makeReq("http://localhost/api/social/reports")),
      () => reportsRoute.POST(makeReq("http://localhost/api/social/reports", "POST", { targetKind: "club", targetId: CLUB_B, reason: "spam" })),
    ];

    mocks.authMode = "unauth";
    for (const run of calls) expect((await run()).status).toBe(401);
    expect(mocks.adminCalls).toBe(0);

    mocks.authMode = "mismatch";
    for (const run of calls) expect((await run()).status).toBe(409);
    expect(mocks.adminCalls).toBe(0);

    mocks.authMode = "minorC";
    for (const run of calls) expect((await run()).status).toBe(403);
    expect(mocks.adminCalls).toBe(0);
  });

  it("isolates B's canary reports, DM preferences, private messages, and blocked clubs from A", async () => {
    // A's GET /reports never leaks B's canary report
    const reportsRes = await reportsRoute.GET(makeReq("http://localhost/api/social/reports"));
    expect(reportsRes.status).toBe(200);
    const reportsText = await reportsRes.text();
    expect(reportsText).not.toContain("CANARY_SECRET_REPORT_B");
    expect(reportsText).not.toContain(USER_B);

    // A cannot report B's private canary DM message
    const probeMsg = await reportsRoute.POST(
      makeReq("http://localhost/api/social/reports", "POST", {
        targetKind: "message",
        targetId: MSG_B,
        reason: "harassment",
      }),
    );
    expect(probeMsg.status).toBe(404);

    // A's GET/PUT /dm-preferences never sees or overwrites B's canary preferences
    const aPrefs = await dmPrefsRoute.GET(makeReq("http://localhost/api/social/dm-preferences"));
    expect(await aPrefs.json()).toMatchObject({ preferences: { allowDmsFrom: "none", dailyCap: 20 } });
    await dmPrefsRoute.PUT(
      makeReq("http://localhost/api/social/dm-preferences", "PUT", {
        allowDmsFrom: "members",
        dailyCap: 50,
        cooldownSeconds: 10,
      }),
    );
    const bPrefRow = mocks.db!.tables["social.dm_preferences"].find((r) => r.profile_id === PROF_B);
    expect(bPrefRow).toMatchObject({ allow_dms_from: "mutuals", daily_cap: 7, cooldown_seconds: 120 });

    // Mutual block hides B's canary club and challenge from A and prevents joining
    mocks.db!.tables["social.blocks"].push({ blocker_profile_id: PROF_B, blocked_profile_id: PROF_A });
    const clubsRes = await clubsRoute.GET(makeReq("http://localhost/api/social/clubs"));
    const clubsText = await clubsRes.text();
    expect(clubsText).not.toContain("Canary Beta Secret Club");
    expect(clubsText).not.toContain("Canary Beta Secret Challenge");
    expect(clubsText).not.toContain(USER_B);
    expect(clubsText).not.toContain("1990-07-07");

    expect(
      (await clubsRoute.POST(makeReq("http://localhost/api/social/clubs", "POST", { action: "join_club", clubId: CLUB_B }))).status,
    ).toBe(404);

    // DMs remain launch-restricted by default even after A updates preferences
    const dmBlocked = await messagesRoute.POST(
      makeReq("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "hi" }),
    );
    expect(dmBlocked.status).toBe(403);
  });
});
