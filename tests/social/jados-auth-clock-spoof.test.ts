import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
type Filter =
  | { kind: "eq"; col: string; val: unknown }
  | { kind: "neq"; col: string; val: unknown }
  | { kind: "in"; col: string; val: unknown[] }
  | { kind: "is"; col: string; val: unknown }
  | { kind: "or"; expr: string };

function matchesFilters(row: Row, filters: Filter[]): boolean {
  for (const f of filters) {
    if (f.kind === "or") continue;
    const v = row[f.col];
    if (f.kind === "eq" && v !== f.val) return false;
    if (f.kind === "neq" && v === f.val) return false;
    if (f.kind === "in" && !f.val.includes(v)) return false;
    if (f.kind === "is") {
      if (f.val === null && v !== null && v !== undefined) return false;
      if (f.val !== null && v !== f.val) return false;
    }
  }
  return true;
}

function createMockDb() {
  const tables: Record<string, Row[]> = {
    "public.social_accounts": [],
    "public.user_settings": [],
    "public.user_dietary_profiles": [],
    "social.profiles": [],
    "social.circles": [],
    "social.circle_members": [],
    "social.posts": [],
    "social.follows": [],
    "social.post_reactions": [],
    "social.blocks": [],
    "social.conversations": [],
    "social.conversation_members": [],
    "social.messages": [],
    "social.feed_events": [],
    "social.moderation_audit": [],
    "social.profile_badges": [],
  };

  function makeBuilder(schema: string, table: string) {
    const key = `${schema}.${table}`;
    const filters: Filter[] = [];
    let mode: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: unknown = null;

    const execute = async (singleMode: "many" | "single" | "maybe") => {
      const store = tables[key] ?? (tables[key] = []);
      let outRows: Row[] = [];
      if (mode === "select") {
        outRows = store.filter((r) => matchesFilters(r, filters)).map((r) => ({ ...r }));
      } else if (mode === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const next = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...((item ?? {}) as Row) };
          store.push(next);
          outRows.push({ ...next });
        }
      }
      if (singleMode === "single") {
        return outRows[0] ? { data: outRows[0], error: null } : { data: null, error: { message: "Row not found" } };
      }
      if (singleMode === "maybe") return { data: outRows[0] ?? null, error: null };
      return { data: outRows, error: null };
    };

    const builder: Record<string, unknown> = {
      select() { return builder; },
      insert(val: unknown) { mode = "insert"; payload = val; return builder; },
      upsert(val: unknown) { mode = "upsert"; payload = val; return builder; },
      update(val: unknown) { mode = "update"; payload = val; return builder; },
      delete() { mode = "delete"; return builder; },
      eq(col: string, val: unknown) { filters.push({ kind: "eq", col, val }); return builder; },
      neq(col: string, val: unknown) { filters.push({ kind: "neq", col, val }); return builder; },
      in(col: string, val: unknown[]) { filters.push({ kind: "in", col, val }); return builder; },
      is(col: string, val: unknown) { filters.push({ kind: "is", col, val }); return builder; },
      or(expr: string) { filters.push({ kind: "or", expr }); return builder; },
      order() { return builder; },
      limit() { return builder; },
      range() { return builder; },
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
            async createSignedUploadUrl(path: string) {
              return { data: { signedUrl: `https://signed.local/upload/${path}`, token: "tok" }, error: null };
            },
          };
        },
      },
    },
  };
}

const TEEN_USER = "10000000-0000-4000-8000-0000000000f1";
const TEEN_PROF = "11000000-0000-4000-8000-0000000000f1";

const state = vi.hoisted(() => ({
  db: null as ReturnType<typeof createMockDb> | null,
  adminCalls: 0,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => ({ userId: TEEN_USER, client: state.db!.client })),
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
      passed: true, spectrumScore: 80, domainOk: true, visualOk: true, reasonCodes: ["ok"],
    })),
  };
});

