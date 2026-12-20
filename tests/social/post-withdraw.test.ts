import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, handleParam, idParam, req, seedAccount, seedPost, type MockDb } from "./_harness";

const USER_A = "10000000-0000-4000-8000-000000000701";
const PROF_A = "11000000-0000-4000-8000-000000000701";
const USER_B = "20000000-0000-4000-8000-000000000702";
const PROF_B = "22000000-0000-4000-8000-000000000702";
const USER_NO_PROFILE = "30000000-0000-4000-8000-000000000703";
const POST_A1 = "44000000-0000-4000-8000-000000000701";
const POST_A2 = "44000000-0000-4000-8000-000000000702";
const POST_A_PENDING = "44000000-0000-4000-8000-000000000703";
const POST_A_REJECTED = "44000000-0000-4000-8000-000000000704";
const POST_A_MOD_REMOVED = "44000000-0000-4000-8000-000000000705";
const POST_B1 = "44000000-0000-4000-8000-000000000706";
const POST_UNKNOWN = "44000000-0000-4000-8000-000000000799";
const CONV_AB = "55000000-0000-4000-8000-000000000701";
const SAVED_RECIPE_ID = "66000000-0000-4000-8000-000000000701";

const state = vi.hoisted(() => ({
  authMode: "active" as "active" | "unauth" | "mismatch",
  activeUser: "",
  db: null as MockDb | null,
  adminCalls: 0,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (state.authMode === "unauth") throw new actual.HttpError(401, "unauthorized", "Sign in required.");
      if (state.authMode === "mismatch") throw new actual.HttpError(409, "account_mismatch", "Account mismatch.");
      return { userId: state.activeUser, client: state.db!.userClient };
    }),
  };
});
vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => { state.adminCalls += 1; return state.db!.adminClient; }),
}));

import * as postByIdRoute from "@/app/api/social/posts/[id]/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as handleRoute from "@/app/api/social/profiles/[handle]/route";
import * as circlesRoute from "@/app/api/social/circles/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { cloneRecipeToUserDraft, type SocialPostDbRow } from "@/lib/server/social-store";

const del = (id: string, query = "", body?: unknown) =>
  postByIdRoute.DELETE(req(`http://localhost/api/social/posts/${id}${query}`, "DELETE", body), idParam(id));

