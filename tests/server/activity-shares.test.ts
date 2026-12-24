import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GET, POST } from "@/app/api/training/shares/route";
import { ownedShareIds, type ShareRow } from "@/lib/server/activity-share-store";
import { getSession } from "@/lib/server/training-sessions";
import type { SharePreview } from "@/lib/training/shares";
import { allCatalogMovements } from "@/lib/training/strength-program";
import { claimsOf, type DbRow, expectJson, jsonReq, makeQueryBuilder, type QueryState, repeatUuid } from "./_helpers";

const OWNER = repeatUuid("1"), VIEWER = repeatUuid("2"), OUTSIDER = repeatUuid("3");
const OWNER_PROFILE = "aaaaaaaa-1111-4111-8111-111111111111";
const VIEWER_PROFILE = "bbbbbbbb-2222-4222-8222-222222222222";
const OUTSIDER_PROFILE = "cccccccc-3333-4333-8333-333333333333";
const LIFT_ID = repeatUuid("d"), TRACK_ID = repeatUuid("e"), SHARE_ID = repeatUuid("f");
const URL_BASE = "https://app.test/api/training/shares";
type AccountState = {
  user_id: string; public_profile_id: string; adult_verified: boolean; adult_birth_date: string | null;
  adult_verified_at: string | null; tribe: "sweet" | "salty" | null; social_opted_in: boolean; updated_at: string;
};
type ProfileState = {
  user_id: string; public_profile_id: string; handle: string; display_name: string; bio: string;
  avatar_path: string | null; tribe: "sweet" | "salty"; city: string | null; is_adult: boolean; is_active: boolean;
};
type BlockRow = { blocker_profile_id: string; blocked_profile_id: string };
type StoredShare = ShareRow & { revoked_at: string | null; created_at: string };
type PgErr = { code?: string; message?: string };
const state = vi.hoisted(() => ({
  currentUserId: "11111111-1111-4111-8111-111111111111",
  accounts: new Map<string, AccountState>(), profiles: new Map<string, ProfileState>(),
  dietaryProfiles: new Map<string, { profile_id: string; source: string | null }[]>(),
  settings: new Map<string, DbRow>(), blocks: [] as BlockRow[], blockQueries: 0,
  liveWorkouts: new Map<string, { id: string; user_id: string; request_id: string | null; deleted_at: string | null }>(),
  tracksTableMissing: false, tracks: new Map<string, { user_id: string; workout_id: string; track: unknown }>(),
  shares: new Map<string, StoredShare>(), sharesError: null as PgErr | null, rateLimit: vi.fn(),
}));
const WHO: Record<string, [string, string]> = {
  [OWNER]: [OWNER_PROFILE, "alice_owner"], [VIEWER]: [VIEWER_PROFILE, "bob_viewer"], [OUTSIDER]: [OUTSIDER_PROFILE, "carol_outsider"],
};
const setAcc = (uid: string, o: Partial<AccountState> = {}) =>
  state.accounts.set(uid, {
    user_id: uid, public_profile_id: WHO[uid][0], adult_verified: true, adult_birth_date: "1990-01-01",
    adult_verified_at: "2026-01-01T00:00:00Z", tribe: "sweet", social_opted_in: true, updated_at: "2026-01-01T00:00:00Z", ...o,
  });
const setProf = (uid: string, o: Partial<ProfileState> = {}) =>
  state.profiles.set(uid, {
    user_id: uid, public_profile_id: WHO[uid][0], handle: WHO[uid][1], display_name: WHO[uid][1], bio: "",
    avatar_path: null, tribe: "sweet", city: null, is_adult: true, is_active: true, ...o,
  });
const matchOr = (row: DbRow, expr: string | undefined, cols: string[]) =>
  !expr || expr.split(",").some((p) => { const [c, , v] = p.split("."); return cols.includes(c) && row[c] === v; });
