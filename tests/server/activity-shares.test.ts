import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GET, POST } from "@/app/api/training/shares/route";
import { ownedShareIds, type ShareRow } from "@/lib/server/activity-share-store";
import type { SharePreview } from "@/lib/training/shares";

const OWNER = "11111111-1111-4111-8111-111111111111";
const VIEWER = "22222222-2222-4222-8222-222222222222";
const OUTSIDER = "33333333-3333-4333-8333-333333333333";
const OWNER_PROFILE = "aaaaaaaa-1111-4111-8111-111111111111";
const VIEWER_PROFILE = "bbbbbbbb-2222-4222-8222-222222222222";
const OUTSIDER_PROFILE = "cccccccc-3333-4333-8333-333333333333";
const LIFT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const TRACK_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const SHARE_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const URL_BASE = "https://app.test/api/training/shares";

type AccountState = {
  user_id: string;
  public_profile_id: string;
  adult_verified: boolean;
  adult_birth_date: string | null;
  adult_verified_at: string | null;
  tribe: "sweet" | "salty" | null;
  social_opted_in: boolean;
  updated_at: string;
};

type ProfileState = {
  user_id: string;
  public_profile_id: string;
  handle: string;
  display_name: string;
  bio: string;
  avatar_path: string | null;
  tribe: "sweet" | "salty";
  city: string | null;
  is_adult: boolean;
  is_active: boolean;
};

type BlockRow = { blocker_profile_id: string; blocked_profile_id: string };
type StoredShare = ShareRow & { revoked_at: string | null; created_at: string };

const state = vi.hoisted(() => ({
  currentUserId: "11111111-1111-4111-8111-111111111111",
  accounts: new Map<string, AccountState>(),
  profiles: new Map<string, ProfileState>(),
  dietaryProfiles: new Map<string, { profile_id: string; source: string | null }[]>(),
  settings: new Map<string, Record<string, unknown>>(),
  blocks: [] as BlockRow[],
  blockQueries: 0,
  liveWorkouts: new Map<string, { id: string; user_id: string; request_id: string | null; deleted_at: string | null }>(),
  tracksTableMissing: false,
  tracks: new Map<string, { user_id: string; workout_id: string; track: unknown }>(),
  shares: new Map<string, StoredShare>(),
  sharesError: null as { code?: string; message?: string } | null,
  rateLimit: vi.fn(),
}));

