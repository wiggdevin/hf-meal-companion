import { beforeEach, describe, expect, it, vi } from "vitest";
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
    const inner = expr.slice(4, -1);
    return splitTopLevelCommas(inner).every((sub) => evalSimpleCond(row, sub));
  }
  const dotEq = /^([^.]+)\.eq\.(.*)$/.exec(expr);
  if (dotEq) {
    return String(row[dotEq[1]]) === dotEq[2];
  }
  return false;
}

function matchesFilters(row: Row, filters: Filter[]): boolean {
  for (const f of filters) {
    if (f.kind === "or") {
      const branches = splitTopLevelCommas(f.expr);
      if (!branches.some((b) => evalSimpleCond(row, b))) return false;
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

function createSocialMockDb() {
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
    "public.user_foods": [],
    "public.health_workouts": [],
    "public.constraint_profiles": [],
    "public.user_dietary_profiles": [],
    "public.user_food_prefs": [],
    "public.food_membership_revisions": [],
    "public.recipes": [],
    "public.recipe_revisions": [],
    "public.recipe_items": [],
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

  const storageFiles = new Map<string, string>();
  const removedPaths: string[] = [];
  const signedUrlCalls: string[] = [];

  function tableKey(schema: string, table: string): string {
    return `${schema}.${table}`;
  }

  function makeBuilder(schema: string, table: string) {
    const key = tableKey(schema, table);
    const filters: Filter[] = [];
    let mode: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: unknown = null;
    let onConflict = "";
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitN: number | null = null;
    let rangeBounds: [number, number] | null = null;
    let selectAfter = false;

    const execute = async (singleMode: "many" | "single" | "maybe") => {
      const store = tables[key] ?? (tables[key] = []);
      let outRows: Row[] = [];

      if (mode === "select") {
        outRows = store.filter((r) => matchesFilters(r, filters)).map((r) => ({ ...r }));
        if (key === "public.log_entries") {
          for (const row of outRows) {
            row.log_items = (tables["public.log_items"] ?? []).filter(
              (li) => li.log_entry_id === row.id,
            );
          }
        }
      } else if (mode === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const next: Row = {
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...((item ?? {}) as Row),
          };
          if (!next.id && ["social.posts", "social.comments", "social.messages", "social.conversations", "public.recipes", "public.recipe_revisions"].includes(key)) {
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
      return { data: selectAfter || mode === "select" ? outRows : outRows, error: null };
    };

    const builder: Record<string, unknown> = {
      select() {
        if (mode !== "select") selectAfter = true;
        return builder;
      },
      insert(val: unknown) {
        mode = "insert";
        payload = val;
        return builder;
      },
      upsert(val: unknown, opts?: { onConflict?: string }) {
        mode = "upsert";
        payload = val;
        onConflict = opts?.onConflict ?? "";
        return builder;
      },
      update(val: unknown) {
        mode = "update";
        payload = val;
        return builder;
      },
      delete() {
        mode = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push({ kind: "eq", col, val });
        return builder;
      },
      neq(col: string, val: unknown) {
        filters.push({ kind: "neq", col, val });
        return builder;
      },
      in(col: string, val: unknown[]) {
        filters.push({ kind: "in", col, val });
        return builder;
      },
      is(col: string, val: unknown) {
        filters.push({ kind: "is", col, val });
        return builder;
      },
      gte(col: string, val: unknown) {
        filters.push({ kind: "gte", col, val });
        return builder;
      },
      lte(col: string, val: unknown) {
        filters.push({ kind: "lte", col, val });
        return builder;
      },
      or(expr: string) {
        filters.push({ kind: "or", expr });
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending !== false;
        return builder;
      },
      limit(n: number) {
        limitN = n;
        return builder;
      },
      range(from: number, to: number) {
        rangeBounds = [from, to];
        return builder;
      },
      maybeSingle() {
        return execute("maybe");
      },
      single() {
        return execute("single");
      },
      then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
        return execute("many").then(onFulfilled, onRejected);
      },
    };
    return builder;
  }

  const client = {
    schema(schemaName: string) {
      return {
        from: (table: string) => makeBuilder(schemaName, table),
      };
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
            signedUrlCalls.push(path);
            return { data: { signedUrl: `https://signed.local/read/${path}?ttl=${ttl}` }, error: null };
          },
          async list(folder: string, opts?: { search?: string }) {
            const items: { name: string }[] = [];
            for (const fullPath of storageFiles.keys()) {
              const slash = fullPath.lastIndexOf("/");
              const dir = slash >= 0 ? fullPath.slice(0, slash) : "";
              const name = slash >= 0 ? fullPath.slice(slash + 1) : fullPath;
              if (dir === folder && (!opts?.search || name.includes(opts.search))) {
                items.push({ name });
              }
            }
            return { data: items, error: null };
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
  };

  return { tables, storageFiles, removedPaths, signedUrlCalls, client };
}

const mocks = vi.hoisted(() => ({
  authMode: "userA" as "unauth" | "mismatch" | "userA" | "userB" | "minorC",
  db: null as ReturnType<typeof createSocialMockDb> | null,
  adminCalls: 0,
  moderationUnavailable: false,
  moderationScore: 72,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async (req: Request) => {
      if (mocks.authMode === "unauth") {
        throw new actual.HttpError(401, "unauthorized", "Sign in required.");
      }
      const header = req.headers.get("x-smc-account");
      if (mocks.authMode === "mismatch" || (header && header === "wrong-account")) {
        throw new actual.HttpError(409, "account_mismatch", "Account mismatch.");
      }
      const userId =
        mocks.authMode === "userB"
          ? "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
          : mocks.authMode === "minorC"
            ? "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
            : "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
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

vi.mock("@/lib/server/account-day", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/account-day")>("@/lib/server/account-day");
  return {
    ...actual,
    accountDay: vi.fn(async () => ({ date: "2026-12-12", source: "client" as const })),
  };
});

vi.mock("@/lib/social/moderation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation");
  return {
    ...actual,
    moderateSocialText: vi.fn(async () => {
      if (mocks.moderationUnavailable) {
        throw new actual.ModerationUnavailableError("Provider down");
      }
      const passed = mocks.moderationScore >= 45;
      return {
        passed,
        spectrumScore: mocks.moderationScore,
        domainOk: passed,
        visualOk: true,
        reasonCodes: passed ? ["supportive"] : ["below_threshold"],
      };
    }),
    moderateSocialMedia: vi.fn(async () => {
      if (mocks.moderationUnavailable) {
        throw new actual.ModerationUnavailableError("Vision down");
      }
      const passed = mocks.moderationScore >= 45;
      return {
        passed,
        spectrumScore: mocks.moderationScore,
        domainOk: true,
        visualOk: passed,
        reasonCodes: passed ? ["authentic_food"] : ["nudity_or_explicit"],
      };
    }),
  };
});

import * as profileRoute from "@/app/api/social/profile/route";
import * as handleRoute from "@/app/api/social/profiles/[handle]/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as uploadRoute from "@/app/api/social/media/upload-url/route";
import * as postRoute from "@/app/api/social/posts/[id]/route";
import * as adaptRoute from "@/app/api/social/posts/[id]/adapt/route";
import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as circlesRoute from "@/app/api/social/circles/route";
import { recomputeFlexChips } from "@/lib/server/flex-chips";
import { resetRateLimits } from "@/lib/server/ratelimit";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_C_MINOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PROF_A = "11111111-1111-4111-8111-111111111111";
const PROF_B = "22222222-2222-4222-8222-222222222222";
const POST_B = "33333333-3333-4333-8333-333333333333";
const CONV_AB = "44444444-4444-4444-8444-444444444444";

function makeReq(url: string, method = "GET", body?: unknown, headers?: Record<string, string>) {
  return new NextRequest(url, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(headers ?? {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("JADOS social routes tenancy, 18+ gate, block isolation, and fail-closed guards", () => {
  beforeEach(() => {
    resetRateLimits();
    mocks.db = createSocialMockDb();
    mocks.authMode = "userA";
    mocks.adminCalls = 0;
    mocks.moderationUnavailable = false;
    mocks.moderationScore = 72;

    mocks.db.tables["public.social_accounts"].push(
      {
        user_id: USER_A,
        public_profile_id: PROF_A,
        adult_verified: true,
        adult_birth_date: "1991-03-14",
        adult_verified_at: "2026-12-01T00:00:00Z",
        tribe: "sweet",
        social_opted_in: true,
        updated_at: "2026-12-01T00:00:00Z",
      },
      {
        user_id: USER_B,
        public_profile_id: PROF_B,
        adult_verified: true,
        adult_birth_date: "1990-07-07",
        adult_verified_at: "2026-12-01T00:00:00Z",
        tribe: "salty",
        social_opted_in: true,
        updated_at: "2026-12-01T00:00:00Z",
      },
    );
    mocks.db.tables["public.user_settings"].push({
      user_id: USER_C_MINOR,
      profile_inputs: { birthDate: "2012-05-01" },
    });
    mocks.db.tables["social.profiles"].push(
      {
        public_profile_id: PROF_A,
        user_id: USER_A,
        handle: "canary_sweet",
        display_name: "Canary Sweet",
        bio: "Berry oats crew",
        avatar_path: null,
        tribe: "sweet",
        city: "Austin",
        is_adult: true,
        is_active: true,
      },
      {
        public_profile_id: PROF_B,
        user_id: USER_B,
        handle: "canary_salty",
        display_name: "Canary Salty",
        bio: "Savory bowl crew",
        avatar_path: null,
        tribe: "salty",
        city: "LA",
        is_adult: true,
        is_active: true,
      },
    );
    mocks.db.tables["social.posts"].push({
      id: POST_B,
      author_profile_id: PROF_B,
      kind: "tip",
      caption: "Canary Secret B Post",
      media_path: null,
      poster_path: null,
      mime_type: null,
      duration_sec: null,
      tribe: "salty",
      city: "LA",
      tags: ["savory"],
      recipe_payload: null,
      meal_cost_cents: 700,
      status: "published",
      spectrum_score: 75,
      created_at: "2026-12-12T10:00:00Z",
    });
  });

  it("enforces requireUser & x-smc-account BEFORE calling adminClient on every route", async () => {
    const calls: (() => Promise<Response>)[] = [
      () => profileRoute.GET(makeReq("http://localhost/api/social/profile")),
      () => profileRoute.PUT(makeReq("http://localhost/api/social/profile", "PUT", { handle: "a_user", displayName: "A", bio: "", tribe: "sweet" })),
      () => handleRoute.GET(makeReq("http://localhost/api/social/profiles/canary_salty"), { params: Promise.resolve({ handle: "canary_salty" }) }),
      () => feedRoute.GET(makeReq("http://localhost/api/social/feed")),
      () => postsRoute.GET(makeReq("http://localhost/api/social/posts")),
      () => postsRoute.POST(makeReq("http://localhost/api/social/posts", "POST", { kind: "tip", caption: "hi", tribe: "sweet" })),
      () => postRoute.DELETE(makeReq(`http://localhost/api/social/posts/${POST_B}`, "DELETE"), { params: Promise.resolve({ id: POST_B }) }),
      () => uploadRoute.POST(makeReq("http://localhost/api/social/media/upload-url", "POST", { mimeType: "image/jpeg", byteLength: 1000 })),
      () => interactRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/interact`, "POST", { action: "like" }), { params: Promise.resolve({ id: POST_B }) }),
      () => adaptRoute.GET(makeReq(`http://localhost/api/social/posts/${POST_B}/adapt`), { params: Promise.resolve({ id: POST_B }) }),
      () => adaptRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/adapt`, "POST", { requestId: "req-1", rulesToken: { rulesVersion: 0, evidenceVersion: 1 }, choices: [] }), { params: Promise.resolve({ id: POST_B }) }),
      () => commentsRoute.GET(makeReq(`http://localhost/api/social/posts/${POST_B}/comments`), { params: Promise.resolve({ id: POST_B }) }),
      () => commentsRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/comments`, "POST", { body: "nice!" }), { params: Promise.resolve({ id: POST_B }) }),
      () => messagesRoute.GET(makeReq("http://localhost/api/social/messages")),
      () => messagesRoute.POST(makeReq("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "hey" })),
      () => circlesRoute.GET(makeReq("http://localhost/api/social/circles")),
      () => circlesRoute.POST(makeReq("http://localhost/api/social/circles", "POST", { circleId: "sugar", join: true })),
    ];

    mocks.authMode = "unauth";
    for (const run of calls) {
      const res = await run();
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.adminCalls).toBe(0);

    mocks.authMode = "mismatch";
    for (const run of calls) {
      const res = await run();
      expect(res.status).toBe(409);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.adminCalls).toBe(0);
  });

  it("never lets A withdraw B's canary post", async () => {
    const del = () => postRoute.DELETE(makeReq(`http://localhost/api/social/posts/${POST_B}`, "DELETE"), { params: Promise.resolve({ id: POST_B }) });
    const post = () => mocks.db!.tables["social.posts"].find((p) => p.id === POST_B);
    const before = structuredClone(post());
    const res = await del();
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(USER_B);
    expect(post()).toEqual(before);
  });

  it("refuses under-18 users on every community route while letting GET /profile report adultVerified=false", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
    mocks.authMode = "minorC";

    const getRes = await profileRoute.GET(makeReq("http://localhost/api/social/profile"));
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.adultVerified).toBe(false);
    expect(getBody.hasProfile).toBe(false);

    const putRes = await profileRoute.PUT(
      makeReq("http://localhost/api/social/profile", "PUT", {
        handle: "minor_user",
        displayName: "Young Account",
        bio: "hello",
        tribe: "sweet",
        birthDate: "2012-05-01",
      }),
    );
    expect(putRes.status).toBe(403);
    expect((await putRes.json()).error).toBe("adult_required");

    const gatedCalls: (() => Promise<Response>)[] = [
      () => handleRoute.GET(makeReq("http://localhost/api/social/profiles/canary_salty"), { params: Promise.resolve({ handle: "canary_salty" }) }),
      () => feedRoute.GET(makeReq("http://localhost/api/social/feed")),
      () => postsRoute.GET(makeReq("http://localhost/api/social/posts")),
      () => postsRoute.POST(makeReq("http://localhost/api/social/posts", "POST", { kind: "tip", caption: "hi", tribe: "sweet" })),
      () => uploadRoute.POST(makeReq("http://localhost/api/social/media/upload-url", "POST", { mimeType: "image/jpeg", byteLength: 1000 })),
      () => interactRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/interact`, "POST", { action: "like" }), { params: Promise.resolve({ id: POST_B }) }),
      () => adaptRoute.GET(makeReq(`http://localhost/api/social/posts/${POST_B}/adapt`), { params: Promise.resolve({ id: POST_B }) }),
      () => adaptRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/adapt`, "POST", { requestId: "req-1", rulesToken: { rulesVersion: 0, evidenceVersion: 1 }, choices: [] }), { params: Promise.resolve({ id: POST_B }) }),
      () => commentsRoute.GET(makeReq(`http://localhost/api/social/posts/${POST_B}/comments`), { params: Promise.resolve({ id: POST_B }) }),
      () => commentsRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/comments`, "POST", { body: "nice" }), { params: Promise.resolve({ id: POST_B }) }),
      () => messagesRoute.GET(makeReq("http://localhost/api/social/messages")),
      () => messagesRoute.POST(makeReq("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "hi" })),
      () => circlesRoute.GET(makeReq("http://localhost/api/social/circles")),
      () => circlesRoute.POST(makeReq("http://localhost/api/social/circles", "POST", { circleId: "sugar", join: true })),
    ];
    for (const run of gatedCalls) {
      const res = await run();
      expect(res.status).toBe(403);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await res.json()).error).toBe("adult_required");
    }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("enforces mutual block isolation and leaks zero canary user_id/birthDate/private secrets", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
    mocks.db!.tables["social.comments"].push({
      id: crypto.randomUUID(),
      post_id: POST_B,
      author_profile_id: PROF_B,
      body: "Canary comment B",
      spectrum_score: 80,
      status: "published",
      created_at: "2026-12-12T10:05:00Z",
    });
    mocks.db!.tables["social.conversations"].push({ id: CONV_AB, updated_at: "2026-12-12T10:10:00Z" });
    mocks.db!.tables["social.conversation_members"].push(
      { conversation_id: CONV_AB, profile_id: PROF_A, last_read_at: null },
      { conversation_id: CONV_AB, profile_id: PROF_B, last_read_at: null },
    );
    mocks.db!.tables["social.messages"].push({
      id: crypto.randomUUID(),
      conversation_id: CONV_AB,
      sender_profile_id: PROF_B,
      body: "Canary DM from B",
      shared_post_id: null,
      spectrum_score: 70,
      created_at: "2026-12-12T10:10:00Z",
    });

    // Block B from A via interact
    const blockRes = await interactRoute.POST(
      makeReq(`http://localhost/api/social/posts/${POST_B}/interact`, "POST", { action: "block" }),
      { params: Promise.resolve({ id: POST_B }) },
    );
    expect(blockRes.status).toBe(200);

    // Feed & Posts exclude B's canary post and never expose USER_B or DOB
    const feedRes = await feedRoute.GET(makeReq("http://localhost/api/social/feed"));
    expect(feedRes.status).toBe(200);
    const feedText = await feedRes.text();
    expect(feedText).not.toContain("Canary Secret B Post");
    expect(feedText).not.toContain(USER_B);
    expect(feedText).not.toContain("1990-07-07");

    const postsRes = await postsRoute.GET(makeReq("http://localhost/api/social/posts"));
    expect(postsRes.status).toBe(200);
    expect(await postsRes.text()).not.toContain("Canary Secret B Post");

    // Profile lookup, comments, interact, and DMs reject mutual block
    expect(
      (await handleRoute.GET(makeReq("http://localhost/api/social/profiles/canary_salty"), { params: Promise.resolve({ handle: "canary_salty" }) })).status,
    ).toBe(404);
    expect(
      (await commentsRoute.GET(makeReq(`http://localhost/api/social/posts/${POST_B}/comments`), { params: Promise.resolve({ id: POST_B }) })).status,
    ).toBe(404);
    expect(
      (await commentsRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/comments`, "POST", { body: "hi" }), { params: Promise.resolve({ id: POST_B }) })).status,
    ).toBe(404);
    expect(
      (await interactRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/interact`, "POST", { action: "like" }), { params: Promise.resolve({ id: POST_B }) })).status,
    ).toBe(404);
    expect(
      (await adaptRoute.GET(makeReq(`http://localhost/api/social/posts/${POST_B}/adapt`), { params: Promise.resolve({ id: POST_B }) })).status,
    ).toBe(404);
    expect(
      (await adaptRoute.POST(makeReq(`http://localhost/api/social/posts/${POST_B}/adapt`, "POST", { requestId: "req-blk", rulesToken: { rulesVersion: 0, evidenceVersion: 1 }, choices: [] }), { params: Promise.resolve({ id: POST_B }) })).status,
    ).toBe(404);

    const dmList = await messagesRoute.GET(makeReq("http://localhost/api/social/messages"));
    expect(await dmList.json()).toEqual({ conversations: [] });
    const dmSend = await messagesRoute.POST(
      makeReq("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "hello again" }),
    );
    expect(dmSend.status).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects foreign mediaPath ownership, removes quarantined media on 503 moderation failure, and fails closed", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
    const foreignRes = await postsRoute.POST(
      makeReq("http://localhost/api/social/posts", "POST", {
        kind: "photo",
        caption: "Trying someone else's storage path",
        mediaPath: `${PROF_B}/stolen.jpg`,
        mimeType: "image/jpeg",
        previewFramesBase64: ["aGVsbG8="],
        tribe: "sweet",
      }),
    );
    expect(foreignRes.status).toBe(400);

    const ownMedia = `${PROF_A}/quarantine-test.jpg`;
    mocks.db!.storageFiles.set(ownMedia, "aGVsbG8=");
    mocks.moderationUnavailable = true;

    const failPost = await postsRoute.POST(
      makeReq("http://localhost/api/social/posts", "POST", {
        kind: "photo",
        caption: "Fresh blueberry protein waffles",
        mediaPath: ownMedia,
        mimeType: "image/jpeg",
        previewFramesBase64: ["aGVsbG8="],
        tribe: "sweet",
      }),
    );
    expect(failPost.status).toBe(503);
    expect((await failPost.json()).error).toBe("moderation_unavailable");
    expect(mocks.db!.removedPaths).toContain(ownMedia);
    expect(mocks.db!.signedUrlCalls).toHaveLength(0);
    expect(mocks.db!.tables["social.posts"].filter((p) => p.author_profile_id === PROF_A)).toHaveLength(0);

    const failComment = await commentsRoute.POST(
      makeReq(`http://localhost/api/social/posts/${POST_B}/comments`, "POST", { body: "Nice bowl!" }),
      { params: Promise.resolve({ id: POST_B }) },
    );
    expect(failComment.status).toBe(503);

    mocks.db!.tables["social.dm_preferences"] = [
      { profile_id: PROF_B, allow_dms_from: "members", daily_cap: 20, cooldown_seconds: 30, updated_at: "2026-12-12T00:00:00Z" },
    ];
    const failDm = await messagesRoute.POST(
      makeReq("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_B, body: "Great workout!" }),
    );
    expect(failDm.status).toBe(503);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reads B's health answers only to hide B's weight badge, and never shows them to A", async () => {
    const badge = (public_profile_id: string) => ({
      public_profile_id, metric: "weight_milestone", label: "Weight milestone", display_value: "Lost 30 lbs",
      window_label: "Since November", as_of: "2026-12-12", consent_version: 1,
    });
    mocks.db!.tables["social.profile_badges"].push(badge(PROF_B));
    const view = async () => {
      const res = await handleRoute.GET(makeReq("http://localhost/api/social/profiles/canary_salty"),
        { params: Promise.resolve({ handle: "canary_salty" }) });
      expect(res.status).toBe(200);
      return res.text();
    };
    // A's own hold has no effect on B's badge.
    mocks.db!.tables["public.constraint_profiles"].push({ user_id: USER_A, conditions: ["Eating disorder recovery"] });
    expect(await view()).toContain("Lost 30 lbs");

    mocks.db!.tables["public.constraint_profiles"].push({
      user_id: USER_B, conditions: ["Eating disorder recovery canary-note"],
    });
    const held = await view();
    expect(held).not.toContain("Lost 30 lbs");
    expect(held).not.toContain("canary-note");
    expect(held).not.toContain(USER_B);
  });

  it("keeps Flex Chips strictly user-scoped and ignores HealthKit rows", async () => {
    mocks.db!.tables["public.social_metric_consents"].push(
      { user_id: USER_A, metric: "weight_milestone", enabled: true, consent_version: 1 },
      { user_id: USER_A, metric: "active_streak", enabled: true, consent_version: 1 },
    );
    // HealthKit weigh-ins + B's weigh-ins must be ignored
    mocks.db!.tables["public.weigh_ins"].push(
      { user_id: USER_A, local_date: "2026-11-01", value: 200, unit: "lb", source_kind: "healthkit" },
      { user_id: USER_A, local_date: "2026-12-10", value: 180, unit: "lb", source_kind: "healthkit" },
      { user_id: USER_B, local_date: "2026-11-01", value: 220, unit: "lb", source_kind: "manual" },
      { user_id: USER_B, local_date: "2026-12-10", value: 190, unit: "lb", source_kind: "manual" },
    );
    // HealthKit workouts (`source_id !== null`) must be ignored for streak
    mocks.db!.tables["public.health_workouts"].push({
      user_id: USER_A,
      source_id: "hk-canary-99",
      start_time: "2026-12-12T12:00:00Z",
      tz: "UTC",
      deleted_at: null,
    });

    const badges = await recomputeFlexChips(mocks.db!.client as never, USER_A, PROF_A, "2026-12-12");
    expect(badges).toEqual([]);
  });
});