function resolveQuery(s: QueryState) {
  const eq = (col: string) => s.filters.find((f) => f.op === "eq" && f.col === col)?.val;
  const hasEq = (col: string, val: unknown) => { const v = eq(col); return v === undefined || v === val; };
  const isNull = (col: string) => s.filters.some((f) => f.op === "is" && f.col === col && f.val === null);
  const uid = String(eq("user_id") ?? ""), key = `${s.schema}.${s.table}`;
  if (key === "public.social_accounts") return { data: state.accounts.get(uid) ?? null, error: null };
  if (key === "public.user_settings") return { data: state.settings.get(uid) ?? { user_id: uid, time_zone: "UTC" }, error: null };
  if (key === "public.user_dietary_profiles") return { data: state.dietaryProfiles.get(uid) ?? [], error: null };
  if (key === "public.health_workouts") {
    const hit = [...state.liveWorkouts.values()].find((w) =>
      w.user_id === uid && (!isNull("deleted_at") || w.deleted_at === null) && hasEq("id", w.id) && hasEq("request_id", w.request_id));
    return { data: hit ? { id: hit.id } : null, error: null };
  }
  if (key === "public.workout_tracks") {
    if (state.tracksTableMissing) {
      return { data: null, error: { code: "42P01", message: 'relation "public.workout_tracks" does not exist' } };
    }
    const rows = [...state.tracks.values()].filter((t) =>
      t.user_id === uid && hasEq("workout_id", t.workout_id) && state.liveWorkouts.get(t.workout_id)?.deleted_at === null);
    return { data: eq("workout_id") !== undefined ? (rows[0] ?? null) : rows, error: null };
  }
  if (key === "social.profiles") {
    const hit = [...state.profiles.values()].find((p) =>
      hasEq("user_id", p.user_id) && hasEq("handle", p.handle) && hasEq("is_active", p.is_active) && hasEq("is_adult", p.is_adult));
    return { data: hit ?? null, error: null };
  }
  if (key === "social.blocks") {
    state.blockQueries += 1;
    return { data: state.blocks.filter((b) => matchOr(b, s.orExprs[0], ["blocker_profile_id", "blocked_profile_id"])), error: null };
  }
  if (key === "social.activity_shares") {
    if (state.sharesError) return { data: null, error: state.sharesError };
    const rows = [...state.shares.values()].filter((r) =>
      (!isNull("revoked_at") || r.revoked_at === null) && hasEq("id", r.id)
      && hasEq("owner_id", r.owner_id) && matchOr(r, s.orExprs[0], ["owner_id", "viewer_id"]));
    return { data: eq("id") !== undefined ? (rows[0] ?? null) : rows, error: null };
  }
  return { data: [], error: null };
}
function makeFakeClient(): SupabaseClient {
  const err = (code: string, message: string) => ({ data: null, error: { code, message } });
  const rpcHandler = (schema: string) => async (fn: string, args: DbRow) => {
    if (schema === "social" && fn === "revoke_activity_share") {
      const share = state.shares.get(String(args.p_id));
      if (!share || share.owner_id !== String(args.p_user_id)) return err("P0001", "not_found");
      share.revoked_at = share.revoked_at ?? new Date().toISOString();
      return { data: null, error: null };
    }
    if (schema === "social" && fn === "react_activity_share") {
      const share = state.shares.get(String(args.p_id));
      if (!share || share.viewer_id !== String(args.p_user_id) || share.revoked_at !== null) return err("P0001", "not_found");
      if (args.p_action === "kudos") share.kudos = true;
      if (args.p_action === "copy") share.copied = true;
      return {
        data: [{
          out_id: share.id, out_owner_id: share.owner_id, out_viewer_id: share.viewer_id, out_source_kind: share.source_kind,
          out_source_id: share.source_id, out_revision: share.revision, out_preview: share.preview,
          out_kudos: share.kudos, out_copied: share.copied,
        }], error: null,
      };
    }
    return err("42883", "missing");
  };
  return {
    auth: { getClaims: async () => claimsOf(state.currentUserId) },
    from: (t: string) => makeQueryBuilder(resolveQuery, t, "public"),
    schema: (sc: string) => ({ from: (t: string) => makeQueryBuilder(resolveQuery, t, sc), rpc: rpcHandler(sc) }),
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
    recent: [{ id: LIFT_ID, kind: "lift", status: "finished", title: "Private lift canary", startedAt: "2026-12-11T09:00:00Z" }],
  })),
  getSession: vi.fn(async (_c: unknown, _u: string, id: string) => ({
    id, kind: "lift", status: "finished", rev: 1,
    sets: [{ id: "s1", exercise: "Row", done: true, removedAt: null }], details: { notes: "Private note canary" },
  })),
}));
const get = (uid: string, q = "") => { state.currentUserId = uid; return GET(jsonReq(URL_BASE + q, undefined, { account: uid })); };
const post = (uid: string, body: unknown) => { state.currentUserId = uid; return POST(jsonReq(URL_BASE, body, { account: uid })); };
const liftPreview = (viewer: string, exercises: string[]): SharePreview =>
  ({ kind: "lift", owner: "alice_owner", viewer, segments: [], exercises, distanceM: null });
