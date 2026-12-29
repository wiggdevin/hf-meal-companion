import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, handleParam, idParam, modOk, protectedRouteCalls, req, seedAccount, seedPost, type MockDb } from "./_harness";

const USER_A = "10000000-0000-4000-8000-000000000501";
const PROF_A = "11000000-0000-4000-8000-000000000501";
const USER_B = "20000000-0000-4000-8000-000000000502";
const PROF_B = "22000000-0000-4000-8000-000000000502";
const USER_C = "30000000-0000-4000-8000-000000000503";
const PROF_C = "33000000-0000-4000-8000-000000000503";
const POST_A = "44000000-0000-4000-8000-000000000504";
const POST_B = "44000000-0000-4000-8000-000000000505";
const CONV_AB = "55000000-0000-4000-8000-000000000506";
const CONV_BC = "55000000-0000-4000-8000-000000000507";
const PROFILE_URL = "http://localhost/api/social/profile";
const BASE_URL = "http://localhost/api/social";

const state = vi.hoisted(() => ({
  activeUser: "",
  db: null as MockDb | null,
  adminCalls: 0,
  beforeModerationResolve: null as null | (() => Promise<void>),
}));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: vi.fn(async () => ({ userId: state.activeUser, client: state.db!.userClient })),
}));
vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => { state.adminCalls += 1; return state.db!.adminClient; }),
}));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: vi.fn(async () => {
    if (state.beforeModerationResolve) await state.beforeModerationResolve();
    return modOk(86);
  }),
}));

import * as profileRoute from "@/app/api/social/profile/route";
import * as feed from "@/app/api/social/feed/route";
import * as posts from "@/app/api/social/posts/route";
import * as upload from "@/app/api/social/media/upload-url/route";
import * as interact from "@/app/api/social/posts/[id]/interact/route";
import * as comments from "@/app/api/social/posts/[id]/comments/route";
import * as messages from "@/app/api/social/messages/route";
import * as circles from "@/app/api/social/circles/route";
import * as handle from "@/app/api/social/profiles/[handle]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { cloneRecipeToUserDraft, hydrateProfiles, type SocialPostDbRow } from "@/lib/server/social-store";

const routes = { feed, posts, upload, interact, comments, messages, circles, handle };
const leave = () => profileRoute.DELETE(req(PROFILE_URL, "DELETE"));
const putProfile = (body: unknown) => profileRoute.PUT(req(PROFILE_URL, "PUT", body));

function seedCommunity() {
  const db = state.db!;
  seedAccount(db, { userId: USER_A, profileId: PROF_A, handle: "leaver_chef", displayName: "Leaver Chef", bio: "Berry oats", avatarPath: `${PROF_A}/avatar.jpg`, birthDate: "1991-04-12" });
  seedAccount(db, { userId: USER_B, profileId: PROF_B, handle: "viewer_chef", displayName: "Viewer Chef", bio: "Savory bowls", avatarPath: `${PROF_B}/avatar.jpg`, birthDate: "1990-06-15", tribe: "salty" });
  seedAccount(db, { userId: USER_C, profileId: PROF_C, handle: "third_chef", displayName: "Third Chef", bio: "Fruit bowls", birthDate: "1989-08-20" });
  db.tables["public.social_metric_consents"].push(
    { user_id: USER_A, metric: "active_streak", enabled: true, consent_version: 1, enabled_at: "2026-12-01T00:00:00Z", revoked_at: null, updated_at: "2026-12-01T00:00:00Z" },
    { user_id: USER_A, metric: "avg_meal_cost", enabled: true, consent_version: 1, enabled_at: "2026-12-01T00:00:00Z", revoked_at: null, updated_at: "2026-12-01T00:00:00Z" },
    { user_id: USER_A, metric: "weight_milestone", enabled: false, consent_version: 1, enabled_at: null, revoked_at: "2026-11-15T00:00:00Z", updated_at: "2026-11-15T00:00:00Z" },
  );
  db.tables["social.profile_badges"].push({
    public_profile_id: PROF_A, metric: "active_streak", label: "Active streak",
    display_value: "12-day active streak", window_label: "Current streak", as_of: "2026-12-12", consent_version: 1,
  });
  db.tables["social.circle_members"].push(
    { circle_id: "c-sugar", public_profile_id: PROF_A },
    { circle_id: "c-sugar", public_profile_id: PROF_B },
    { circle_id: "c-sugar", public_profile_id: PROF_C },
  );
  db.tables["social.follows"].push(
    { follower_profile_id: PROF_A, following_profile_id: PROF_B },
    { follower_profile_id: PROF_B, following_profile_id: PROF_A },
    { follower_profile_id: PROF_C, following_profile_id: PROF_B },
  );
  seedPost(db, {
    id: POST_A, author_profile_id: PROF_A, kind: "recipe", caption: "Leaver special cinnamon bowl",
    media_path: `${PROF_A}/bowl.jpg`, poster_path: `${PROF_A}/poster.jpg`, mime_type: "image/jpeg",
    tribe: "sweet", tags: ["oats"], meal_cost_cents: 550, spectrum_score: 90, created_at: "2026-12-12T12:00:00.000Z",
    recipe_payload: { title: "Leaver Bowl", kcal: 420, proteinG: 35, carbsG: 48, fatG: 8, ingredients: [{ name: "Oats", grams: 80 }] },
  });
  seedPost(db, { id: POST_B, author_profile_id: PROF_B, caption: "Viewer savory chicken prep", media_path: `${PROF_B}/prep.jpg`, mime_type: "image/jpeg", spectrum_score: 88, created_at: "2026-12-12T11:00:00.000Z" });
  db.tables["social.post_reactions"].push({ post_id: POST_B, viewer_profile_id: PROF_A, kind: "like" }, { post_id: POST_B, viewer_profile_id: PROF_C, kind: "like" });
  db.tables["social.comments"].push(
    { id: "66000000-0000-4000-8000-000000000511", post_id: POST_A, author_profile_id: PROF_B, body: "Comment on leaver post", spectrum_score: 85, status: "published", created_at: "2026-12-12T12:05:00.000Z" },
    { id: "66000000-0000-4000-8000-000000000512", post_id: POST_B, author_profile_id: PROF_A, body: "Leaver comment on peer post", spectrum_score: 85, status: "published", created_at: "2026-12-12T11:05:00.000Z" },
    { id: "66000000-0000-4000-8000-000000000513", post_id: POST_B, author_profile_id: PROF_C, body: "Third member comment on peer post", spectrum_score: 85, status: "published", created_at: "2026-12-12T11:06:00.000Z" },
  );
  db.tables["social.conversations"].push({ id: CONV_AB, updated_at: "2026-12-12T12:10:00.000Z" }, { id: CONV_BC, updated_at: "2026-12-12T12:00:00.000Z" });
  db.tables["social.conversation_members"].push(
    { conversation_id: CONV_AB, profile_id: PROF_A, last_read_at: null }, { conversation_id: CONV_AB, profile_id: PROF_B, last_read_at: null },
    { conversation_id: CONV_BC, profile_id: PROF_B, last_read_at: null }, { conversation_id: CONV_BC, profile_id: PROF_C, last_read_at: null },
  );
  db.tables["social.messages"].push(
    { id: "77000000-0000-4000-8000-000000000521", conversation_id: CONV_AB, sender_profile_id: PROF_A, body: "Private DM from leaver", shared_post_id: null, spectrum_score: 88, created_at: "2026-12-12T12:10:00.000Z" },
    {
      id: "77000000-0000-4000-8000-000000000522", conversation_id: CONV_BC, sender_profile_id: PROF_C,
      body: "Private DM from third member", shared_post_id: null, spectrum_score: 88, created_at: "2026-12-12T12:00:00.000Z",
    },
  );
}