import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as uploadRoute from "@/app/api/social/media/upload-url/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("JF-006: pre-birthday teen cannot spoof 18+ age check via ?date= query param", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    resetRateLimits();
    state.db = createMockDb();
    state.adminCalls = 0;

    state.db.tables["public.user_settings"].push({
      user_id: TEEN_USER,
      time_zone: "America/Los_Angeles",
      birth_year: 2008,
    });
    state.db.tables["social.profiles"].push({
      public_profile_id: TEEN_PROF,
      user_id: TEEN_USER,
      handle: "almost_18",
      display_name: "Almost 18",
      bio: "",
      avatar_path: null,
      tribe: "sweet",
      city: null,
      is_adult: true,
      is_active: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("JF-006a: denies 403 when pre-birthday teen (2008-12-13) passes ?date=2026-12-13 on 2026-12-12", async () => {
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    state.db!.tables["public.social_accounts"].push({
      user_id: TEEN_USER,
      public_profile_id: TEEN_PROF,
      adult_verified: true,
      adult_birth_date: "2008-12-13",
      adult_verified_at: "2026-12-12T00:00:00Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-12T00:00:00Z",
    });

    const calls = [
      () => feedRoute.GET(req("http://localhost/api/social/feed?date=2026-12-13")),
      () => postsRoute.POST(req("http://localhost/api/social/posts?date=2026-12-13", "POST", { kind: "tip", caption: "Oats", tribe: "sweet" })),
      () => uploadRoute.POST(req("http://localhost/api/social/media/upload-url?date=2026-12-13", "POST", { mimeType: "image/jpeg", byteLength: 1024 })),
      () => messagesRoute.GET(req("http://localhost/api/social/messages?date=2026-12-13")),
    ];

    for (const run of calls) {
      const res = await run();
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("adult_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it("JF-006b: enforces account timezone before birthday (2026-12-12T03:00Z is 2026-12-11 in LA) and allows on exact 18th birthday in LA", async () => {
    state.db!.tables["public.social_accounts"].push({
      user_id: TEEN_USER,
      public_profile_id: TEEN_PROF,
      adult_verified: true,
      adult_birth_date: "2008-12-12",
      adult_verified_at: "2026-12-12T00:00:00Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-12T00:00:00Z",
    });

    // At 2026-12-12T03:00Z it is 2026-12-11 19:00 PST in America/Los_Angeles (still 17!)
    vi.setSystemTime(new Date("2026-12-12T03:00:00.000Z"));
    const earlyRes = await feedRoute.GET(req("http://localhost/api/social/feed?date=2026-12-12"));
    expect(earlyRes.status).toBe(403);
    expect(state.adminCalls).toBe(0);

    // The age check is dated by UTC-12, so the 18th birthday opens at 2026-12-12T12:00Z everywhere.
    vi.setSystemTime(new Date("2026-12-12T11:59:00.000Z"));
    const stillEarly = await feedRoute.GET(req("http://localhost/api/social/feed"));
    expect(stillEarly.status).toBe(403);
    vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
    const birthdayRes = await feedRoute.GET(req("http://localhost/api/social/feed"));
    expect(birthdayRes.status).toBe(200);
  });
  it("JF-006c: a client-set zone ahead of UTC cannot open the gate before the 18th birthday", async () => {
    // The stored zone is written by the phone through sync, so it is client input too.
    state.db!.tables["public.user_settings"][0].time_zone = "Pacific/Kiritimati";
    state.db!.tables["public.social_accounts"].push({
      user_id: TEEN_USER,
      public_profile_id: TEEN_PROF,
      adult_verified: true,
      adult_birth_date: "2008-12-13",
      adult_verified_at: "2026-12-12T00:00:00Z",
      tribe: "sweet",
      social_opted_in: true,
      updated_at: "2026-12-12T00:00:00Z",
    });
    // 2026-12-12T12:00Z is already 2026-12-13 02:00 in Kiritimati, but 04:00 on the eve in Los Angeles.
    vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
    const res = await feedRoute.GET(req("http://localhost/api/social/feed"));
    expect(res.status).toBe(403);
    expect(state.adminCalls).toBe(0);
  });
});