function makeAdultAccount(userId: string, profileId: string, overrides: Partial<AccountState> = {}): AccountState {
  return {
    user_id: userId,
    public_profile_id: profileId,
    adult_verified: true,
    adult_birth_date: "1990-01-01",
    adult_verified_at: "2026-01-01T00:00:00Z",
    tribe: "sweet",
    social_opted_in: true,
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeProfile(userId: string, profileId: string, handle: string, overrides: Partial<ProfileState> = {}): ProfileState {
  return {
    user_id: userId,
    public_profile_id: profileId,
    handle,
    display_name: handle,
    bio: "",
    avatar_path: null,
    tribe: "sweet",
    city: null,
    is_adult: true,
    is_active: true,
    ...overrides,
  };
}

function makeQuery(table: string, schemaName = "public") {
  const filters: { op: string; col: string; val: unknown }[] = [];
  let orExpr: string | null = null;

  const exec = (): { data: unknown; error: { code?: string; message?: string } | null } => {
    const eq = (col: string) => filters.find((f) => f.op === "eq" && f.col === col)?.val;
    const isNull = (col: string) => filters.some((f) => f.op === "is" && f.col === col && f.val === null);

    if (schemaName === "public" && table === "social_accounts") {
      const uid = String(eq("user_id") ?? "");
      return { data: state.accounts.get(uid) ?? null, error: null };
    }
    if (schemaName === "public" && table === "user_settings") {
      const uid = String(eq("user_id") ?? "");
      return { data: state.settings.get(uid) ?? { user_id: uid, time_zone: "UTC" }, error: null };
    }
    if (schemaName === "public" && table === "user_dietary_profiles") {
      const uid = String(eq("user_id") ?? "");
      return { data: state.dietaryProfiles.get(uid) ?? [], error: null };
    }
    if (schemaName === "public" && table === "health_workouts") {
      const uid = String(eq("user_id") ?? "");
      const id = eq("id");
      const reqId = eq("request_id");
      const hit = [...state.liveWorkouts.values()].find((w) => {
        if (w.user_id !== uid) return false;
        if (isNull("deleted_at") && w.deleted_at !== null) return false;
        if (id !== undefined && w.id !== id) return false;
        if (reqId !== undefined && w.request_id !== reqId) return false;
        return true;
      });
      return { data: hit ? { id: hit.id } : null, error: null };
    }
    if (schemaName === "public" && table === "workout_tracks") {
      if (state.tracksTableMissing) {
        return { data: null, error: { code: "42P01", message: 'relation "public.workout_tracks" does not exist' } };
      }
      const uid = String(eq("user_id") ?? "");
      const wid = eq("workout_id");
      const matches = [...state.tracks.values()].filter((t) => {
        if (t.user_id !== uid) return false;
        if (wid !== undefined && t.workout_id !== wid) return false;
        const w = state.liveWorkouts.get(t.workout_id);
        return Boolean(w && w.deleted_at === null);
      });
      return { data: wid !== undefined ? (matches[0] ?? null) : matches, error: null };
    }
    if (schemaName === "social" && table === "profiles") {
      const uid = eq("user_id");
      const handle = eq("handle");
      const active = eq("is_active");
      const adult = eq("is_adult");
      const hit = [...state.profiles.values()].find((p) => {
        if (uid !== undefined && p.user_id !== uid) return false;
        if (handle !== undefined && p.handle !== handle) return false;
        if (active !== undefined && p.is_active !== active) return false;
        if (adult !== undefined && p.is_adult !== adult) return false;
        return true;
      });
      return { data: hit ?? null, error: null };
    }
    if (schemaName === "social" && table === "blocks") {
      state.blockQueries += 1;
      const matches = state.blocks.filter((b) => {
        if (!orExpr) return true;
        return orExpr.split(",").some((part) => {
          const [col, , val] = part.split(".");
          return (col === "blocker_profile_id" && b.blocker_profile_id === val)
            || (col === "blocked_profile_id" && b.blocked_profile_id === val);
        });
      });
      return { data: matches, error: null };
    }
    if (schemaName === "social" && table === "activity_shares") {
      if (state.sharesError) {
        return { data: null, error: state.sharesError };
      }
      const id = eq("id");
      const ownerId = eq("owner_id");
      const rows = [...state.shares.values()].filter((s) => {
        if (isNull("revoked_at") && s.revoked_at !== null) return false;
        if (id !== undefined && s.id !== id) return false;
        if (ownerId !== undefined && s.owner_id !== ownerId) return false;
        if (orExpr) {
          const ok = orExpr.split(",").some((part) => {
            const [col, , val] = part.split(".");
            return (col === "owner_id" && s.owner_id === val) || (col === "viewer_id" && s.viewer_id === val);
          });
          if (!ok) return false;
        }
        return true;
      });
      return { data: id !== undefined ? (rows[0] ?? null) : rows, error: null };
    }
    return { data: [], error: null };
  };

  const builder = {
    select: () => builder,
    eq: (col: string, val: unknown) => { filters.push({ op: "eq", col, val }); return builder; },
    is: (col: string, val: unknown) => { filters.push({ op: "is", col, val }); return builder; },
    or: (expr: string) => { orExpr = expr; return builder; },
    order: () => builder,
    limit: () => builder,
    range: () => Promise.resolve(exec()),
    maybeSingle: () => Promise.resolve(exec()),
    then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => Promise.resolve(exec()).then(resolve, reject),
  };
  return builder;
}

function makeFakeClient(): SupabaseClient {
  const rpcHandler = (schemaName: string) => (fn: string, args: Record<string, unknown>) => {
    if (schemaName === "social" && fn === "revoke_activity_share") {
      const share = state.shares.get(String(args.p_id));
      if (!share || share.owner_id !== String(args.p_user_id)) {
        return Promise.resolve({ data: null, error: { code: "P0001", message: "not_found" } });
      }
      share.revoked_at = share.revoked_at ?? new Date().toISOString();
      return Promise.resolve({ data: null, error: null });
    }
    if (schemaName === "social" && fn === "react_activity_share") {
      const share = state.shares.get(String(args.p_id));
      if (!share || share.viewer_id !== String(args.p_user_id) || share.revoked_at !== null) {
        return Promise.resolve({ data: null, error: { code: "P0001", message: "not_found" } });
      }
      if (args.p_action === "kudos") share.kudos = true;
      if (args.p_action === "copy") share.copied = true;
      return Promise.resolve({
        data: [{
          out_id: share.id,
          out_owner_id: share.owner_id,
          out_viewer_id: share.viewer_id,
          out_source_kind: share.source_kind,
          out_source_id: share.source_id,
          out_revision: share.revision,
          out_preview: share.preview,
          out_kudos: share.kudos,
          out_copied: share.copied,
        }],
        error: null,
      });
    }
    return Promise.resolve({ data: null, error: { code: "42883", message: "missing" } });
  };

  return {
    auth: {
      getClaims: () => Promise.resolve({ data: { claims: { sub: state.currentUserId } }, error: null }),
    },
    from: (table: string) => makeQuery(table, "public"),
    schema: (schemaName: string) => ({
      from: (table: string) => makeQuery(table, schemaName),
      rpc: rpcHandler(schemaName),
    }),
    rpc: rpcHandler("public"),
  } as unknown as SupabaseClient;
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => makeFakeClient() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => makeFakeClient() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...args: unknown[]) => state.rateLimit(...args) }));
vi.mock("@/lib/server/training-sessions", () => ({
  listSessions: vi.fn(async () => ({
    active: null,
    recent: [{
      id: LIFT_ID,
      kind: "lift",
      status: "finished",
      title: "Private lift canary",
      startedAt: "2026-12-11T09:00:00Z",
    }],
  })),
  getSession: vi.fn(async (_client: unknown, _userId: string, id: string) => ({
    id,
    kind: "lift",
    status: "finished",
    rev: 1,
    sets: [{ id: "s1", exercise: "Row", done: true, removedAt: null }],
    details: { notes: "Private note canary" },
  })),
}));