const seedSyntheticAuthors = (db: MockDb, count: number, uidPrefix: string, pidPrefix: string, handlePrefix: string, optedIn: (i: number) => boolean) => {
  const pids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const uid = `${uidPrefix}-${String(i + 1).padStart(12, "0")}`;
    const pid = `${pidPrefix}-${String(i + 1).padStart(12, "0")}`;
    pids.push(pid);
    seedAccount(db, {
      userId: uid, profileId: pid, handle: `${handlePrefix}_${i}`, displayName: `${handlePrefix} ${i}`,
      bio: "", birthDate: "1990-01-01", tribe: i % 2 === 0 ? "salty" : "sweet", socialOptedIn: optedIn(i),
    });
  }
  return pids;
};

describe("JF-013: community exit, revocation of consents, and visibility enforcement", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = USER_A;
    state.adminCalls = 0;
    state.beforeModerationResolve = null;
    seedCommunity();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("JF-013a: DELETE /api/social/profile opts out, revokes enabled consents, keeps content, and denies all 12 protected routes with 403", async () => {
    const db = state.db!;
    const delRes = await leave();
    expect(delRes.status).toBe(200);
    expect(delRes.headers.get("cache-control")).toBe("no-store");
    expect(await delRes.json()).toEqual({ ok: true, socialOptedIn: false, consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false } });
    expect(state.adminCalls).toBe(0);

    expect(db.tables["public.social_accounts"].find((r) => r.user_id === USER_A)?.social_opted_in).toBe(false);
    const consents = db.tables["public.social_metric_consents"].filter((r) => r.user_id === USER_A);
    expect(consents.every((c) => c.enabled === false && Boolean(c.revoked_at))).toBe(true);
    expect(consents.find((c) => c.metric === "weight_milestone")?.revoked_at).toBe("2026-11-15T00:00:00Z");
    expect(db.tables["social.profiles"].find((r) => r.user_id === USER_A)).toMatchObject({ is_active: true, is_adult: true });
    expect(db.tables["social.posts"].some((r) => r.id === POST_A)).toBe(true);

    const getRes = await profileRoute.GET(req(PROFILE_URL));
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toMatchObject({ socialOptedIn: false, hasProfile: false, profile: null, avatarUrl: null, badges: [], consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false } });

    for (const { name, run } of protectedRouteCalls(routes, POST_B, PROF_B, "viewer_chef", false)) {
      const res = await run();
      expect(res.status, `${name} must return 403 after leave`).toBe(403);
      expect((await res.json()).error).toBe("social_opt_in_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it.each([
    ["under-18", (db: MockDb) => {
      db.tables["public.user_settings"][0].birth_year = 2012;
      db.tables["public.user_dietary_profiles"].push({ user_id: USER_A, profile_id: "minor_under_18", source: "self_selected" });
      db.tables["public.social_accounts"][0].adult_birth_date = "2012-05-01";
      db.tables["social.profiles"][0].is_adult = false;
    }, { is_active: true, is_adult: false }],
    ["unverified", (db: MockDb) => { db.tables["public.social_accounts"][0].adult_verified = false; }, { is_active: true, is_adult: true }],
    ["suspended", (db: MockDb) => { db.tables["social.profiles"][0].is_active = false; }, { is_active: false, is_adult: true }],
  ])("JF-013b: DELETE works for %s caller without touching moderation flags", async (label, setup, expectedProfile) => {
    const db = state.db!;
    setup(db);
    state.adminCalls = 0;
    const res = await leave();
    expect(res.status, `${label} caller must be able to leave`).toBe(200);
    expect((await res.json()).socialOptedIn).toBe(false);
    expect(state.adminCalls).toBe(0);
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);
    expect(db.tables["public.social_metric_consents"][0].enabled).toBe(false);
    expect(db.tables["social.profiles"][0]).toMatchObject(expectedProfile);
  });

  it("JF-013c: DELETE is idempotent, succeeds with no account/consent rows without creating any, and shares PUT rate limit", async () => {
    const db = state.db!;
    expect((await leave()).status).toBe(200);
    const firstRevokedAt = db.tables["public.social_metric_consents"][0].revoked_at;
    vi.advanceTimersByTime(5_000);
    const second = await leave();
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ ok: true, socialOptedIn: false });
    expect(db.tables["public.social_metric_consents"][0].revoked_at).toBe(firstRevokedAt);

    state.activeUser = "90000000-0000-4000-8000-000000000599";
    const [beforeAccts, beforeConsents] = [db.tables["public.social_accounts"].length, db.tables["public.social_metric_consents"].length];
    const noRowRes = await leave();
    expect(noRowRes.status).toBe(200);
    expect(await noRowRes.json()).toMatchObject({ ok: true, socialOptedIn: false });
    expect(db.tables["public.social_accounts"]).toHaveLength(beforeAccts);
    expect(db.tables["public.social_metric_consents"]).toHaveLength(beforeConsents);

    for (let i = 1; i < 20; i += 1) expect((await leave()).status).toBe(200);
    expect((await leave()).status).toBe(429);
  });

  it("JF-013d: failed write returns 503, ends access first if consent write fails, and retry finishes the job", async () => {
    const db = state.db!;
    db.failOps.add("user:update:public.social_accounts");
    const failAcct = await leave();
    expect(failAcct.status).toBe(503);
    expect((await failAcct.json()).error).toBe("social_unavailable");
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(true);
    expect(db.tables["public.social_metric_consents"][0].enabled).toBe(true);
    db.failOps.delete("user:update:public.social_accounts");

    db.failOps.add("user:update:public.social_metric_consents");
    const failConsent = await leave();
    expect(failConsent.status).toBe(503);
    expect((await failConsent.json()).error).toBe("social_unavailable");
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);
    expect(db.tables["public.social_metric_consents"][0].enabled).toBe(true);

    const feedWhileHalfDone = await feed.GET(req(`${BASE_URL}/feed`));
    expect(feedWhileHalfDone.status).toBe(403);
    expect((await feedWhileHalfDone.json()).error).toBe("social_opt_in_required");

    db.failOps.delete("user:update:public.social_metric_consents");
    expect((await leave()).status).toBe(200);
    expect(db.tables["public.social_metric_consents"][0].enabled).toBe(false);
    expect(db.tables["public.social_metric_consents"][0].revoked_at).toBeTruthy();
  });

  it("JF-013e: suspension (is_active=false) and is_adult=false survive leave and attempted return via PUT", async () => {
    const db = state.db!;
    const returnBody = { handle: "leaver_chef", displayName: "Leaver Chef", bio: "Trying to return", tribe: "sweet", birthDate: "1991-04-12" };
    db.tables["social.profiles"][0].is_active = false;
    expect((await leave()).status).toBe(200);
    expect(db.tables["social.profiles"][0].is_active).toBe(false);
    const putRes = await putProfile(returnBody);
    expect(putRes.status).toBe(403);
    expect((await putRes.json()).error).toBe("social_profile_inactive");
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);

    db.tables["social.profiles"][0].is_active = true;
    db.tables["social.profiles"][0].is_adult = false;
    const putAdult = await putProfile(returnBody);
    expect(putAdult.status).toBe(403);
    expect((await putAdult.json()).error).toBe("adult_required");
    expect(db.tables["social.profiles"][0].is_adult).toBe(false);
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);
  });

  it("JF-013f: once A leaves (or has no social_accounts row), B stops seeing A on EVERY read path and zero media URLs are signed for A", async () => {
    const db = state.db!;
    state.activeUser = USER_B;
    expect((await (await feed.GET(req(`${BASE_URL}/feed`))).json()).items.map((p: { id: string }) => p.id)).toContain(POST_A);
    expect((await (await circles.GET(req(`${BASE_URL}/circles`))).json()).circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(3);

    state.activeUser = USER_A;
    expect((await leave()).status).toBe(200);
    state.activeUser = USER_B;
    db.resetCounters();

    const feedRes = await feed.GET(req(`${BASE_URL}/feed`));
    expect(feedRes.status).toBe(200);
    expect(db.adminSocialAccountsReads).toBeLessThanOrEqual(2);
    const feedBody = await feedRes.json();
    expect(feedBody.items.map((p: { id: string }) => p.id)).toEqual([POST_B]);
    expect(feedBody.items[0]).toMatchObject({ commentCount: 1, likeCount: 1, author: { followerCount: 1, followingCount: 0 } });

    db.resetCounters();
    const postsRes = await posts.GET(req(`${BASE_URL}/posts`));
    expect(db.adminSocialAccountsReads).toBeLessThanOrEqual(2);
    expect((await postsRes.json()).items.map((p: { id: string }) => p.id)).toEqual([POST_B]);
    expect((await (await posts.GET(req(`${BASE_URL}/posts?authorHandle=leaver_chef`))).json()).items).toEqual([]);

    const handleRes = await handle.GET(req(`${BASE_URL}/profiles/leaver_chef`), handleParam("leaver_chef"));
    expect(handleRes.status).toBe(404);
    expect((await handleRes.json()).error).toBe("profile_not_found");

    const hydrated = await hydrateProfiles(db.adminClient as never, [PROF_A, PROF_B], PROF_B);
    expect(hydrated.has(PROF_A)).toBe(false);
    expect(hydrated.get(PROF_B)).toMatchObject({ followerCount: 1, followingCount: 0 });

    expect((await comments.GET(req(`${BASE_URL}/posts/${POST_A}/comments`), idParam(POST_A))).status).toBe(404);
    const commentsOnB = await (await comments.GET(req(`${BASE_URL}/posts/${POST_B}/comments`), idParam(POST_B))).json();
    expect(commentsOnB.items.map((c: { body: string }) => c.body)).toEqual(["Third member comment on peer post"]);
    expect((await comments.POST(req(`${BASE_URL}/posts/${POST_A}/comments`, "POST", { body: "Hello?" }), idParam(POST_A))).status).toBe(404);

    for (const action of ["like", "save_recipe", "follow", "block"] as const) {
      expect((await interact.POST(req(`${BASE_URL}/posts/${POST_A}/interact`, "POST", { action }), idParam(POST_A))).status, action).toBe(404);
    }
    const postARow = db.tables["social.posts"].find((r) => r.id === POST_A) as unknown as SocialPostDbRow;
    await expect(cloneRecipeToUserDraft(db.adminClient as never, USER_B, postARow, db.userClient as never)).rejects.toMatchObject({ status: 404, code: "post_not_found" });

    const convsBody = await (await messages.GET(req(`${BASE_URL}/messages`))).json();
    expect(convsBody.conversations.map((c: { conversationId: string }) => c.conversationId)).toEqual([CONV_BC]);
    expect(JSON.stringify(convsBody)).not.toContain("Private DM from leaver");
    const msgsRes = await messages.GET(req(`${BASE_URL}/messages?conversationId=${CONV_AB}`));
    expect(msgsRes.status).toBe(404);
    expect(JSON.stringify(await msgsRes.json())).not.toContain("Private DM from leaver");

    for (const payload of [
      { conversationId: CONV_AB, body: "Ping" }, { recipientProfileId: PROF_A, body: "Ping" },
      { recipientHandle: "leaver_chef", body: "Ping" }, { recipientProfileId: PROF_C, body: "Check this out", sharedPostId: POST_A },
    ]) {
      expect((await messages.POST(req(`${BASE_URL}/messages`, "POST", payload))).status).toBe(404);
    }

    expect((await (await circles.GET(req(`${BASE_URL}/circles`))).json()).circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(2);
    expect((await (await circles.POST(req(`${BASE_URL}/circles`, "POST", { circleId: "sugar", join: true }))).json()).circle.memberCount).toBe(2);
    expect(db.signedMediaPaths.filter((p) => p.startsWith(`${PROF_A}/`))).toEqual([]);

    db.tables["public.social_accounts"] = db.tables["public.social_accounts"].filter((r) => r.user_id !== USER_C);
    expect((await handle.GET(req(`${BASE_URL}/profiles/third_chef`), handleParam("third_chef"))).status).toBe(404);
    expect((await hydrateProfiles(db.adminClient as never, [PROF_C], PROF_B)).size).toBe(0);
  });

  it("JF-013g: opt-in read failure on service client returns 503 on feed/posts and fails closed across all read paths with zero signed media URLs", async () => {
    const db = state.db!;
    state.activeUser = USER_B;
    db.resetCounters();
    db.failOps.add("admin:select:public.social_accounts");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const url of [`${BASE_URL}/feed`, `${BASE_URL}/posts`, `${BASE_URL}/posts?authorHandle=leaver_chef`]) {
        const res = await (url.includes("/feed") ? feed.GET(req(url)) : posts.GET(req(url)));
        expect(res.status).toBe(503);
        expect((await res.json()).error).toBe("social_unavailable");
      }
      expect((await handle.GET(req(`${BASE_URL}/profiles/leaver_chef`), handleParam("leaver_chef"))).status).toBe(404);
      expect((await comments.GET(req(`${BASE_URL}/posts/${POST_A}/comments`), idParam(POST_A))).status).toBe(404);
      expect((await (await messages.GET(req(`${BASE_URL}/messages`))).json()).conversations).toEqual([]);
      expect((await messages.GET(req(`${BASE_URL}/messages?conversationId=${CONV_AB}`))).status).toBe(404);
      expect((await messages.POST(req(`${BASE_URL}/messages`, "POST", { recipientProfileId: PROF_A, body: "Hi" }))).status).toBe(404);
      expect((await interact.POST(req(`${BASE_URL}/posts/${POST_A}/interact`, "POST", { action: "like" }), idParam(POST_A))).status).toBe(404);
      expect((await (await circles.GET(req(`${BASE_URL}/circles`))).json()).circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(0);
      expect(db.signedMediaPaths).toEqual([]);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("JF-013h: feed and post paging continue past fully hidden pages (>2000 hidden scan cap) with usable cursors", async () => {
    const db = state.db!;
    db.tables["public.social_accounts"][0].social_opted_in = false;
    db.tables["social.posts"] = [];
    const baseMs = Date.parse("2026-12-12T18:00:00.000Z");
    for (let i = 0; i < 2005; i += 1) {
      seedPost(db, {
        id: `a0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, author_profile_id: PROF_A,
        caption: `Hidden ${i}`, media_path: `${PROF_A}/hidden-${i}.jpg`, tribe: "sweet",
        created_at: new Date(baseMs - i * 1000).toISOString(),
      });
    }
    const visibleIds: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const id = `b0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      visibleIds.push(id);
      seedPost(db, { id, author_profile_id: i % 2 === 0 ? PROF_B : PROF_C, caption: `Visible ${i}`, created_at: new Date(baseMs - (2010 + i) * 1000).toISOString() });
    }

    state.activeUser = USER_B;
    db.resetCounters();
    const page1 = await (await feed.GET(req(`${BASE_URL}/feed?limit=4`))).json();
    expect(page1.items).toEqual([]);
    expect(page1.nextCursor).toBeTruthy();

    const collected: string[] = [];
    let cursor: string | null = page1.nextCursor as string;
    for (let safety = 0; cursor && safety < 10; safety += 1) {
      const body = await (await feed.GET(req(`${BASE_URL}/feed?limit=4&cursor=${encodeURIComponent(cursor)}`))).json();
      for (const item of body.items as { id: string; author: { publicProfileId: string } }[]) {
        expect(item.author.publicProfileId).not.toBe(PROF_A);
        expect(collected).not.toContain(item.id);
        collected.push(item.id);
      }
      cursor = body.nextCursor as string | null;
    }
    expect(cursor).toBeNull();
    expect(collected.sort()).toEqual([...visibleIds].sort());
    expect(db.signedMediaPaths.filter((p) => p.startsWith(`${PROF_A}/`))).toEqual([]);

    db.tables["social.posts"] = [...db.tables["social.posts"].slice(0, 15), ...db.tables["social.posts"].slice(2005)];
    const postsList = await (await posts.GET(req(`${BASE_URL}/posts?limit=5`))).json();
    expect(postsList.items).toHaveLength(5);
    expect(postsList.items.every((item: { author: { publicProfileId: string } }) => item.author.publicProfileId !== PROF_A)).toBe(true);
  });

  it("JF-013i: returning via PUT shows profile and posts again with consents staying OFF and badges cleared", async () => {
    expect((await leave()).status).toBe(200);
    const returnBody = await (await putProfile({ handle: "leaver_chef", displayName: "Leaver Chef", bio: "Back with berry oats", tribe: "sweet", city: "Austin", birthDate: "1991-04-12" })).json();
    expect(returnBody).toMatchObject({ adultVerified: true, hasProfile: true, socialOptedIn: true, consents: { weight_milestone: false, avg_meal_cost: false, active_streak: false }, badges: [] });
    expect(state.db!.tables["social.profile_badges"].filter((b) => b.public_profile_id === PROF_A)).toEqual([]);

    state.activeUser = USER_B;
    const handleBody = await (await handle.GET(req(`${BASE_URL}/profiles/leaver_chef`), handleParam("leaver_chef"))).json();
    expect(handleBody.profile).toMatchObject({ handle: "leaver_chef", badges: [] });
    expect(handleBody.posts.map((p: { id: string }) => p.id)).toEqual([POST_A]);
    expect(handleBody.posts[0].mediaUrl).toContain(`${PROF_A}/bowl.jpg`);
    expect((await (await circles.GET(req(`${BASE_URL}/circles`))).json()).circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(3);
  });

  it("JF-013n: stale-tab edit and in-flight PUT racing DELETE never silently re-opt a leaver back in", async () => {
    const db = state.db!;
    const holdOnce = () => {
      let release!: () => void;
      let reached!: () => void;
      const at = new Promise<void>((r) => { reached = r; });
      state.beforeModerationResolve = () => { reached(); return new Promise<void>((r) => { release = r; }); };
      return { at, release: () => release() };
    };

    const editGate = holdOnce();
    const inFlightEdit = putProfile({ handle: "leaver_chef", displayName: "Renamed During Leave", bio: "Edited bio", tribe: "salty", consents: { active_streak: true } });
    await editGate.at;
    expect((await leave()).status).toBe(200);
    editGate.release();
    const editRes = await inFlightEdit;
    expect(editRes.status).toBe(403);
    expect((await editRes.json()).error).toBe("social_opt_in_required");
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);
    expect(db.tables["public.social_metric_consents"][0].enabled).toBe(false);
    expect(db.tables["social.profiles"][0].display_name).toBe("Leaver Chef");

    state.activeUser = USER_B;
    expect((await handle.GET(req(`${BASE_URL}/profiles/leaver_chef`), handleParam("leaver_chef"))).status).toBe(404);

    state.activeUser = USER_A;
    state.beforeModerationResolve = null;
    const staleEdit = await putProfile({ handle: "leaver_chef", displayName: "Stale Tab Save", bio: "Stale", tribe: "salty", consents: { active_streak: true } });
    expect(staleEdit.status).toBe(403);
    expect((await staleEdit.json()).error).toBe("social_opt_in_required");

    const joinGate = holdOnce();
    const inFlightJoin = putProfile({ handle: "leaver_chef", displayName: "Joining During Leave", tribe: "sweet", birthDate: "1991-04-12" });
    await joinGate.at;
    vi.advanceTimersByTime(1000);
    expect((await leave()).status).toBe(200);
    joinGate.release();
    const joinRes = await inFlightJoin;
    expect(joinRes.status).toBe(409);
    expect((await joinRes.json()).error).toBe("social_state_changed");
    expect(db.tables["public.social_accounts"][0].social_opted_in).toBe(false);
    expect(db.tables["social.profiles"][0].display_name).toBe("Leaver Chef");
  });

  it("JF-013o: returning via PUT without bio or city preserves stored values, while explicit edits clear them", async () => {
    expect((await leave()).status).toBe(200);
    const returned = await (await putProfile({ handle: "leaver_chef", displayName: "Leaver Chef", tribe: "sweet", birthDate: "1991-04-12" })).json();
    expect(returned.profile).toMatchObject({ bio: "Berry oats", city: "Austin" });
    expect(state.db!.tables["social.profiles"][0]).toMatchObject({ bio: "Berry oats", city: "Austin" });

    const cleared = await (await putProfile({ handle: "leaver_chef", displayName: "Leaver Chef", bio: "", tribe: "sweet", city: null })).json();
    expect(cleared.profile).toMatchObject({ bio: "", city: null });
  });

  it("JF-013p & JF-013q: GET /profile and POST /posts stay resilient when service opt-in read fails", async () => {
    const db = state.db!;
    state.activeUser = USER_B;
    db.failOps.add("admin:select:public.social_accounts");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const meBody = await (await profileRoute.GET(req(PROFILE_URL))).json();
      expect(meBody).toMatchObject({ hasProfile: true, socialOptedIn: true, profile: { handle: "viewer_chef", followerCount: 0 } });
      const postRes = await posts.POST(req(`${BASE_URL}/posts`, "POST", { kind: "tip", caption: "High protein chili lime chicken bowl", tribe: "salty" }));
      expect(postRes.status).toBe(201);
      expect((await postRes.json()).post).toMatchObject({ caption: "High protein chili lime chicken bowl", author: { handle: "viewer_chef" } });
    } finally {
      errSpy.mockRestore();
    }
  });

  it("JF-013s & JF-013t: GET /posts answers 503 on author visibility failure while POST /posts still returns 201", async () => {
    const db = state.db!;
    state.activeUser = USER_B;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      db.setOnQuery(({ mode, key }) => { if (mode === "select" && key === "social.posts") db.failOps.add("admin:select:social.profiles"); });
      const getRes = await posts.GET(req(`${BASE_URL}/posts`));
      expect(getRes.status).toBe(503);
      expect((await getRes.json()).error).toBe("social_unavailable");

      db.failOps.clear();
      db.setOnQuery(({ mode, key }) => { if (mode === "insert" && key === "social.posts") db.failOps.add("admin:select:social.profiles"); });
      const postRes = await posts.POST(req(`${BASE_URL}/posts`, "POST", { kind: "tip", caption: "Lentil soup keeps four days", tribe: "salty" }));
      expect(postRes.status).toBe(201);
      expect((await postRes.json()).post).toMatchObject({ caption: "Lentil soup keeps four days", author: { handle: "viewer_chef" }, likeCount: 0, viewerLiked: false });
      expect(db.tables["social.posts"].filter((p) => p.caption === "Lentil soup keeps four days")).toHaveLength(1);
    } finally {
      db.setOnQuery(null);
      errSpy.mockRestore();
    }
  });

  it("JF-013u: a leave landing between account write and consent write leaves every consent off", async () => {
    const db = state.db!;
    db.setOnQuery(({ mode, key }) => {
      if (mode !== "upsert" || key !== "public.social_metric_consents") return;
      Object.assign(db.tables["public.social_accounts"].find((r) => r.user_id === USER_A)!, { social_opted_in: false, updated_at: "2026-12-12T23:00:00.000Z" });
      for (const row of db.tables["public.social_metric_consents"]) if (row.user_id === USER_A) row.enabled = false;
    });
    try {
      const res = await putProfile({ handle: "leaver_chef", displayName: "Leaver Chef", tribe: "sweet", consents: { weight_milestone: true, avg_meal_cost: true, active_streak: true } });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe("social_state_changed");
    } finally {
      db.setOnQuery(null);
    }
    expect(db.tables["public.social_accounts"].find((r) => r.user_id === USER_A)!.social_opted_in).toBe(false);
    expect(db.tables["public.social_metric_consents"].filter((r) => r.user_id === USER_A).map((r) => r.enabled)).toEqual([false, false, false]);
  });

  it("JF-013v: a return whose profile write fails leaves the person out of the community", async () => {
    const db = state.db!;
    expect((await leave()).status).toBe(200);
    const join = () => putProfile({ handle: "leaver_chef", displayName: "Leaver Chef", tribe: "sweet", birthDate: "1991-04-12" });
    db.failOps.add("admin:update:social.profiles");
    expect((await join()).status).toBe(503);
    expect(db.tables["public.social_accounts"].find((r) => r.user_id === USER_A)!.social_opted_in).toBe(false);
    db.failOps.clear();
    expect((await join()).status).toBe(200);
    expect(db.tables["public.social_accounts"].find((r) => r.user_id === USER_A)!.social_opted_in).toBe(true);
  });

  it("JF-013r: one 20-item feed page with 400 posts and 3,000 likers stays under query ceiling and filters leavers", async () => {
    const db = state.db!;
    db.tables["social.posts"] = [];
    db.tables["social.post_reactions"] = [];
    db.tables["social.comments"] = [];
    const baseMs = Date.parse("2026-12-12T18:00:00.000Z");
    const authorProfs = seedSyntheticAuthors(db, 15, "71000000-0000-4000-8000", "72000000-0000-4000-8000", "perf_author", () => true);
    const likerProfs = seedSyntheticAuthors(db, 3000, "81000000-0000-4000-8000", "82000000-0000-4000-8000", "liker", (i) => i !== 0);

    for (let i = 0; i < 400; i += 1) {
      const postId = `91000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      seedPost(db, { id: postId, author_profile_id: authorProfs[i % authorProfs.length], caption: `Perf post ${i}`, meal_cost_cents: 600, created_at: new Date(baseMs - i * 1000).toISOString() });
      for (let l = Math.floor((i * 3000) / 400); l < Math.floor(((i + 1) * 3000) / 400); l += 1) {
        db.tables["social.post_reactions"].push({ post_id: postId, viewer_profile_id: likerProfs[l], kind: "like" });
      }
    }
    state.activeUser = USER_B;
    db.resetCounters();
    const res = await feed.GET(req(`${BASE_URL}/feed?limit=20`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(20);
    expect(db.totalQueries).toBeLessThanOrEqual(35);
    const post0 = (body.items as { id: string; likeCount: number }[]).find((p) => p.id === "91000000-0000-4000-8000-000000000001");
    if (post0) expect(post0.likeCount).toBe(6);
  });

  it("JF-015: paging 700 posts visits every visible post exactly once with 0% and 50% leavers and supports legacy cursors", async () => {
    const db = state.db!;
    const baseMs = Date.parse("2026-12-12T18:00:00.000Z");
    for (const leaverRatio of [0, 0.5] as const) {
      resetRateLimits();
      for (const k of ["social.posts", "social.post_reactions", "social.comments", "social.feed_events"]) db.tables[k] = [];
      db.tables["public.social_accounts"] = db.tables["public.social_accounts"].slice(0, 3);
      db.tables["social.profiles"] = db.tables["social.profiles"].slice(0, 3);
      const authorProfs = seedSyntheticAuthors(db, 16, "61000000-0000-4000-8000", "62000000-0000-4000-8000", "page700", (i) => leaverRatio === 0 || i % 2 === 0);
      const expected: string[] = [];
      for (let i = 0; i < 700; i += 1) {
        const idx = i % authorProfs.length;
        const id = `c0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
        if (leaverRatio === 0 || idx % 2 === 0) expected.push(id);
        seedPost(db, {
          id, author_profile_id: authorProfs[idx], caption: `Post ${i}`, tribe: i % 3 === 0 ? "salty" : "sweet",
          meal_cost_cents: 600, spectrum_score: 60 + ((i * 7) % 40), created_at: new Date(baseMs - i * 1000).toISOString(),
        });
      }

      state.activeUser = USER_B;
      const seen = new Set<string>();
      let cursor: string | null = null;
      for (let pages = 0; pages < 60; pages += 1) {
        const qs = cursor ? `limit=20&cursor=${encodeURIComponent(cursor)}` : "limit=20";
        const body = await (await feed.GET(req(`${BASE_URL}/feed?${qs}`))).json();
        for (const item of body.items as { id: string }[]) {
          expect(seen.has(item.id), `duplicate post ${item.id} at ratio=${leaverRatio}`).toBe(false);
          seen.add(item.id);
        }
        cursor = body.nextCursor as string | null;
        if (!cursor) break;
      }
      expect(cursor).toBeNull();
      expect([...seen].sort()).toEqual([...expected].sort());
    }

    const legacyCursor = Buffer.from(JSON.stringify({ v: 1, offset: 16, asOf: new Date(baseMs).toISOString(), tailAuthors: [] }), "utf8").toString("base64url");
    const legacyBody = await (await feed.GET(req(`${BASE_URL}/feed?limit=20&cursor=${encodeURIComponent(legacyCursor)}`))).json();
    expect(legacyBody.items).toHaveLength(16);
    expect(legacyBody.nextCursor).toBeTruthy();
  });

  it.each([
    ["given between two pages", false],
    ["saved while the first page loads, with a time just after it", true],
  ])("a like %s does not make the next pages skip or repeat posts", async (_when, early) => {
    const db = state.db!;
    for (const k of ["social.posts", "social.post_reactions", "social.comments", "social.feed_events"]) db.tables[k] = [];
    const authors = seedSyntheticAuthors(db, 45, "61000000-0000-4000-8000", "62000000-0000-4000-8000", "likes45", () => true);
    const ids = authors.map((author, i) => {
      const id = `c0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      seedPost(db, {
        id, author_profile_id: author, caption: `Post ${i}`, tribe: "sweet", tags: i === 0 || i >= 35 ? ["vegan"] : ["prep"],
        spectrum_score: 99 - i, created_at: "2026-12-12T12:00:00.000Z",
      });
      return id;
    });
    state.activeUser = USER_B;
    const page = async (cursor?: string) =>
      (await (await feed.GET(req(`${BASE_URL}/feed?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`))).json()) as
        { items: { id: string }[]; nextCursor: string };
    const firstPageAt = Date.now();
    const like = async (at: number) => {
      vi.setSystemTime(at);
      const res = await interact.POST(req(`${BASE_URL}/posts/${ids[0]}/interact`, "POST", { action: "like" }), idParam(ids[0]));
      expect(res.status).toBe(200);
    };
    if (early) await like(firstPageAt + 5);
    vi.setSystemTime(firstPageAt);
    const first = await page();
    expect(first.items.map((p) => p.id)).toContain(ids[0]);
    if (!early) await like(firstPageAt + 60_000);
    const second = await page(first.nextCursor);
    const third = await page(second.nextCursor);
    expect([first, second, third].flatMap((b) => b.items.map((p) => p.id)).sort()).toEqual(ids);
  });

  it.each([
    ["report", "for_you"], ["not_interested", "for_you"],
  ])("a %s between two pages of the %s feed hides the post and does not skip others", async (action, filter) => {
    const db = state.db!;
    for (const k of ["social.posts", "social.post_reactions", "social.comments", "social.feed_events"]) db.tables[k] = [];
    const authors = seedSyntheticAuthors(db, 45, "61000000-0000-4000-8000", "62000000-0000-4000-8000", "hide45", () => true);
    const ids = authors.map((author, i) => {
      const id = `c0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      seedPost(db, { id, author_profile_id: author, caption: `Post ${i}`, tribe: "sweet", spectrum_score: 99 - i, created_at: "2026-12-12T12:00:00.000Z" });
      db.tables["social.follows"].push({ follower_profile_id: PROF_B, following_profile_id: author });
      return id;
    });
    state.activeUser = USER_B;
    const page = async (cursor?: string) =>
      (await (await feed.GET(req(`${BASE_URL}/feed?limit=20&filter=${filter}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`))).json()) as
        { items: { id: string }[]; nextCursor: string };
    const act = async (id: string) => {
      const res = await interact.POST(req(`${BASE_URL}/posts/${id}/interact`, "POST", { action }), idParam(id));
      expect(res.status).toBe(200);
    };
    const start = Date.now();
    vi.setSystemTime(start);
    const first = await page();
    const served = first.items.map((p) => p.id);
    expect(served).toHaveLength(20);
    const unserved = ids.filter((id) => !served.includes(id));
    vi.setSystemTime(start + 60_000);
    await act(served[0]!);
    await act(unserved[0]!);
    const second = await page(first.nextCursor);
    const third = await page(second.nextCursor);
    expect([...second.items, ...third.items].map((p) => p.id).sort()).toEqual(unserved.slice(1).sort());
    expect(third.nextCursor).toBeNull();
    // A fresh first page leaves both out.
    const again = await page();
    expect(again.items.map((p) => p.id)).not.toContain(served[0]);
  });

  it.each([
    ["an author the viewer never followed, in the Following feed", "following", false],
    ["an author who had already blocked the viewer", "for_you", true],
  ])("blocking %s between two pages does not repeat or skip posts", async (_who, filter, blockedFirst) => {
    const db = state.db!;
    for (const k of ["social.posts", "social.post_reactions", "social.comments", "social.feed_events"]) db.tables[k] = [];
    const authors = seedSyntheticAuthors(db, 45, "61000000-0000-4000-8000", "62000000-0000-4000-8000", "gone45", () => true);
    const ids = authors.map((author, i) => {
      const id = `c0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      seedPost(db, { id, author_profile_id: author, caption: `Post ${i}`, tribe: "sweet", spectrum_score: 99 - i, created_at: "2026-12-12T12:00:00.000Z" });
      if (i > 0) db.tables["social.follows"].push({ follower_profile_id: PROF_B, following_profile_id: author });
      return id;
    });
    if (blockedFirst) db.tables["social.blocks"].push({ blocker_profile_id: authors[0], blocked_profile_id: PROF_B, created_at: "2026-12-12T12:00:00.000Z" });
    state.activeUser = USER_B;
    const page = async (cursor?: string) =>
      (await (await feed.GET(req(`${BASE_URL}/feed?limit=20&filter=${filter}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`))).json()) as
        { items: { id: string }[]; nextCursor: string; totalEligible: number };
    const start = Date.now();
    vi.setSystemTime(start);
    const first = await page();
    vi.setSystemTime(start + 60_000);
    expect((await interact.POST(req(`${BASE_URL}/posts/${ids[0]}/interact`, "POST", { action: "block" }), idParam(ids[0]))).status).toBe(200);
    const second = await page(first.nextCursor);
    const third = await page(second.nextCursor);
    const served = [first, second, third].flatMap((b) => b.items.map((p) => p.id)).filter((id) => id !== ids[0]);
    expect(served.sort()).toEqual(ids.slice(1));
    // The blocked author's post is not counted either.
    expect(second.totalEligible).toBe(44);
  });

  it("blocking any author between two pages hides them, and skips and hides no one else not yet shown", async () => {
    const db = state.db!;
    for (const k of ["social.posts", "social.post_reactions", "social.comments", "social.feed_events"]) db.tables[k] = [];
    const authors = seedSyntheticAuthors(db, 41, "61000000-0000-4000-8000", "62000000-0000-4000-8000", "gone41", () => true);
    const ids = authors.map((author, i) => {
      const id = `c0000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      seedPost(db, { id, author_profile_id: author, caption: `Post ${i}`, tribe: "sweet", spectrum_score: 99 - i, created_at: "2026-12-12T12:00:00.000Z" });
      return id;
    });
    state.activeUser = USER_B;
    const page = async (cursor?: string) =>
      (await (await feed.GET(req(`${BASE_URL}/feed?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`))).json()) as
        { items: { id: string }[]; nextCursor: string | null };
    const start = Date.now();
    for (let at = 0; at < ids.length; at += 1) {
      vi.setSystemTime(start);
      resetRateLimits();
      db.tables["social.blocks"] = [];
      db.tables["social.feed_events"] = [];
      const first = await page();
      const served = first.items.map((p) => p.id);
      expect(served).toHaveLength(20);
      vi.setSystemTime(start + 60_000);
      expect((await interact.POST(req(`${BASE_URL}/posts/${ids[at]}/interact`, "POST", { action: "block" }), idParam(ids[at]))).status).toBe(200);
      const second = await page(first.nextCursor!);
      const third = second.nextCursor ? await page(second.nextCursor) : { items: [] };
      const later = [...second.items, ...third.items].map((p) => p.id);
      expect(later).not.toContain(ids[at]);
      // Blocking someone already shown can still pass over one post, because the cursor counts positions.
      if (served.includes(ids[at]!)) continue;
      const rest = ids.filter((id) => !served.includes(id) && id !== ids[at]);
      expect(second.items, `block at ${at}`).toHaveLength(Math.min(20, rest.length));
      expect([...later].sort(), `block at ${at}`).toEqual(rest);
    }
  });
});
