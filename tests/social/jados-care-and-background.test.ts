import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
type Filter =
  | { kind: "eq"; col: string; val: unknown }
  | { kind: "is"; col: string; val: unknown }
  | { kind: "gte"; col: string; val: unknown }
  | { kind: "lte"; col: string; val: unknown };

function matchesFilters(row: Row, filters: Filter[]): boolean {
  for (const f of filters) {
    const v = row[f.col];
    if (f.kind === "eq" && v !== f.val) return false;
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
    "public.user_settings": [],
    "public.user_dietary_profiles": [],
    "public.constraint_profiles": [],
    "public.social_accounts": [],
    "public.social_metric_consents": [],
    "public.weigh_ins": [],
    "public.care_accolades": [],
    "public.media_objects": [],
    "social.profiles": [],
    "social.profile_badges": [],
  };
  const buckets: Record<string, Set<string>> = {
    media: new Set<string>(),
    "social-media": new Set<string>(),
  };

  function makeBuilder(schema: string, table: string) {
    const key = `${schema}.${table}`;
    const filters: Filter[] = [];
    let mode: "select" | "upsert" | "delete" = "select";
    let payload: unknown = null;

    const execute = async (singleMode: "many" | "maybe") => {
      const store = tables[key] ?? (tables[key] = []);
      let outRows: Row[] = [];
      if (mode === "select") {
        outRows = store.filter((r) => matchesFilters(r, filters)).map((r) => ({ ...r }));
      } else if (mode === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const obj = (item ?? {}) as Row;
          store.push({ ...obj });
          outRows.push({ ...obj });
        }
      } else if (mode === "delete") {
        const kept: Row[] = [];
        for (const row of store) {
          if (matchesFilters(row, filters)) outRows.push({ ...row });
          else kept.push(row);
        }
        tables[key] = kept;
      }
      if (singleMode === "maybe") return { data: outRows[0] ?? null, error: null };
      return { data: outRows, error: null };
    };

    const builder: Record<string, unknown> = {
      select() { return builder; },
      upsert(val: unknown) { mode = "upsert"; payload = val; return builder; },
      delete() { mode = "delete"; return builder; },
      eq(col: string, val: unknown) { filters.push({ kind: "eq", col, val }); return builder; },
      is(col: string, val: unknown) { filters.push({ kind: "is", col, val }); return builder; },
      gte(col: string, val: unknown) { filters.push({ kind: "gte", col, val }); return builder; },
      lte(col: string, val: unknown) { filters.push({ kind: "lte", col, val }); return builder; },
      order() { return builder; },
      limit() { return builder; },
      maybeSingle() { return execute("maybe"); },
      then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
        return execute("many").then(onFulfilled, onRejected);
      },
    };
    return builder;
  }

  return {
    tables,
    buckets,
    client: {
      schema(schemaName: string) { return { from: (table: string) => makeBuilder(schemaName, table) }; },
      from(table: string) { return makeBuilder("public", table); },
      async rpc(fn: string) {
        if (fn === "care_accolades_sync") return { data: { granted: [] }, error: null };
        if (fn === "care_accolades_seen") return { data: 1, error: null };
        if (fn === "delete_account") return { data: { status: "deleted" }, error: null };
        return { data: null, error: null };
      },
      auth: {
        async getClaims() {
          return { data: { claims: { amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }] } }, error: null };
        },
        admin: {
          async deleteUser() { return { data: {}, error: null }; },
        },
      },
      storage: {
        from(bucketName: string) {
          const set = buckets[bucketName] ?? (buckets[bucketName] = new Set<string>());
          return {
            async list(prefix: string) {
              const out: Array<{ id: string; name: string }> = [];
              for (const full of set) {
                if (full.startsWith(`${prefix}/`)) {
                  out.push({ id: full, name: full.slice(prefix.length + 1) });
                }
              }
              return { data: out, error: null };
            },
            async remove(paths: string[]) {
              for (const p of paths) set.delete(p);
              return { data: [], error: null };
            },
            async createSignedUrl(path: string) {
              return { data: { signedUrl: `https://signed.local/${bucketName}/${path}` }, error: null };
            },
          };
        },
      },
    },
  };
}

const MINOR_USER = "10000000-0000-4000-8000-000000000201";
const OTHER_USER = "20000000-0000-4000-8000-000000000202";
const MINOR_PROF = "11000000-0000-4000-8000-000000000201";
const OTHER_ENTRY = "33000000-0000-4000-8000-000000000203";

const state = vi.hoisted(() => ({
  activeUser: "10000000-0000-4000-8000-000000000201",
  authError: null as null | "unauth" | "mismatch",
  db: null as ReturnType<typeof createMockDb> | null,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (state.authError === "unauth") throw new actual.HttpError(401, "unauthorized", "Sign in required.");
      if (state.authError === "mismatch") throw new actual.HttpError(409, "account_mismatch", "Mismatch.");
      return { userId: state.activeUser, client: state.db!.client };
    }),
  };
});

vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => state.db!.client),
}));