const seedShare = (o: Partial<StoredShare> = {}): StoredShare => {
  const row: StoredShare = {
    id: SHARE_ID, owner_id: OWNER, viewer_id: VIEWER, source_kind: "lift", source_id: LIFT_ID,
    revision: "a".repeat(64), preview: liftPreview("bob_viewer", ["Row"]), kudos: false, copied: false,
    revoked_at: null, created_at: "2026-12-13T10:00:00Z", ...o,
  };
  state.shares.set(row.id, row);
  return row;
};
const noStore = (res: Response) => expect(res.headers.get("Cache-Control")).toBe("no-store");
const draft = { kind: "lift" as const, id: LIFT_ID, viewer: "bob_viewer" };
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("VERCEL", "1"); vi.stubEnv("VERCEL_ENV", "production");
  for (const k of ["accounts", "profiles", "dietaryProfiles", "settings", "liveWorkouts", "tracks", "shares"] as const) state[k].clear();
  Object.assign(state, { blocks: [], blockQueries: 0, tracksTableMissing: false, sharesError: null });
  state.rateLimit.mockReset();
  for (const uid of [OWNER, VIEWER, OUTSIDER]) { setAcc(uid); setProf(uid); }
  state.liveWorkouts.set(LIFT_ID, { id: repeatUuid("9"), user_id: OWNER, request_id: `training:${LIFT_ID}`, deleted_at: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
describe("/api/training/shares production route & payload validation", () => {
  it("runs in production without any demo or dev env gate and sets Cache-Control: no-store", async () => {
    const res = await get(OWNER);
    noStore(res);
    const json = await expectJson<{ handle: string; choices: unknown[] }>(res, 200);
    expect([json.handle, json.choices.length]).toEqual(["alice_owner", 1]);
    expect(state.rateLimit).toHaveBeenCalledWith(`training:shares:read:${OWNER}`, 120, 60);
  });
  it("rejects extra fields, supplied previews, identity fields, and oversized bodies without echoing canaries", async () => {
    for (const data of [
      { action: "preview", draft: { ...draft, notes: "canary" } },
      { action: "share", draft, revision: "a".repeat(64), requestId: SHARE_ID, preview: { segments: [] } },
      { action: "revoke", id: SHARE_ID, owner_id: OWNER },
    ]) {
      const res = await post(OWNER, data);
      expect(res.status).toBe(400); noStore(res);
      expect(await res.text()).not.toContain("canary");
    }
    const oversized = await post(OWNER, "x".repeat(4097));
    expect(oversized.status).toBe(413); noStore(oversized);
  });
});
describe("which exercises are shared", () => {
  const previewOf = async (...names: string[]) => {
    const sets = names.map((exercise, i) => ({ id: `s${i}`, exercise, done: true, removedAt: null }));
    vi.mocked(getSession).mockResolvedValueOnce({ id: LIFT_ID, kind: "lift", status: "finished", rev: 1, details: {}, sets } as unknown as Awaited<ReturnType<typeof getSession>>);
    const res = await post(OWNER, { action: "preview", draft });
    return res.status === 200 ? ((await res.json()) as { preview: SharePreview }).preview.exercises : res.status;
  };
  it("shares every exercise the app offers, core and mobility too", async () => {
    const got = []; for (const name of allCatalogMovements()) got.push([name, await previewOf(name)]);
    expect(got).toEqual(allCatalogMovements().map((name) => [name, [name]]));
  });
  it("leaves out a name the person made up, and refuses a lift with nothing else", async () => {
    expect(await previewOf("My own move", "Row")).toEqual(["Row"]); expect(await previewOf("My own move")).toBe(409);
  });
});
describe("Gate 07a caller enforcement", () => {
  it.each([
    ["minor DOB", "adult_required", true, () => setAcc(OWNER, { adult_birth_date: "2012-06-01" })],
    ["minor_under_18 dietary profile", "adult_required", false,
      () => state.dietaryProfiles.set(OWNER, [{ profile_id: "minor_under_18", source: "user" }])],
    ["opted-out caller", "social_opt_in_required", false, () => setAcc(OWNER, { social_opted_in: false })],
    ["suspended/inactive caller", "social_profile_inactive", false, () => setProf(OWNER, { is_active: false })],
  ])("denies %s with 403 %s", async (label, code, checkNoStore, mutate) => {
    mutate();
    const resList = label === "minor_under_18 dietary profile"
      ? [await get(OWNER)] : [await get(OWNER), await post(OWNER, { action: "preview", draft })];
    for (const res of resList) {
      if (checkNoStore) noStore(res);
      expect(await expectJson(res, 403)).toMatchObject({ error: code });
    }
  });
  it("denies an unverified caller (adult_verified=false or missing social_accounts) with 403 adult_required", async () => {
    setAcc(OWNER, { adult_verified: false });
    expect(await expectJson(await get(OWNER), 403)).toMatchObject({ error: "adult_required" });
    state.accounts.delete(OWNER);
    expect(await expectJson(await post(OWNER, { action: "preview", draft }), 403)).toMatchObject({ error: "adult_required" });
  });
});
describe("Gate 07a peer, block, outsider, revocation, and owner withdrawal boundaries", () => {
  it("fails closed with 404 when recipient is minor, unverified, opted-out, or suspended", async () => {
    const cases: [string, () => void][] = [
      ["minor DOB", () => setAcc(VIEWER, { adult_birth_date: "2012-06-01" })],
      ["minor_under_18 profile", () => state.dietaryProfiles.set(VIEWER, [{ profile_id: "minor_under_18", source: "user" }])],
      ["non-adult profile flag", () => setProf(VIEWER, { is_adult: false })],
      ["unverified", () => setAcc(VIEWER, { adult_verified: false })],
      ["opted out", () => setAcc(VIEWER, { social_opted_in: false })],
      ["suspended", () => setProf(VIEWER, { is_active: false })],
    ];
    for (const [name, mutate] of cases) {
      setAcc(VIEWER); setProf(VIEWER); state.dietaryProfiles.delete(VIEWER);
      seedShare(); mutate();
      expect((await post(OWNER, { action: "preview", draft })).status, name).toBe(404);
      expect((await get(OWNER, `?id=${SHARE_ID}`)).status, name).toBe(404);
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
      expect(await expectJson(await get(VIEWER), 200)).toMatchObject({ cards: [] });
    }
  });
  it("denies outsider access and revoked share access with 404", async () => {
    seedShare();
    for (const r of [await get(OUTSIDER, `?id=${SHARE_ID}`), await post(OUTSIDER, { action: "kudos", id: SHARE_ID }),
      await post(OUTSIDER, { action: "copy", id: SHARE_ID }), await post(OUTSIDER, { action: "revoke", id: SHARE_ID })]) {
      expect(r.status).toBe(404);
    }
    expect((await post(OWNER, { action: "revoke", id: SHARE_ID })).status).toBe(200);
    for (const r of [await get(VIEWER, `?id=${SHARE_ID}`), await post(VIEWER, { action: "kudos", id: SHARE_ID }),
      await post(VIEWER, { action: "copy", id: SHARE_ID })]) expect(r.status).toBe(404);
  });
  it("keeps owner manage and revoke accessible even after opt-out, suspension, or block", async () => {
    seedShare(); setAcc(OWNER, { social_opted_in: false }); setProf(OWNER, { is_active: false });
    state.blocks = [{ blocker_profile_id: VIEWER_PROFILE, blocked_profile_id: OWNER_PROFILE }];
    const manageRes = await get(OWNER, "?manage=1");
    noStore(manageRes);
    expect(await expectJson(manageRes, 200)).toEqual({ owned: [SHARE_ID] });
    expect(await expectJson(await post(OWNER, { action: "revoke", id: SHARE_ID }), 200)).toEqual({ revoked: true });
    expect(await (await get(OWNER, "?manage=1")).json()).toEqual({ owned: [] });
  });
  it("maps ownedShareIds DB errors through handleDbError (503 unavailable and redacted raw errors)", async () => {
    for (const code of ["42P01", "PGRST205", "3F000", "PGRST106"]) {
      state.sharesError = { code, message: `relation "social.activity_shares" missing secret_pg_canary (${code})` };
      const res = await get(OWNER, "?manage=1");
      expect(res.status, code).toBe(503); noStore(res);
      const raw = await res.text();
      expect(raw).not.toContain("secret_pg_canary");
      expect(JSON.parse(raw)).toMatchObject({ error: "unavailable" });
    }
    state.sharesError = { code: "XX000", message: "raw postgres internal secret_pg_canary detail" };
    await expect(ownedShareIds(makeFakeClient(), OWNER)).rejects.toThrow("activity_shares owned: database error (XX000)");
    await expect(ownedShareIds(makeFakeClient(), OWNER)).rejects.not.toThrow("secret_pg_canary");
    const res = await get(OWNER, "?manage=1");
    expect(res.status).toBe(500); noStore(res);
    expect(await res.text()).not.toContain("secret_pg_canary");
  });
});
describe("public.workout_tracks integration and graceful fallback", () => {
  it("gracefully handles missing workout_tracks relation or missing track row", async () => {
    state.tracksTableMissing = true;
    expect((await expectJson<{ choices: unknown[] }>(await get(OWNER), 200)).choices).toHaveLength(1);
    state.liveWorkouts.set(TRACK_ID, { id: TRACK_ID, user_id: OWNER, request_id: null, deleted_at: null });
    const req = { action: "preview", draft: { kind: "track", id: TRACK_ID, viewer: "bob_viewer" } };
    expect((await post(OWNER, req)).status).toBe(404);
    state.tracksTableMissing = false;
    expect((await post(OWNER, req)).status).toBe(404);
  });
  it("previews a track from workout_tracks with clipped synthetic geometry and no raw coordinates", async () => {
    state.liveWorkouts.set(TRACK_ID, { id: TRACK_ID, user_id: OWNER, request_id: null, deleted_at: null });
    const startAt = "2026-12-12T16:00:00.000Z";
    const points = Array.from({ length: 40 }, (_, i) => ({
      lat: 37.7749, lon: -122.4194 + i * 0.0006, at: new Date(Date.parse(startAt) + i * 10_000).toISOString(),
    }));
    state.tracks.set(TRACK_ID, {
      user_id: OWNER, workout_id: TRACK_ID,
      track: {
        version: 1, source: "recorder", id: TRACK_ID, sport: "run",
        start: startAt, end: "2026-12-12T16:20:00.000Z", tz: "UTC", segments: [points],
      },
    });
    const body = await expectJson<{ preview: SharePreview }>(
      await post(OWNER, { action: "preview", draft: { kind: "track", id: TRACK_ID, viewer: "bob_viewer" } }), 200,
    );
    expect([body.preview.kind, body.preview.segments.length]).toEqual(["run", 1]);
    expect(body.preview.distanceM).toBeGreaterThan(1000);
    for (const secret of ["37.7749", "-122.4194", startAt]) expect(JSON.stringify(body)).not.toContain(secret);
  });
  it.each([
    ["America/New_York", "Run · 53 m · Sat, Dec 12, 9:15 PM"], ["Asia/Tokyo", "Run · 53 m · Sun, Dec 13, 11:15 AM"], ["Nowhere/Unknown", "Run · 53 m · 2026-12-13T02:15 UTC"],
  ])("names a track by the day and time where it was recorded, %s", async (tz, label) => {
    const start = "2026-12-13T11:15:00+09:00"; state.liveWorkouts.set(TRACK_ID, { id: TRACK_ID, user_id: OWNER, request_id: null, deleted_at: null });
    const segments = [[{ lat: 37.7749, lon: -122.4194, at: start }, { lat: 37.7749, lon: -122.4188, at: "2026-12-13T02:16:00.000Z" }]];
    state.tracks.set(TRACK_ID, { user_id: OWNER, workout_id: TRACK_ID,
      track: { version: 1, source: "recorder", id: TRACK_ID, sport: "run", start, end: "2026-12-13T02:16:00.000Z", tz, segments } });
    const { choices } = await expectJson<{ choices: { kind: string; label: string }[] }>(await get(OWNER), 200);
    expect(choices.find((c) => c.kind === "track")?.label.replace(/\s/g, " ")).toBe(label);
  });
  it("hoists mutual block lookup once per activityFeed request across multiple share cards", async () => {
    seedShare({ id: "11111111-2222-4333-8444-555555555551", viewer_id: VIEWER, preview: liftPreview("bob_viewer", ["Row"]) });
    seedShare({ id: "11111111-2222-4333-8444-555555555552", viewer_id: OUTSIDER, preview: liftPreview("carol_outsider", ["Squat"]) });
    state.blockQueries = 0;
    expect((await expectJson<{ cards: unknown[] }>(await get(OWNER), 200)).cards).toHaveLength(2);
    expect(state.blockQueries).toBe(1);
  });
});
describe("ownedShareIds DB error handling", () => {
  const failing = (error: PgErr) =>
    ({ schema: () => ({ from: () => makeQueryBuilder(() => ({ data: null, error }), "activity_shares", "social") }) }) as
      unknown as SupabaseClient;
  it.each(["42P01", "PGRST205", "3F000", "PGRST106"])("maps missing table/schema code %s to HTTP 503 unavailable", async (code) => {
    await expect(ownedShareIds(failing({ code, message: "secret internal detail" }), OWNER))
      .rejects.toMatchObject({ status: 503, code: "unavailable" });
  });
  it("redacts raw Postgres error.message on unexpected DB failures", async () => {
    await expect(ownedShareIds(failing({ code: "XX000", message: "sensitive_handle_leak" }), OWNER))
      .rejects.toThrow("activity_shares owned: database error (XX000)");
  });
});