const reqHeaders = (userId: string) => ({ "x-smc-account": userId });
const get = (userId: string, query = "") => {
  state.currentUserId = userId;
  return GET(new Request(`${URL_BASE}${query}`, { headers: reqHeaders(userId) }));
};
const post = (userId: string, body: unknown) => {
  state.currentUserId = userId;
  return POST(new Request(URL_BASE, {
    method: "POST",
    headers: { ...reqHeaders(userId), "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));
};

function seedShare(overrides: Partial<StoredShare> = {}): StoredShare {
  const preview: SharePreview = {
    kind: "lift",
    owner: "alice_owner",
    viewer: "bob_viewer",
    segments: [],
    exercises: ["Row"],
    distanceM: null,
  };
  const row: StoredShare = {
    id: SHARE_ID,
    owner_id: OWNER,
    viewer_id: VIEWER,
    source_kind: "lift",
    source_id: LIFT_ID,
    revision: "a".repeat(64),
    preview,
    kudos: false,
    copied: false,
    revoked_at: null,
    created_at: "2026-12-13T10:00:00Z",
    ...overrides,
  };
  state.shares.set(row.id, row);
  return row;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  state.accounts.clear();
  state.profiles.clear();
  state.dietaryProfiles.clear();
  state.settings.clear();
  state.blocks = [];
  state.blockQueries = 0;
  state.liveWorkouts.clear();
  state.tracksTableMissing = false;
  state.tracks.clear();
  state.shares.clear();
  state.sharesError = null;
  state.rateLimit.mockReset();

  state.accounts.set(OWNER, makeAdultAccount(OWNER, OWNER_PROFILE));
  state.accounts.set(VIEWER, makeAdultAccount(VIEWER, VIEWER_PROFILE));
  state.accounts.set(OUTSIDER, makeAdultAccount(OUTSIDER, OUTSIDER_PROFILE));
  state.profiles.set(OWNER, makeProfile(OWNER, OWNER_PROFILE, "alice_owner"));
  state.profiles.set(VIEWER, makeProfile(VIEWER, VIEWER_PROFILE, "bob_viewer"));
  state.profiles.set(OUTSIDER, makeProfile(OUTSIDER, OUTSIDER_PROFILE, "carol_outsider"));
  state.liveWorkouts.set(LIFT_ID, {
    id: "99999999-9999-4999-8999-999999999999",
    user_id: OWNER,
    request_id: `training:${LIFT_ID}`,
    deleted_at: null,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("/api/training/shares production route & payload validation", () => {
  it("runs in production without any demo or dev env gate and sets Cache-Control: no-store", async () => {
    const res = await get(OWNER);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const json = await res.json();
    expect(json.handle).toBe("alice_owner");
    expect(json.choices).toHaveLength(1);
    expect(state.rateLimit).toHaveBeenCalledWith(`training:shares:read:${OWNER}`, 120, 60);
  });

  it("rejects extra fields, supplied previews, identity fields, and oversized bodies without echoing canaries", async () => {
    const draft = { kind: "lift", id: LIFT_ID, viewer: "bob_viewer" };
    for (const data of [
      { action: "preview", draft: { ...draft, notes: "canary" } },
      { action: "share", draft, revision: "a".repeat(64), requestId: SHARE_ID, preview: { segments: [] } },
      { action: "revoke", id: SHARE_ID, owner_id: OWNER },
    ]) {
      const res = await post(OWNER, data);
      expect(res.status).toBe(400);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(await res.text()).not.toContain("canary");
    }
    const oversized = await post(OWNER, "x".repeat(4097));
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("Gate 07a caller enforcement", () => {
  const draft = { kind: "lift" as const, id: LIFT_ID, viewer: "bob_viewer" };

  it("denies a minor caller (birth date under 18) with 403 adult_required", async () => {
    state.accounts.set(OWNER, makeAdultAccount(OWNER, OWNER_PROFILE, { adult_birth_date: "2012-06-01" }));
    for (const res of [await get(OWNER), await post(OWNER, { action: "preview", draft })]) {
      expect(res.status).toBe(403);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      await expect(res.json()).resolves.toMatchObject({ error: "adult_required" });
    }
  });

  it("denies a caller with minor_under_18 dietary profile with 403 adult_required", async () => {
    state.dietaryProfiles.set(OWNER, [{ profile_id: "minor_under_18", source: "user" }]);
    const res = await get(OWNER);
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ error: "adult_required" });
  });

  it("denies an unverified caller (adult_verified=false or missing social_accounts) with 403 adult_required", async () => {
    state.accounts.set(OWNER, makeAdultAccount(OWNER, OWNER_PROFILE, { adult_verified: false }));
    const unverifiedRes = await get(OWNER);
    expect(unverifiedRes.status).toBe(403);
    await expect(unverifiedRes.json()).resolves.toMatchObject({ error: "adult_required" });

    state.accounts.delete(OWNER);
    const missingRes = await post(OWNER, { action: "preview", draft });
    expect(missingRes.status).toBe(403);
    await expect(missingRes.json()).resolves.toMatchObject({ error: "adult_required" });
  });

  it("denies an opted-out caller with 403 social_opt_in_required", async () => {
    state.accounts.set(OWNER, makeAdultAccount(OWNER, OWNER_PROFILE, { social_opted_in: false }));
    for (const res of [await get(OWNER), await post(OWNER, { action: "preview", draft })]) {
      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toMatchObject({ error: "social_opt_in_required" });
    }
  });

  it("denies a suspended/inactive caller with 403 social_profile_inactive", async () => {
    state.profiles.set(OWNER, makeProfile(OWNER, OWNER_PROFILE, "alice_owner", { is_active: false }));
    for (const res of [await get(OWNER), await post(OWNER, { action: "preview", draft })]) {
      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toMatchObject({ error: "social_profile_inactive" });
    }
  });
});

describe("Gate 07a peer, block, outsider, revocation, and owner withdrawal boundaries", () => {
  const draft = { kind: "lift" as const, id: LIFT_ID, viewer: "bob_viewer" };

  it("fails closed with 404 when recipient is minor, unverified, opted-out, or suspended", async () => {
    const cases: { name: string; mutate: () => void }[] = [
      {
        name: "minor DOB",
        mutate: () => state.accounts.set(VIEWER, makeAdultAccount(VIEWER, VIEWER_PROFILE, { adult_birth_date: "2012-06-01" })),
      },
      {
        name: "minor_under_18 profile",
        mutate: () => state.dietaryProfiles.set(VIEWER, [{ profile_id: "minor_under_18", source: "user" }]),
      },
      {
        name: "non-adult profile flag",
        mutate: () => state.profiles.set(VIEWER, makeProfile(VIEWER, VIEWER_PROFILE, "bob_viewer", { is_adult: false })),
      },
      {
        name: "unverified",
        mutate: () => state.accounts.set(VIEWER, makeAdultAccount(VIEWER, VIEWER_PROFILE, { adult_verified: false })),
      },
      {
        name: "opted out",
        mutate: () => state.accounts.set(VIEWER, makeAdultAccount(VIEWER, VIEWER_PROFILE, { social_opted_in: false })),
      },
      {
        name: "suspended",
        mutate: () => state.profiles.set(VIEWER, makeProfile(VIEWER, VIEWER_PROFILE, "bob_viewer", { is_active: false })),
      },
    ];

    for (const tc of cases) {
      state.accounts.set(VIEWER, makeAdultAccount(VIEWER, VIEWER_PROFILE));
      state.profiles.set(VIEWER, makeProfile(VIEWER, VIEWER_PROFILE, "bob_viewer"));
      state.dietaryProfiles.delete(VIEWER);
      seedShare();
      tc.mutate();

      const previewRes = await post(OWNER, { action: "preview", draft });
      expect(previewRes.status, tc.name).toBe(404);
      const readRes = await get(OWNER, `?id=${SHARE_ID}`);
      expect(readRes.status, tc.name).toBe(404);
    }
  });

  it("denies mutual blocks in either direction on preview, direct read, and reactions", async () => {
    seedShare();
    for (const block of [
      { blocker_profile_id: OWNER_PROFILE, blocked_profile_id: VIEWER_PROFILE },
      { blocker_profile_id: VIEWER_PROFILE, blocked_profile_id: OWNER_PROFILE },
    ]) {
      state.blocks = [block];
      expect((await post(OWNER, { action: "preview", draft })).status).toBe(404);
      expect((await get(VIEWER, `?id=${SHARE_ID}`)).status).toBe(404);
      expect((await post(VIEWER, { action: "kudos", id: SHARE_ID })).status).toBe(404);
      const feedRes = await get(VIEWER);
      expect(feedRes.status).toBe(200);
      await expect(feedRes.json()).resolves.toMatchObject({ cards: [] });
    }
  });

  it("denies outsider access and revoked share access with 404", async () => {
    seedShare();
    expect((await get(OUTSIDER, `?id=${SHARE_ID}`)).status).toBe(404);
    expect((await post(OUTSIDER, { action: "kudos", id: SHARE_ID })).status).toBe(404);
    expect((await post(OUTSIDER, { action: "copy", id: SHARE_ID })).status).toBe(404);
    expect((await post(OUTSIDER, { action: "revoke", id: SHARE_ID })).status).toBe(404);

    // Revoke as owner, then verify viewer is denied on read and reactions.
    expect((await post(OWNER, { action: "revoke", id: SHARE_ID })).status).toBe(200);
    expect((await get(VIEWER, `?id=${SHARE_ID}`)).status).toBe(404);
    expect((await post(VIEWER, { action: "kudos", id: SHARE_ID })).status).toBe(404);
    expect((await post(VIEWER, { action: "copy", id: SHARE_ID })).status).toBe(404);
  });

  it("keeps owner manage and revoke accessible even after opt-out, suspension, or block", async () => {
    seedShare();
    state.accounts.set(OWNER, makeAdultAccount(OWNER, OWNER_PROFILE, { social_opted_in: false }));
    state.profiles.set(OWNER, makeProfile(OWNER, OWNER_PROFILE, "alice_owner", { is_active: false }));
    state.blocks = [{ blocker_profile_id: VIEWER_PROFILE, blocked_profile_id: OWNER_PROFILE }];

    const manageRes = await get(OWNER, "?manage=1");
    expect(manageRes.status).toBe(200);
    expect(manageRes.headers.get("Cache-Control")).toBe("no-store");
    await expect(manageRes.json()).resolves.toEqual({ owned: [SHARE_ID] });

    const revokeRes = await post(OWNER, { action: "revoke", id: SHARE_ID });
    expect(revokeRes.status).toBe(200);
    await expect(revokeRes.json()).resolves.toEqual({ revoked: true });

    const afterManage = await get(OWNER, "?manage=1");
    await expect(afterManage.json()).resolves.toEqual({ owned: [] });
  });

  it("maps ownedShareIds DB errors through handleDbError (503 unavailable and redacted raw errors)", async () => {
    for (const code of ["42P01", "PGRST205", "3F000", "PGRST106"]) {
      state.sharesError = {
        code,
        message: `relation "social.activity_shares" missing secret_pg_canary (${code})`,
      };
      const res = await get(OWNER, "?manage=1");
      expect(res.status, code).toBe(503);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const raw = await res.text();
      expect(raw).not.toContain("secret_pg_canary");
      expect(JSON.parse(raw)).toMatchObject({ error: "unavailable" });
    }

    state.sharesError = {
      code: "XX000",
      message: "raw postgres internal secret_pg_canary detail",
    };
    await expect(ownedShareIds(makeFakeClient(), OWNER)).rejects.toThrow(
      "activity_shares owned: database error (XX000)",
    );
    try {
      await ownedShareIds(makeFakeClient(), OWNER);
      expect.unreachable("expected ownedShareIds to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain("secret_pg_canary");
    }

    const res = await get(OWNER, "?manage=1");
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.text()).not.toContain("secret_pg_canary");
  });
});

describe("public.workout_tracks integration and graceful fallback", () => {
  it("gracefully handles missing workout_tracks relation or missing track row", async () => {
    state.tracksTableMissing = true;
    const feedRes = await get(OWNER);
    expect(feedRes.status).toBe(200);
    const feed = await feedRes.json();
    expect(feed.choices).toHaveLength(1); // Lift still listed

    state.liveWorkouts.set(TRACK_ID, { id: TRACK_ID, user_id: OWNER, request_id: null, deleted_at: null });
    const missingTablePreview = await post(OWNER, {
      action: "preview",
      draft: { kind: "track", id: TRACK_ID, viewer: "bob_viewer" },
    });
    expect(missingTablePreview.status).toBe(404);

    state.tracksTableMissing = false;
    const missingRowPreview = await post(OWNER, {
      action: "preview",
      draft: { kind: "track", id: TRACK_ID, viewer: "bob_viewer" },
    });
    expect(missingRowPreview.status).toBe(404);
  });

  it("previews a track from workout_tracks with clipped synthetic geometry and no raw coordinates", async () => {
    state.liveWorkouts.set(TRACK_ID, { id: TRACK_ID, user_id: OWNER, request_id: null, deleted_at: null });
    const startAt = "2026-12-12T16:00:00.000Z";
    const points = Array.from({ length: 40 }, (_, i) => ({
      lat: 37.7749,
      lon: -122.4194 + i * 0.0006,
      at: new Date(Date.parse(startAt) + i * 10_000).toISOString(),
    }));
    state.tracks.set(TRACK_ID, {
      user_id: OWNER,
      workout_id: TRACK_ID,
      track: {
        version: 1,
        source: "recorder",
        id: TRACK_ID,
        sport: "run",
        start: startAt,
        end: "2026-12-12T16:20:00.000Z",
        tz: "UTC",
        segments: [points],
      },
    });

    const previewRes = await post(OWNER, {
      action: "preview",
      draft: { kind: "track", id: TRACK_ID, viewer: "bob_viewer" },
    });
    expect(previewRes.status).toBe(200);
    const body = await previewRes.json();
    expect(body.preview.kind).toBe("run");
    expect(body.preview.segments).toHaveLength(1);
    expect(body.preview.distanceM).toBeGreaterThan(1000);
    const rawText = JSON.stringify(body);
    expect(rawText).not.toContain("37.7749");
    expect(rawText).not.toContain("-122.4194");
    expect(rawText).not.toContain(startAt);
  });

  it("hoists mutual block lookup once per activityFeed request across multiple share cards", async () => {
    seedShare({
      id: "11111111-2222-4333-8444-555555555551",
      viewer_id: VIEWER,
      preview: { kind: "lift", owner: "alice_owner", viewer: "bob_viewer", segments: [], exercises: ["Row"], distanceM: null },
    });
    seedShare({
      id: "11111111-2222-4333-8444-555555555552",
      viewer_id: OUTSIDER,
      preview: { kind: "lift", owner: "alice_owner", viewer: "carol_outsider", segments: [], exercises: ["Squat"], distanceM: null },
    });
    state.blockQueries = 0;
    const res = await get(OWNER);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cards).toHaveLength(2);
    expect(state.blockQueries).toBe(1);
  });
});

describe("ownedShareIds DB error handling", () => {
  const makeFailingAdmin = (error: { code?: string; message?: string }) =>
    ({
      schema: () => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              is: () => ({
                order: () => ({
                  order: () => ({
                    range: async () => ({ data: null, error }),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    }) as unknown as SupabaseClient;

  it.each(["42P01", "PGRST205", "3F000", "PGRST106"])(
    "maps missing table/schema code %s to HTTP 503 unavailable",
    async (code) => {
      const { ownedShareIds } = await import("@/lib/server/activity-share-store");
      await expect(
        ownedShareIds(makeFailingAdmin({ code, message: "secret internal detail" }), OWNER),
      ).rejects.toMatchObject({ status: 503, code: "unavailable" });
    },
  );

  it("redacts raw Postgres error.message on unexpected DB failures", async () => {
    const { ownedShareIds } = await import("@/lib/server/activity-share-store");
    await expect(
      ownedShareIds(makeFailingAdmin({ code: "XX000", message: "sensitive_handle_leak" }), OWNER),
    ).rejects.toThrow("activity_shares owned: database error (XX000)");
  });
});
