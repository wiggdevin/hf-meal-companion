import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
type Filter =
  | { kind: "eq"; col: string; val: unknown }
  | { kind: "in"; col: string; val: unknown[] }
  | { kind: "is"; col: string; val: unknown }
  | { kind: "not"; col: string; op: string; val: unknown }
  | { kind: "gte"; col: string; val: unknown }
  | { kind: "lte"; col: string; val: unknown }
  | { kind: "lt"; col: string; val: unknown }
  | { kind: "gt"; col: string; val: unknown };

function matchesFilters(row: Row, filters: Filter[]): boolean {
  for (const f of filters) {
    const v = row[f.col];
    if (f.kind === "eq" && v !== f.val) return false;
    if (f.kind === "in" && !f.val.includes(v)) return false;
    if (f.kind === "is") {
      if (f.val === null && v !== null && v !== undefined) return false;
      if (f.val !== null && v !== f.val) return false;
    }
    if (f.kind === "not" && f.op === "is") {
      if (f.val === null && (v === null || v === undefined)) return false;
    }
    if (f.kind === "gte" && !(String(v ?? "") >= String(f.val))) return false;
    if (f.kind === "lte" && !(String(v ?? "") <= String(f.val))) return false;
    if (f.kind === "lt" && !(String(v ?? "") < String(f.val))) return false;
    if (f.kind === "gt" && !(String(v ?? "") > String(f.val))) return false;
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
    "social.posts": [],
    "social.profile_badges": [],
    "social.follows": [],
  };
  const buckets: Record<string, Set<string>> = {
    media: new Set<string>(),
    "social-media": new Set<string>(),
  };
  const bucketCreatedAt = new Map<string, string>();
  const failRemoveBuckets = new Set<string>();
  const failListPrefixes = new Set<string>();
  const missingBuckets = new Set<string>();
  const rpcCalls: string[] = [];

  function makeBuilder(schema: string, table: string) {
    const key = `${schema}.${table}`;
    const filters: Filter[] = [];
    let mode: "select" | "upsert" | "delete" = "select";
    let payload: unknown = null;
    let rangeBounds: [number, number] | null = null;
    let ordered = false;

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
      // Postgres may return an unordered set in any order, so each unordered page starts elsewhere.
      if (rangeBounds && !ordered) outRows = [...outRows.slice(rangeBounds[0]), ...outRows.slice(0, rangeBounds[0])];
      if (rangeBounds) outRows = outRows.slice(rangeBounds[0], rangeBounds[1] + 1);
      if (singleMode === "maybe") return { data: outRows[0] ?? null, error: null };
      return { data: outRows, error: null };
    };

    const builder: Record<string, unknown> = {
      select() { return builder; },
      upsert(val: unknown) { mode = "upsert"; payload = val; return builder; },
      delete() { mode = "delete"; return builder; },
      eq(col: string, val: unknown) { filters.push({ kind: "eq", col, val }); return builder; },
      in(col: string, val: unknown[]) { filters.push({ kind: "in", col, val }); return builder; },
      is(col: string, val: unknown) { filters.push({ kind: "is", col, val }); return builder; },
      not(col: string, op: string, val: unknown) { filters.push({ kind: "not", col, op, val }); return builder; },
      gte(col: string, val: unknown) { filters.push({ kind: "gte", col, val }); return builder; },
      lte(col: string, val: unknown) { filters.push({ kind: "lte", col, val }); return builder; },
      lt(col: string, val: unknown) { filters.push({ kind: "lt", col, val }); return builder; },
      gt(col: string, val: unknown) { filters.push({ kind: "gt", col, val }); return builder; },
      order() { ordered = true; return builder; },
      limit() { return builder; },
      range(from: number, to: number) { rangeBounds = [from, to]; return builder; },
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
    bucketCreatedAt,
    failRemoveBuckets,
    failListPrefixes,
    missingBuckets,
    rpcCalls,
    client: {
      schema(schemaName: string) { return { from: (table: string) => makeBuilder(schemaName, table) }; },
      from(table: string) { return makeBuilder("public", table); },
      async rpc(fn: string) {
        rpcCalls.push(fn);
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
            async list(prefix: string, opts?: { limit?: number; offset?: number }) {
              if (missingBuckets.has(bucketName)) return { data: null, error: { message: "Bucket not found" } };
              if (failListPrefixes.has(prefix)) return { data: null, error: { message: "list failed" } };
              const offset = opts?.offset ?? 0;
              const limit = opts?.limit ?? 1000;
              if (prefix === "") {
                const folders = [...new Set([...set].map((full) => full.split("/")[0]).filter(Boolean))];
                return {
                  data: folders.slice(offset, offset + limit).map((name) => ({ id: null, name })),
                  error: null,
                };
              }
              const out: Array<{ id: string; name: string; created_at: string }> = [];
              for (const full of set) {
                if (full.startsWith(`${prefix}/`)) {
                  out.push({
                    id: full,
                    name: full.slice(prefix.length + 1),
                    created_at: bucketCreatedAt.get(`${bucketName}:${full}`) ?? "2026-12-10T00:00:00Z",
                  });
                }
              }
              return { data: out.slice(offset, offset + limit), error: null };
            },
            async remove(paths: string[]) {
              if (failRemoveBuckets.has(bucketName)) {
                return { data: null, error: { message: `${bucketName} remove failed` } };
              }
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
import * as mediaSweepRoute from "@/app/api/jobs/media-sweep/route";
import * as mediaThumbnailRoute from "@/app/api/media/thumbnail/route";
import { deleteAccount } from "@/lib/server/account-delete";
import { recomputeFlexChips } from "@/lib/server/flex-chips";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { hydrateProfiles } from "@/lib/server/social-store";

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
    vi.unstubAllEnvs();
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

  it("JF-010a: deleteAccount must remove social-media/<publicProfileId> objects alongside private media/<userId> objects", async () => {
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

  it("JF-010a: deleteAccount stops with 503 storage_unavailable before delete_account RPC when social-media removal fails", async () => {
    const socialPath = `${MINOR_PROF}/community-photo.jpg`;
    state.db!.buckets["social-media"].add(socialPath);
    state.db!.failRemoveBuckets.add("social-media");
    state.db!.tables["social.profiles"].push({
      public_profile_id: MINOR_PROF,
      user_id: MINOR_USER,
      handle: "del_user",
      display_name: "Del",
      is_adult: true,
      is_active: true,
    });

    await expect(deleteAccount(state.db!.client as never, MINOR_USER)).rejects.toMatchObject({
      status: 503,
      code: "storage_unavailable",
    });
    expect(state.db!.rpcCalls).not.toContain("delete_account");
    expect(state.db!.buckets["social-media"].has(socialPath)).toBe(true);
  });

  it("JF-010a: media-sweep removes abandoned and orphaned social-media objects while preserving live media and counting storage failures", async () => {
    vi.stubEnv("CRON_SECRET", "sweep-secret");
    const activeProf = "22000000-0000-4000-8000-000000000202";
    const deletedProf = "99000000-0000-4000-8000-000000000209";
    const liveAvatar = `${activeProf}/avatar.jpg`;
    const livePostMedia = `${activeProf}/post-live.jpg`;
    const freshDraft = `${activeProf}/fresh-upload.jpg`;
    const staleDraft = `${activeProf}/abandoned-upload.jpg`;
    const deletedAccountFile = `${deletedProf}/leftover.jpg`;

    state.db!.tables["social.profiles"].push({
      public_profile_id: activeProf,
      user_id: OTHER_USER,
      handle: "active_user",
      display_name: "Active",
      avatar_path: liveAvatar,
      is_adult: true,
      is_active: true,
    });
    state.db!.tables["social.posts"].push({
      id: "post-live",
      author_profile_id: activeProf,
      media_path: livePostMedia,
      poster_path: null,
      status: "published",
    });

    for (const p of [liveAvatar, livePostMedia, freshDraft, staleDraft, deletedAccountFile]) {
      state.db!.buckets["social-media"].add(p);
    }
    state.db!.bucketCreatedAt.set(`social-media:${freshDraft}`, "2026-12-12T17:30:00.000Z");
    state.db!.bucketCreatedAt.set(`social-media:${staleDraft}`, "2026-12-10T00:00:00.000Z");
    state.db!.bucketCreatedAt.set(`social-media:${deletedAccountFile}`, "2026-12-10T17:50:00.000Z");

    const res = await mediaSweepRoute.POST(
      new Request("https://app.test/api/jobs/media-sweep", {
        method: "POST",
        headers: { authorization: "Bearer sweep-secret" },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ swept: 2, failed: 0 });
    expect(state.db!.buckets["social-media"].has(liveAvatar)).toBe(true);
    expect(state.db!.buckets["social-media"].has(livePostMedia)).toBe(true);
    expect(state.db!.buckets["social-media"].has(freshDraft)).toBe(true);
    expect(state.db!.buckets["social-media"].has(staleDraft)).toBe(false);
    expect(state.db!.buckets["social-media"].has(deletedAccountFile)).toBe(false);

    // Storage removal error increments `failed` like private media sweep does
    const failingOrphan = `${deletedProf}/stuck.jpg`;
    state.db!.buckets["social-media"].add(failingOrphan);
    state.db!.failRemoveBuckets.add("social-media");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failRes = await mediaSweepRoute.POST(
        new Request("https://app.test/api/jobs/media-sweep", {
          method: "POST",
          headers: { authorization: "Bearer sweep-secret" },
        }),
      );
      expect(failRes.status).toBe(200);
      expect(await failRes.json()).toEqual({ swept: 0, failed: 1, incomplete: true });
      expect(state.db!.buckets["social-media"].has(failingOrphan)).toBe(true);
    } finally {
      errSpy.mockRestore();
    }
  });

  function sweepNow() {
    vi.stubEnv("CRON_SECRET", "sweep-secret");
    return mediaSweepRoute.POST(new Request("https://app.test/api/jobs/media-sweep", {
      method: "POST",
      headers: { authorization: "Bearer sweep-secret" },
    }));
  }

  it("JF-010a: media-sweep keeps the media of posts of every status, past the first page of posts", async () => {
    state.db!.tables["social.profiles"].push({ public_profile_id: MINOR_PROF, user_id: OTHER_USER, avatar_path: null });
    const bucket = state.db!.buckets["social-media"];
    const held: string[] = [];
    for (let i = 0; i < 1500; i += 1) {
      state.db!.tables["social.posts"].push({
        id: `post-${i}`, author_profile_id: MINOR_PROF, poster_path: null, status: "published",
        media_path: `${MINOR_PROF}/post-${i}.jpg`,
      });
    }
    for (const status of ["removed", "rejected", "pending_review"]) {
      held.push(`${MINOR_PROF}/${status}.jpg`, `${MINOR_PROF}/${status}-poster.jpg`);
      state.db!.tables["social.posts"].push({
        id: `post-${status}`, author_profile_id: MINOR_PROF, status,
        media_path: `${MINOR_PROF}/${status}.jpg`, poster_path: `${MINOR_PROF}/${status}-poster.jpg`,
      });
    }
    held.push(`${MINOR_PROF}/post-0.jpg`, `${MINOR_PROF}/post-999.jpg`, `${MINOR_PROF}/post-1499.jpg`);
    for (const path of held) bucket.add(path);
    bucket.add(`${MINOR_PROF}/orphan.jpg`);

    expect(await (await sweepNow()).json()).toEqual({ swept: 1, failed: 0 });
    expect([...bucket].sort()).toEqual([...held].sort());
  });

  it("JF-010a: media-sweep keeps a fresh file in a folder with no profile row, and clears it after 24 hours", async () => {
    state.db!.tables["social.profiles"].push({ public_profile_id: MINOR_PROF, user_id: OTHER_USER, avatar_path: null });
    const firstUpload = "99000000-0000-4000-8000-000000000209/first-upload.jpg";
    state.db!.buckets["social-media"].add(firstUpload);
    state.db!.bucketCreatedAt.set(`social-media:${firstUpload}`, "2026-12-12T17:50:00.000Z");
    expect(await (await sweepNow()).json()).toEqual({ swept: 0, failed: 0 });
    expect(state.db!.buckets["social-media"].has(firstUpload)).toBe(true);

    vi.setSystemTime(new Date("2026-12-13T18:00:00.000Z"));
    expect(await (await sweepNow()).json()).toEqual({ swept: 1, failed: 0 });
  });

  it("JF-010a: media-sweep deletes nothing when folders exist but no social profile can be read", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    state.db!.buckets["social-media"].add(`${MINOR_PROF}/old.jpg`);
    expect(await (await sweepNow()).json()).toEqual({ swept: 0, failed: 0, incomplete: true });
    expect(state.db!.buckets["social-media"].size).toBe(1);
    errSpy.mockRestore();
  });

  it("JF-010a: one folder that cannot be listed stops neither the other folders nor the Undo scrub", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = "10000000-0000-4000-8000-00000000dead";
    state.db!.tables["social.profiles"].push({ public_profile_id: MINOR_PROF, user_id: OTHER_USER, avatar_path: null });
    state.db!.buckets["social-media"].add(`${broken}/old.jpg`);
    state.db!.buckets["social-media"].add(`${MINOR_PROF}/orphan.jpg`);
    state.db!.failListPrefixes.add(broken);
    expect(await (await sweepNow()).json()).toEqual({ swept: 1, failed: 0, incomplete: true });
    expect([...state.db!.buckets["social-media"]]).toEqual([`${broken}/old.jpg`]);
    expect(state.db!.rpcCalls).toContain("scrub_coach_action_undos");
    errSpy.mockRestore();
  });

  it("JF-010a: deleteAccount works where the social-media bucket does not exist", async () => {
    state.db!.tables["public.social_accounts"].push({ user_id: MINOR_USER, public_profile_id: MINOR_PROF });
    state.db!.missingBuckets.add("social-media");
    await deleteAccount(state.db!.client as never, MINOR_USER);
    expect(state.db!.rpcCalls).toContain("delete_account");
  });

  it("JF-010a: deleteAccount never removes the folder of another account's profile named in social_accounts", async () => {
    const theirs = "22000000-0000-4000-8000-000000000202";
    state.db!.tables["social.profiles"].push({ public_profile_id: theirs, user_id: OTHER_USER });
    state.db!.tables["public.social_accounts"].push({ user_id: MINOR_USER, public_profile_id: theirs });
    state.db!.buckets["social-media"].add(`${theirs}/photo.jpg`);
    await deleteAccount(state.db!.client as never, MINOR_USER);
    expect(state.db!.buckets["social-media"].has(`${theirs}/photo.jpg`)).toBe(true);
  });

  it("JF-010c: other people stop seeing a stored weight badge as soon as its owner has a hold", async () => {
    const other = "22000000-0000-4000-8000-000000000202";
    const badge = (id: string, metric: string) => ({
      public_profile_id: id, metric, label: metric, display_value: "x", window_label: "w",
      as_of: "2026-12-12", consent_version: 1,
    });
    const profile = (id: string, userId: string) => ({
      public_profile_id: id, user_id: userId, handle: `h_${id.slice(0, 2)}`, display_name: "N", bio: "",
      tribe: "sweet", city: null, is_adult: true, is_active: true,
    });
    const THIRD_USER = "30000000-0000-4000-8000-000000000203";
    state.db!.tables["public.social_accounts"].push(
      { user_id: OTHER_USER, public_profile_id: MINOR_PROF, adult_verified: true, social_opted_in: true },
      { user_id: THIRD_USER, public_profile_id: other, adult_verified: true, social_opted_in: true },
    );
    state.db!.tables["social.profiles"].push(profile(MINOR_PROF, OTHER_USER), profile(other, THIRD_USER));
    state.db!.tables["social.profile_badges"].push(
      badge(MINOR_PROF, "weight_milestone"), badge(MINOR_PROF, "active_streak"), badge(other, "weight_milestone"));
    const shown = async () => {
      const map = await hydrateProfiles(state.db!.client as never, [MINOR_PROF, other], null);
      return [MINOR_PROF, other].map((id) => map.get(id)!.badges.map((b) => b.metric));
    };
    expect(await shown()).toEqual([["weight_milestone", "active_streak"], ["weight_milestone"]]);

    state.db!.tables["public.user_dietary_profiles"].push({
      user_id: OTHER_USER, profile_id: "eating_disorder_recovery", source: "self_selected",
    });
    expect(await shown()).toEqual([["active_streak"], ["weight_milestone"]]);

    // A check that cannot be made hides every weight figure and keeps the rest.
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const from = state.db!.client.from;
    state.db!.client.from = (table: string) => {
      if (table === "constraint_profiles") throw new Error("down");
      return from(table);
    };
    expect(await shown()).toEqual([["active_streak"], []]);
    errSpy.mockRestore();
  });

  it("JF-010c: recomputeFlexChips must suppress weight_milestone when account has an eating_disorder rate hold", async () => {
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
    state.db!.tables["social.profile_badges"].push({
      public_profile_id: MINOR_PROF,
      metric: "weight_milestone",
      label: "Weight milestone",
      display_value: "Lost 15 lbs since June",
      window_label: "Since June",
      as_of: "2026-12-01",
      consent_version: 1,
    });

    const badges = await recomputeFlexChips(state.db!.client as never, OTHER_USER, MINOR_PROF, "2026-12-12");
    expect(badges.some((b) => b.metric === "weight_milestone")).toBe(false);
    expect(state.db!.tables["social.profile_badges"].some((b) => b.metric === "weight_milestone")).toBe(false);
  });
});
