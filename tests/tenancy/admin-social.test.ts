import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syntheticJpeg } from "../helpers/synthetic-images";
import { SOCIAL_IDS, createMockDb, expectAuthUser, socialAcct, socialProf, socialReq } from "./_mock-db";

const { A: USER_A, B: USER_B, PROF_A, PROF_B } = SOCIAL_IDS;
const [POST_B, CONV_AB] = ["33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
const mocks = vi.hoisted(() => ({
  authMode: "userA" as "unauth" | "mismatch" | "userA" | "userB" | "minorC",
  db: null as ReturnType<typeof createMockDb> | null,
  adminCalls: 0,
  moderationUnavailable: false,
  moderationScore: 72,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return { ...actual, requireUser: vi.fn((r: Request) => expectAuthUser(r, mocks.authMode, mocks.db!.client, actual.HttpError)) };
});
vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn(() => { mocks.adminCalls += 1; return mocks.db!.client; }) }));
vi.mock("@/lib/server/account-day", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/account-day")>("@/lib/server/account-day")),
  accountDay: vi.fn(async () => ({ date: "2026-12-12", source: "client" as const })),
}));
vi.mock("@/lib/social/moderation", async () => {
  const actual = await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation");
  const verdict = (msg: string, okCode: string, badCode: string, isText: boolean) => {
    if (mocks.moderationUnavailable) throw new actual.ModerationUnavailableError(msg);
    const passed = mocks.moderationScore >= 45;
    return {
      passed, spectrumScore: mocks.moderationScore, domainOk: isText ? passed : true,
      visualOk: isText ? true : passed, reasonCodes: [passed ? okCode : badCode],
    };
  };
  return {
    ...actual,
    moderateSocialText: vi.fn(async () => verdict("Provider down", "supportive", "below_threshold", true)),
    moderateSocialMedia: vi.fn(async () => verdict("Vision down", "authentic_food", "nudity_or_explicit", false)),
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

const req = socialReq;
const postCtx = { params: Promise.resolve({ id: POST_B }) };
const handleCtx = { params: Promise.resolve({ handle: "canary_salty" }) };
const adaptBody = (requestId: string) => ({ requestId, rulesToken: { rulesVersion: 0, evidenceVersion: 1 }, choices: [] });
const noneOf = (text: string, ...secrets: string[]) => secrets.forEach((s) => expect(text).not.toContain(s));
const [acct, prof] = [socialAcct, socialProf];
const expectNoStore = async (res: Response, status: number) => {
  expect(res.status).toBe(status);
  expect(res.headers.get("cache-control")).toBe("no-store");
};
const routeCalls: [boolean, () => Promise<Response>, boolean?][] = [
  [false, () => profileRoute.GET(req("/profile"))],
  [false, () => profileRoute.PUT(req("/profile", "PUT", { handle: "a_user", displayName: "A", bio: "", tribe: "sweet" }))],
  [true, () => handleRoute.GET(req("/profiles/canary_salty"), handleCtx), true],
  [true, () => feedRoute.GET(req("/feed"))],
  [true, () => postsRoute.GET(req("/posts"))],
  [true, () => postsRoute.POST(req("/posts", "POST", { kind: "tip", caption: "hi", tribe: "sweet" }))],
  [true, () => postRoute.GET(req(`/posts/${POST_B}`), postCtx), true],
  [false, () => postRoute.DELETE(req(`/posts/${POST_B}`, "DELETE"), postCtx)],
  [true, () => uploadRoute.POST(req("/media/upload-url", "POST", { mimeType: "image/jpeg", byteLength: 1000 }))],
  [true, () => interactRoute.POST(req(`/posts/${POST_B}/interact`, "POST", { action: "like" }), postCtx), true],
  [true, () => adaptRoute.GET(req(`/posts/${POST_B}/adapt`), postCtx), true],
  [true, () => adaptRoute.POST(req(`/posts/${POST_B}/adapt`, "POST", adaptBody("req-1")), postCtx), true],
  [true, () => commentsRoute.GET(req(`/posts/${POST_B}/comments`), postCtx), true],
  [true, () => commentsRoute.POST(req(`/posts/${POST_B}/comments`, "POST", { body: "nice!" }), postCtx), true],
  [true, () => messagesRoute.GET(req("/messages"))],
  [true, () => messagesRoute.POST(req("/messages", "POST", { recipientProfileId: PROF_B, body: "hey" }))],
  [true, () => circlesRoute.GET(req("/circles"))],
  [true, () => circlesRoute.POST(req("/circles", "POST", { circleId: "sugar", join: true }))],
];
const AUTO_IDS = [
  "social.posts", "social.comments", "social.messages", "social.conversations", "public.recipes", "public.recipe_revisions",
];

describe("JADOS social routes tenancy, 18+ gate, block isolation, and fail-closed guards", () => {
  beforeEach(() => {
    resetRateLimits();
    mocks.authMode = "userA";
    mocks.adminCalls = 0;
    mocks.moderationUnavailable = false;
    mocks.moderationScore = 72;
    mocks.db = createMockDb({
      "public.social_accounts": [acct(USER_A, PROF_A, "1991-03-14", "sweet"), acct(USER_B, PROF_B, "1990-07-07", "salty")],
      "public.user_settings": [{ user_id: SOCIAL_IDS.C, profile_inputs: { birthDate: "2012-05-01" } }],
      "public.social_metric_consents": [], "public.weigh_ins": [],
      "public.health_workouts": [], "public.constraint_profiles": [],
      "social.circles": ["sugar", "salt"].map((s) => ({
        id: `c-${s}`, slug: s, name: s[0].toUpperCase() + s.slice(1),
        tribe: s === "sugar" ? "sweet" : "salty", city: null, description: `${s === "sugar" ? "Sweet" : "Salty"} tribe`,
      })),
      "social.profiles": [
        prof(PROF_A, USER_A, "canary_sweet", "Canary Sweet", "sweet", "Austin", "Berry oats crew"),
        prof(PROF_B, USER_B, "canary_salty", "Canary Salty", "salty", "LA", "Savory bowl crew"),
      ],
      "social.profile_badges": [], "social.comments": [],
      "social.conversations": [], "social.conversation_members": [], "social.messages": [],
      "social.posts": [{
        id: POST_B, author_profile_id: PROF_B, kind: "tip", caption: "Canary Secret B Post",
        media_path: null, poster_path: null, mime_type: null, duration_sec: null, tribe: "salty", city: "LA",
        tags: ["savory"], recipe_payload: null, meal_cost_cents: 700, status: "published",
        spectrum_score: 75, created_at: "2026-12-12T10:00:00Z",
      }],
    }, { autoIdTables: AUTO_IDS, logEntryItems: true });
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("enforces requireUser & x-smc-account BEFORE calling adminClient on every route", async () => {
    for (const [mode, status] of [["unauth", 401], ["mismatch", 409]] as const) {
      mocks.authMode = mode;
      for (const [, run] of routeCalls) await expectNoStore(await run(), status);
      expect(mocks.adminCalls).toBe(0);
    }
  });

  it("never lets A withdraw B's canary post", async () => {
    const post = () => mocks.db!.tables["social.posts"].find((p) => p.id === POST_B);
    const before = structuredClone(post());
    const res = await postRoute.DELETE(req(`/posts/${POST_B}`, "DELETE"), postCtx);
    expect(res.status).toBe(404);
    noneOf(await res.text(), USER_B);
    expect(post()).toEqual(before);
  });

  it("refuses under-18 users on every community route while letting GET /profile report adultVerified=false", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    mocks.authMode = "minorC";
    const getRes = await profileRoute.GET(req("/profile"));
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toMatchObject({ adultVerified: false, hasProfile: false });
    const putRes = await profileRoute.PUT(req("/profile", "PUT", {
      handle: "minor_user", displayName: "Young Account", bio: "hello", tribe: "sweet", birthDate: "2012-05-01",
    }));
    expect(putRes.status).toBe(403);
    expect((await putRes.json()).error).toBe("adult_required");
    for (const [gated, run] of routeCalls) {
      if (!gated) continue;
      const res = await run();
      await expectNoStore(res, 403);
      expect((await res.json()).error).toBe("adult_required");
    }
  });

  it("enforces mutual block isolation and leaks zero canary user_id/birthDate/private secrets", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    const t = mocks.db!.tables;
    t["social.comments"].push({
      id: crypto.randomUUID(), post_id: POST_B, author_profile_id: PROF_B, body: "Canary comment B",
      spectrum_score: 80, status: "published", created_at: "2026-12-12T10:05:00Z",
    });
    t["social.conversations"].push({ id: CONV_AB, updated_at: "2026-12-12T10:10:00Z" });
    t["social.conversation_members"].push(...[PROF_A, PROF_B].map((profile_id) => ({
      conversation_id: CONV_AB, profile_id, last_read_at: null,
    })));
    t["social.messages"].push({
      id: crypto.randomUUID(), conversation_id: CONV_AB, sender_profile_id: PROF_B, body: "Canary DM from B",
      shared_post_id: null, spectrum_score: 70, created_at: "2026-12-12T10:10:00Z",
    });
    expect((await interactRoute.POST(req(`/posts/${POST_B}/interact`, "POST", { action: "block" }), postCtx)).status).toBe(200);
    const feedRes = await feedRoute.GET(req("/feed"));
    expect(feedRes.status).toBe(200);
    noneOf(await feedRes.text(), "Canary Secret B Post", USER_B, "1990-07-07");
    const postsRes = await postsRoute.GET(req("/posts"));
    expect(postsRes.status).toBe(200);
    noneOf(await postsRes.text(), "Canary Secret B Post");
    for (const [, run, blk] of routeCalls) if (blk) expect((await run()).status).toBe(404);
    expect(await (await messagesRoute.GET(req("/messages"))).json()).toEqual({ conversations: [] });
    expect((await messagesRoute.POST(req("/messages", "POST", { recipientProfileId: PROF_B, body: "hello again" }))).status).toBe(403);
  });

  it("rejects foreign mediaPath ownership, removes quarantined media on 503 moderation failure, and fails closed", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    const photo = (caption: string, mediaPath: string) => ({
      kind: "photo", caption, mediaPath, mimeType: "image/jpeg", previewFramesBase64: ["aGVsbG8="], tribe: "sweet",
    });
    expect((await postsRoute.POST(req("/posts", "POST", photo("Trying someone else's storage path", `${PROF_B}/stolen.jpg`))))
      .status).toBe(400);
    const ownMedia = `${PROF_A}/quarantine-test.jpg`;
    mocks.db!.storageFiles.set(ownMedia, Buffer.from(syntheticJpeg()).toString("base64"));
    mocks.moderationUnavailable = true;
    const failPost = await postsRoute.POST(req("/posts", "POST", photo("Fresh blueberry protein waffles", ownMedia)));
    expect(failPost.status).toBe(503);
    expect((await failPost.json()).error).toBe("moderation_unavailable");
    // The server moves an upload to its own name and stores what it read under another, before the review, and removes both.
    const ownName = expect.stringMatching(new RegExp(`^${PROF_A}/[0-9a-f-]{36}\\.jpg$`)), removed = mocks.db!.removedPaths;
    expect(removed).toEqual([ownName, ownName, ownName]); expect(new Set(removed).size).toBe(2);
    expect([...mocks.db!.storageFiles.keys()].filter((p) => p.startsWith(PROF_A))).toEqual([]);
    expect(mocks.db!.signedUrlCalls).toHaveLength(0);
    expect(mocks.db!.tables["social.posts"].filter((p) => p.author_profile_id === PROF_A)).toHaveLength(0);
    expect((await commentsRoute.POST(req(`/posts/${POST_B}/comments`, "POST", { body: "Nice bowl!" }), postCtx)).status).toBe(503);
    mocks.db!.tables["social.dm_preferences"] = [
      { profile_id: PROF_B, allow_dms_from: "members", daily_cap: 20, cooldown_seconds: 30, updated_at: "2026-12-12T00:00:00Z" },
    ];
    expect((await messagesRoute.POST(req("/messages", "POST", { recipientProfileId: PROF_B, body: "Great workout!" }))).status).toBe(503);
  });

  it("shows B's weight badge only to a member who shares their own, and never shows a health answer", async () => {
    const as_of = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const badge = {
      public_profile_id: PROF_B, metric: "weight_milestone", label: "Weight trend",
      display_value: "Down 30 lb", window_label: "Since November", as_of, consent_version: 1,
    };
    mocks.db!.tables["social.profile_badges"].push(badge);
    const view = async () => {
      const res = await handleRoute.GET(req("/profiles/canary_salty"), handleCtx);
      expect(res.status).toBe(200);
      return res.text();
    };
    // A stored badge is only shown while its own chip is on.
    const consents = mocks.db!.tables["public.social_metric_consents"];
    const own = { user_id: USER_A, metric: "weight_milestone", enabled: true, consent_version: 1 };
    consents.push({ user_id: USER_B, metric: "active_streak", enabled: true, consent_version: 1 }, own);
    expect(await view()).not.toContain("Down 30 lb");
    const chip = { user_id: USER_B, metric: "weight_milestone", enabled: false, consent_version: 1 };
    consents.push(chip);
    expect(await view()).not.toContain("Down 30 lb");
    chip.enabled = true;
    expect(await view()).toContain("Down 30 lb");
    // A does not share their own.
    own.enabled = false;
    expect(await view()).not.toContain("Down 30 lb");
    own.enabled = true;
    // Worked out under the old rules, or too long ago.
    badge.label = "Weight milestone";
    expect(await view()).not.toContain("Down 30 lb");
    badge.label = "Weight trend"; badge.as_of = "2026-01-02";
    expect(await view()).not.toContain("Down 30 lb");
    badge.as_of = as_of;
    // A health answer hides the badge from its reader too.
    const answers = mocks.db!.tables["public.constraint_profiles"];
    answers.push({ user_id: USER_A, conditions: ["Eating disorder recovery"] });
    expect(await view()).not.toContain("Down 30 lb");
    answers.pop();
    expect(await view()).toContain("Down 30 lb");
    mocks.db!.tables["public.constraint_profiles"].push({ user_id: USER_B, conditions: ["Eating disorder recovery canary-note"] });
    noneOf(await view(), "Down 30 lb", "canary-note", USER_B);
  });

  it("keeps Flex Chips strictly user-scoped and ignores HealthKit rows", async () => {
    const t = mocks.db!.tables;
    t["public.social_metric_consents"].push(...["weight_milestone", "active_streak"].map((metric) => ({
      user_id: USER_A, metric, enabled: true, consent_version: 1,
    })));
    t["public.user_settings"].push({ user_id: USER_A, height_cm: 178, weight_unit: "lb" });
    for (let i = 0; i <= 70; i += 1) {
      const local_date = new Date(Date.UTC(2026, 11, 12 - i * 2)).toISOString().slice(0, 10), value = 180 + (i * 2) / 7;
      t["public.weigh_ins"].push({ user_id: USER_A, local_date, value, unit: "lb", source_kind: "healthkit" },
        { user_id: USER_B, local_date, value, unit: "lb", source_kind: "manual" });
    }
    t["public.health_workouts"].push({
      user_id: USER_A, source_id: "hk-canary-99", start_time: "2026-12-12T12:00:00Z", tz: "UTC", deleted_at: null,
    });
    expect(await recomputeFlexChips(mocks.db!.client as never, USER_A, PROF_A, "2026-12-12")).toEqual([]);
    // The same weigh-ins typed by hand give a badge.
    for (const row of t["public.weigh_ins"]) row.source_kind = "manual";
    expect((await recomputeFlexChips(mocks.db!.client as never, USER_A, PROF_A, "2026-12-12")).map((b) => b.displayValue))
      .toEqual(["Down 15 lb since August 2026"]);
  });
});