import * as careAccoladesRoute from "@/app/api/care/accolades/route";
import * as careAccoladesSeenRoute from "@/app/api/care/accolades/seen/route";
import * as mediaThumbnailRoute from "@/app/api/media/thumbnail/route";
import { deleteAccount } from "@/lib/server/account-delete";
import { recomputeFlexChips } from "@/lib/server/flex-chips";
import { resetRateLimits } from "@/lib/server/ratelimit";

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Care accolades, private media isolation, and background lifecycle boundaries", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = MINOR_USER;
    state.authError = null;

    state.db.tables["public.user_settings"].push({
      user_id: MINOR_USER,
      time_zone: "UTC",
      birth_year: 2011,
    });
    state.db.tables["public.user_dietary_profiles"].push({
      user_id: MINOR_USER,
      profile_id: "minor_under_18",
      source: "self",
    });
    state.db.tables["public.care_accolades"].push({
      user_id: MINOR_USER,
      key: "first-meal",
      version: 1,
      earned_at: "2026-12-12T10:00:00Z",
      evidence: {},
      seen_at: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("denies unauthenticated (401) and cross-account mismatch (409) on care accolades and hides another account's media thumbnail", async () => {
    state.authError = "unauth";
    expect((await careAccoladesRoute.GET(req("http://localhost/api/care/accolades"))).status).toBe(401);
    expect((await careAccoladesSeenRoute.POST(req("http://localhost/api/care/accolades/seen", "POST", { keys: ["first-meal"] }))).status).toBe(401);

    state.authError = "mismatch";
    expect((await careAccoladesRoute.GET(req("http://localhost/api/care/accolades"))).status).toBe(409);

    // Another account's private meal thumbnail is never signed or exposed
    state.authError = null;
    state.db!.tables["public.media_objects"].push({
      path: `media/${OTHER_USER}/11111111-1111-4111-8111-111111111111.jpg`,
      user_id: OTHER_USER,
      entry_id: OTHER_ENTRY,
      kind: "image",
      deleted_at: null,
      created_at: "2026-12-12T10:00:00Z",
    });
    const thumbRes = await mediaThumbnailRoute.GET(
      req(`http://localhost/api/media/thumbnail?entry=${OTHER_ENTRY}`),
    );
    expect(thumbRes.status).toBe(200);
    expect(await thumbRes.json()).toEqual({ url: null });
  });

  it.fails("JF-009a: GET /api/care/accolades must deny 403 for minor_under_18 / missing affirmation / opted-out accounts under 07a", async () => {
    const res = await careAccoladesRoute.GET(req("http://localhost/api/care/accolades"));
    expect(res.status).toBe(403);
  });

  it.fails("JF-009b: POST /api/care/accolades/seen must deny 403 for minor_under_18 / missing affirmation / opted-out accounts under 07a", async () => {
    const res = await careAccoladesSeenRoute.POST(
      req("http://localhost/api/care/accolades/seen", "POST", { keys: ["first-meal"] }),
    );
    expect(res.status).toBe(403);
  });

  it.fails("JF-010a: deleteAccount must remove social-media/<publicProfileId> objects alongside private media/<userId> objects", async () => {
    const privatePath = `${MINOR_USER}/plate.jpg`;
    const socialPath = `${MINOR_PROF}/community-photo.jpg`;
    state.db!.buckets["media"].add(privatePath);
    state.db!.buckets["social-media"].add(socialPath);
    state.db!.tables["social.profiles"].push({
      public_profile_id: MINOR_PROF,
      user_id: MINOR_USER,
      handle: "del_user",
      display_name: "Del",
      is_adult: true,
      is_active: true,
    });

    await deleteAccount(state.db!.client as never, MINOR_USER);
    expect(state.db!.buckets["media"].has(privatePath)).toBe(false);
    expect(state.db!.buckets["social-media"].has(socialPath)).toBe(false);
  });

  it.fails("JF-010c: recomputeFlexChips must suppress weight_milestone when account has an eating_disorder rate hold", async () => {
    state.db!.tables["public.constraint_profiles"].push({
      user_id: OTHER_USER,
      conditions: ["Eating disorder recovery"],
    });
    state.db!.tables["public.user_dietary_profiles"].push({
      user_id: OTHER_USER,
      profile_id: "eating_disorder_recovery",
    });
    state.db!.tables["public.social_metric_consents"].push({
      user_id: OTHER_USER,
      metric: "weight_milestone",
      enabled: true,
      consent_version: 1,
    });
    state.db!.tables["public.weigh_ins"].push(
      { user_id: OTHER_USER, local_date: "2026-06-01", value: 180, unit: "lb", source_kind: "manual" },
      { user_id: OTHER_USER, local_date: "2026-12-01", value: 165, unit: "lb", source_kind: "manual" },
    );

    const badges = await recomputeFlexChips(state.db!.client as never, OTHER_USER, MINOR_PROF, "2026-12-12");
    expect(badges.some((b) => b.metric === "weight_milestone")).toBe(false);
  });
});