describe("DELETE /api/social/posts/[id] — withdraw own post", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T10:00:00.000Z"));
    resetRateLimits();
    state.authMode = "active";
    state.activeUser = USER_A;
    state.adminCalls = 0;
    const db = (state.db = createMockDb());

    seedAccount(db, { userId: USER_A, profileId: PROF_A, handle: "author_alpha", displayName: "Author Alpha", birthDate: "1991-04-12", city: "Los Angeles" });
    seedAccount(db, { userId: USER_B, profileId: PROF_B, handle: "peer_beta", displayName: "Peer Beta", birthDate: "1990-06-18", tribe: "salty", city: "Los Angeles" });
    db.tables["social.circle_members"].push(
      { circle_id: "c-sugar", public_profile_id: PROF_A },
      { circle_id: "c-sugar", public_profile_id: PROF_B },
      { circle_id: "c-under8", public_profile_id: PROF_A },
    );
    seedPost(db, {
      id: POST_A1, author_profile_id: PROF_A, kind: "recipe", caption: "Withdrawable cinnamon oats under $6",
      media_path: `${PROF_A}/oats-photo.jpg`, poster_path: `${PROF_A}/oats-poster.jpg`, mime_type: "image/jpeg",
      tribe: "sweet", city: "Los Angeles", tags: ["oats", "budget"], meal_cost_cents: 550, spectrum_score: 90,
      recipe_payload: { title: "Cinnamon Oats", kcal: 380, proteinG: 32, carbsG: 45, fatG: 7, ingredients: [{ name: "Oats, rolled", grams: 60 }] },
      created_at: "2026-12-12T12:00:00.000Z", updated_at: "2026-12-12T12:00:00.000Z",
    });
    seedPost(db, {
      id: POST_A2, author_profile_id: PROF_A, caption: "Second live post from Alpha",
      tribe: "sweet", city: "Los Angeles", tags: ["tips"], meal_cost_cents: 600, spectrum_score: 88,
      created_at: "2026-12-12T11:00:00.000Z",
    });
    seedPost(db, {
      id: POST_A_PENDING, author_profile_id: PROF_A, caption: "Pending review draft from Alpha",
      tribe: "sweet", city: "Los Angeles", tags: [], meal_cost_cents: null, status: "pending_review",
      spectrum_score: 70, created_at: "2026-12-12T10:30:00.000Z",
    });
    seedPost(db, {
      id: POST_A_REJECTED, author_profile_id: PROF_A, caption: "Moderator rejected post",
      tribe: "sweet", city: "Los Angeles", tags: [], meal_cost_cents: null, status: "rejected",
      spectrum_score: 20, created_at: "2026-12-12T09:00:00.000Z",
    });
    seedPost(db, {
      id: POST_A_MOD_REMOVED, author_profile_id: PROF_A, caption: "Moderator removed post",
      tribe: "sweet", city: "Los Angeles", tags: [], meal_cost_cents: null, status: "removed",
      spectrum_score: 30, created_at: "2026-12-12T08:00:00.000Z",
    });
    seedPost(db, {
      id: POST_B1, author_profile_id: PROF_B, caption: "Peer Beta savory rice bowl",
      media_path: `${PROF_B}/bowl.jpg`, mime_type: "image/jpeg", city: "Los Angeles",
      tags: ["savory"], meal_cost_cents: 700, spectrum_score: 86,
    });
    db.tables["social.comments"].push({
      id: "77000000-0000-4000-8000-000000000701", post_id: POST_A1, author_profile_id: PROF_B,
      body: "Looks delicious!", spectrum_score: 90, status: "published", created_at: "2026-12-12T12:05:00.000Z",
    });
    db.tables["social.post_reactions"].push({ post_id: POST_A1, viewer_profile_id: PROF_B, kind: "save_recipe" }, { post_id: POST_A1, viewer_profile_id: PROF_B, kind: "like" });
    db.tables["public.recipes"].push({ id: SAVED_RECIPE_ID, user_id: USER_B, name: "Cinnamon Oats", rev: 1, deleted_at: null });
    db.tables["social.conversations"].push({ id: CONV_AB, updated_at: "2026-12-12T12:15:00.000Z" });
    db.tables["social.conversation_members"].push({ conversation_id: CONV_AB, profile_id: PROF_A, last_read_at: null }, { conversation_id: CONV_AB, profile_id: PROF_B, last_read_at: null });
    db.tables["social.messages"].push(
      { id: "88000000-0000-4000-8000-000000000701", conversation_id: CONV_AB, sender_profile_id: PROF_B, body: "Here is Beta's bowl", shared_post_id: POST_B1, spectrum_score: 90, created_at: "2026-12-12T12:10:00.000Z" },
      { id: "88000000-0000-4000-8000-000000000702", conversation_id: CONV_AB, sender_profile_id: PROF_A, body: "Try my oats recipe", shared_post_id: POST_A1, spectrum_score: 90, created_at: "2026-12-12T12:15:00.000Z" },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("enforces requireUser (401/409), rate limit (429), and UUID validation (400) before touching adminClient", async () => {
    for (const [mode, id, status] of [["unauth", POST_A1, 401], ["mismatch", POST_A1, 409], ["active", "not-a-uuid", 400]] as const) {
      state.authMode = mode;
      const res = await del(id);
      expect(res.status).toBe(status);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(state.adminCalls).toBe(0);
    }

    resetRateLimits();
    for (let i = 0; i < 20; i += 1) expect((await del(POST_A1)).status).toBe(200);
    const limited = await del(POST_A1);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("cache-control")).toBe("no-store");
  });

  it("lets owner withdraw published and pending_review posts in one conditional author-scoped write without deleting media or saved recipes", async () => {
    const db = state.db!;
    const res = await del(POST_A1, `?authorProfileId=${PROF_B}`, { authorProfileId: PROF_B });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, id: POST_A1, status: "removed" });

    const postUpdates = db.updateCalls.filter((u) => u.key === "social.posts");
    expect(postUpdates).toHaveLength(1);
    expect(postUpdates[0].filters).toEqual(expect.arrayContaining([
      { kind: "eq", col: "id", val: POST_A1 },
      { kind: "eq", col: "author_profile_id", val: PROF_A },
      { kind: "in", col: "status", val: ["published", "pending_review"] },
    ]));
    expect(db.tables["social.posts"].find((p) => p.id === POST_A1)?.status).toBe("removed");
    expect(db.removedPaths).toEqual([]);
    expect(db.tables["public.recipes"].find((r) => r.id === SAVED_RECIPE_ID)).toBeTruthy();
    expect(db.tables["social.moderation_audit"]).toHaveLength(0);

    expect((await del(POST_A_PENDING)).status).toBe(200);
    expect(db.tables["social.posts"].find((p) => p.id === POST_A_PENDING)?.status).toBe("removed");
  });

  it("returns the same 404 for another member's post, unknown post, and no-profile user without mutating anything", async () => {
    const db = state.db!;
    const before = { ...db.tables["social.posts"].find((p) => p.id === POST_A1)! };
    state.activeUser = USER_B;
    const foreign = await del(POST_A1, "", { authorProfileId: PROF_A });
    const unknown = await del(POST_UNKNOWN);
    const [foreignBody, unknownBody] = [await foreign.json(), await unknown.json()];
    expect([foreign.status, unknown.status]).toEqual([404, 404]);
    expect(foreignBody).toEqual(unknownBody);
    expect(db.tables["social.posts"].find((p) => p.id === POST_A1)).toEqual(before);

    state.activeUser = USER_NO_PROFILE;
    const noProf = await del(POST_A1);
    expect(noProf.status).toBe(404);
    expect(await noProf.json()).toEqual(unknownBody);
  });

  it("is idempotent on repeat withdrawal and changes nothing on the second call", async () => {
    const db = state.db!;
    expect((await del(POST_A1)).status).toBe(200);
    const afterFirst = { ...db.tables["social.posts"].find((p) => p.id === POST_A1)! };
    vi.advanceTimersByTime(60_000);
    const second = await del(POST_A1);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ok: true, id: POST_A1, status: "removed" });
    expect(db.tables["social.posts"].find((p) => p.id === POST_A1)).toEqual(afterFirst);
    expect(db.updateCalls.filter((u) => u.key === "social.posts")[1].matched).toBe(0);
  });

  it("never relabels or mutates a moderator-rejected or moderator-removed post", async () => {
    const db = state.db!;
    const beforeRej = { ...db.tables["social.posts"].find((p) => p.id === POST_A_REJECTED)! };
    const beforeModRem = { ...db.tables["social.posts"].find((p) => p.id === POST_A_MOD_REMOVED)! };
    const rejRes = await del(POST_A_REJECTED);
    expect(rejRes.status).toBe(409);
    expect((await rejRes.json()).error).toBe("post_moderated");
    expect(db.tables["social.posts"].find((p) => p.id === POST_A_REJECTED)).toEqual(beforeRej);

    expect((await del(POST_A_MOD_REMOVED)).status).toBe(200);
    expect(db.tables["social.posts"].find((p) => p.id === POST_A_MOD_REMOVED)).toEqual(beforeModRem);
    expect(db.updateCalls.filter((u) => u.key === "social.posts").every((c) => c.matched === 0)).toBe(true);
    expect(db.tables["social.moderation_audit"]).toHaveLength(0);
  });

  it.each([
    ["opted-out", POST_A1, (db: MockDb) => { db.tables["public.social_accounts"][0].social_opted_in = false; }],
    ["suspended", POST_A2, (db: MockDb) => { db.tables["public.social_accounts"][0].social_opted_in = true; db.tables["social.profiles"][0].is_active = false; }],
    ["lost-adult-verification", POST_A_PENDING, (db: MockDb) => {
      Object.assign(db.tables["social.profiles"][0], { is_active: true, is_adult: false });
      db.tables["public.social_accounts"][0].adult_verified = false;
    }],
  ])("allows %s owner to withdraw own post without granting peer access", async (label, postId, setup) => {
    const db = state.db!;
    setup(db);
    const res = await del(postId);
    expect(res.status, `${label} owner must be able to withdraw own post`).toBe(200);
    expect(await res.json()).toEqual({ ok: true, id: postId, status: "removed" });
    expect(db.tables["social.posts"].find((p) => p.id === postId)?.status).toBe("removed");

    const peer = await del(POST_B1);
    expect(peer.status).toBe(404);
    const peerText = await peer.text();
    expect(peerText).not.toContain("Peer Beta");
    expect(peerText).not.toContain(PROF_B);
  });

  it("hides a withdrawn post from every reader and mints zero signed media URLs for it", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    const db = state.db!;
    state.activeUser = USER_B;
    const beforePage1 = await (await feedRoute.GET(req("http://localhost/api/social/feed?limit=1"))).json();
    expect(beforePage1.nextCursor).toBeTruthy();

    state.activeUser = USER_A;
    expect((await del(POST_A1)).status).toBe(200);
    state.activeUser = USER_B;
    db.resetCounters();

    const feedIds = (await (await feedRoute.GET(req("http://localhost/api/social/feed"))).json()).items.map((p: { id: string }) => p.id);
    expect(feedIds).not.toContain(POST_A1);
    expect(feedIds).toEqual(expect.arrayContaining([POST_A2, POST_B1]));

    const cursorIds = (await (await feedRoute.GET(req(`http://localhost/api/social/feed?limit=1&cursor=${encodeURIComponent(beforePage1.nextCursor)}`))).json()).items.map((p: { id: string }) => p.id);
    expect(cursorIds).not.toContain(POST_A1);

    expect((await (await postsRoute.GET(req("http://localhost/api/social/posts"))).json()).items.map((p: { id: string }) => p.id)).not.toContain(POST_A1);
    expect((await (await postsRoute.GET(req("http://localhost/api/social/posts?authorHandle=author_alpha"))).json()).items.map((p: { id: string }) => p.id)).toEqual([POST_A2]);
    expect((await (await handleRoute.GET(req("http://localhost/api/social/profiles/author_alpha"), handleParam("author_alpha"))).json()).posts.map((p: { id: string }) => p.id)).toEqual([POST_A2]);

    const circles = (await (await circlesRoute.GET(req("http://localhost/api/social/circles"))).json()).circles;
    expect(circles.find((c: { slug: string }) => c.slug === "sugar").memberCount).toBe(2);
    const circleFeedIds = (await (await feedRoute.GET(req("http://localhost/api/social/feed?circle=under-8-meals"))).json()).items.map((p: { id: string }) => p.id);
    expect(circleFeedIds).not.toContain(POST_A1);
    expect(circleFeedIds).toContain(POST_A2);

    expect((await commentsRoute.GET(req(`http://localhost/api/social/posts/${POST_A1}/comments`), idParam(POST_A1))).status).toBe(404);
    expect((await commentsRoute.POST(req(`http://localhost/api/social/posts/${POST_A1}/comments`, "POST", { body: "Still there?" }), idParam(POST_A1))).status).toBe(404);

    for (const payload of [
      { action: "like" }, { action: "unlike" }, { action: "save_recipe" }, { action: "follow" },
      { action: "unfollow" }, { action: "not_interested" }, { action: "report", reason: "test" },
      { action: "block" }, { action: "watch_event", watchMs: 3000, completed: true },
    ]) {
      expect((await interactRoute.POST(req(`http://localhost/api/social/posts/${POST_A1}/interact`, "POST", payload), idParam(POST_A1))).status, payload.action).toBe(404);
    }

    const withdrawnRow = db.tables["social.posts"].find((p) => p.id === POST_A1) as unknown as SocialPostDbRow;
    await expect(cloneRecipeToUserDraft(db.adminClient as never, USER_B, withdrawnRow, db.userClient as never)).rejects.toMatchObject({ status: 404, code: "post_not_found" });
    expect(db.tables["public.recipes"].find((r) => r.id === SAVED_RECIPE_ID)).toBeTruthy();

    expect((await messagesRoute.POST(req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_A, body: "Sharing withdrawn post", sharedPostId: POST_A1 }))).status).toBe(404);
    const convList = (await (await messagesRoute.GET(req("http://localhost/api/social/messages"))).json()).conversations;
    expect(convList).toHaveLength(1);
    expect(convList[0].lastMessage).toMatchObject({ body: "Try my oats recipe", sharedPostId: null });

    const msgs = (await (await messagesRoute.GET(req(`http://localhost/api/social/messages?conversationId=${CONV_AB}`))).json()).messages;
    expect(msgs.find((m: { body: string }) => m.body === "Here is Beta's bowl").sharedPostId).toBe(POST_B1);
    expect(msgs.find((m: { body: string }) => m.body === "Try my oats recipe").sharedPostId).toBeNull();
    expect(db.signedMediaPaths.filter((p) => p === `${PROF_A}/oats-photo.jpg` || p === `${PROF_A}/oats-poster.jpg`)).toEqual([]);
  });
});
