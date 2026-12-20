import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateStrictAdultEligibility } from "@/lib/social/adult";
import { createMockDb, idParam, modOk, req, seedAccount, seedPost, type MockDb } from "./_harness";

const USER_1 = "10000000-0000-4000-8000-000000000101";
const PROF_1 = "11000000-0000-4000-8000-000000000101";
const USER_2 = "20000000-0000-4000-8000-000000000102";
const PROF_2 = "22000000-0000-4000-8000-000000000102";
const USER_3 = "30000000-0000-4000-8000-000000000103";
const PROF_3 = "33000000-0000-4000-8000-000000000103";
const POST_2 = "44000000-0000-4000-8000-000000000104";
const CONV_23 = "55000000-0000-4000-8000-000000000105";
const CONV_12 = "66000000-0000-4000-8000-000000000106";
const PROFILE_URL = "http://localhost/api/social/profile";

const state = vi.hoisted(() => ({ activeUser: "", mismatch: false, db: null as MockDb | null, adminCalls: 0 }));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (state.mismatch) throw new actual.HttpError(409, "account_mismatch", "Account mismatch.");
      return { userId: state.activeUser, client: state.db!.client };
    }),
  };
});
vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => { state.adminCalls += 1; return state.db!.client; }),
}));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: vi.fn(async () => modOk(84, ["ok"])),
}));

import * as profileRoute from "@/app/api/social/profile/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as commentsRoute from "@/app/api/social/posts/[id]/comments/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as feedRoute from "@/app/api/social/feed/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { moderateSocialText } from "@/lib/social/moderation";

describe("evaluateStrictAdultEligibility (07a pure boundary matrix)", () => {
  const TODAY = "2026-12-12";
  const base = { birthDate: "1992-04-10" as string | null, birthYear: 1992 as number | undefined, onDate: TODAY, adultVerified: true, socialOptedIn: true };

  it.each([
    ["adult", base, { allowed: true, birthDate: "1992-04-10", birthYear: 1992 }],
    ["exact 18th birthday", { ...base, birthDate: "2008-12-12", birthYear: 2008, dietaryProfiles: [] }, { allowed: true, birthDate: "2008-12-12", birthYear: 2008 }],
    ["leap-day eve", { ...base, birthDate: "2008-02-29", birthYear: 2008, onDate: "2026-02-28" }, { allowed: false, reason: "adult_required" }],
    ["day after leap-day", { ...base, birthDate: "2008-02-29", birthYear: 2008, onDate: "2026-03-01" }, { allowed: true, birthDate: "2008-02-29", birthYear: 2008 }],
    ["missing affirmation", { ...base, adultVerified: false }, { allowed: false, reason: "adult_required" }],
    ["pre-birthday teen", { ...base, birthDate: "2008-12-13", birthYear: 2008 }, { allowed: false, reason: "adult_required" }],
    ["minor_under_18 conflict", { ...base, dietaryProfiles: [{ profileId: "minor_under_18" }] }, { allowed: false, reason: "adult_required" }],
    ["minor birth_year conflict", { ...base, birthYear: 2011 }, { allowed: false, reason: "adult_required" }],
    ["missing birthDate", { ...base, birthDate: null }, { allowed: false, reason: "adult_required" }],
    ["social opt-out", { ...base, socialOptedIn: false }, { allowed: false, reason: "social_opt_in_required" }],
  ])("%s", (_label, input, expected) => {
    expect(evaluateStrictAdultEligibility(input)).toEqual(expected);
  });
});

describe("Cross-account isolation & executable route defect register (JF-004, JF-005, JF-008, JF-010b)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = USER_1;
    state.mismatch = false;
    state.adminCalls = 0;

    seedAccount(state.db, { userId: USER_1, profileId: PROF_1, handle: "adult_one", displayName: "Adult One", avatarPath: `${PROF_1}/avatar.jpg`, bio: "Prep" });
    seedAccount(state.db, { userId: USER_2, profileId: PROF_2, handle: "adult_two", displayName: "Adult Two", birthDate: "1990-05-15", tribe: "salty", bio: "Prep" });
    seedAccount(state.db, { userId: USER_3, profileId: PROF_3, handle: "adult_three", displayName: "Adult Three", birthDate: "1989-01-10", tribe: "salty", bio: "Prep" });
    seedPost(state.db, { id: POST_2, author_profile_id: PROF_2, caption: "Peer post", meal_cost_cents: 600, spectrum_score: 80 });
    state.db.tables["social.conversations"].push({ id: CONV_23, updated_at: "2026-12-12T11:00:00Z" }, { id: CONV_12, updated_at: "2026-12-12T12:00:00Z" });
    state.db.tables["social.conversation_members"].push(
      { conversation_id: CONV_23, profile_id: PROF_2, last_read_at: null }, { conversation_id: CONV_23, profile_id: PROF_3, last_read_at: null },
      { conversation_id: CONV_12, profile_id: PROF_1, last_read_at: null }, { conversation_id: CONV_12, profile_id: PROF_2, last_read_at: null },
    );
    state.db.tables["social.messages"].push(
      { id: "m-23", conversation_id: CONV_23, sender_profile_id: PROF_2, body: "Private between 2 and 3", shared_post_id: null, spectrum_score: 80, created_at: "2026-12-12T11:00:00Z" },
      { id: "m-12", conversation_id: CONV_12, sender_profile_id: PROF_2, body: "Message from deactivated peer", shared_post_id: null, spectrum_score: 80, created_at: "2026-12-12T12:00:00Z" },
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("denies cross-account DM conversation read, foreign mediaPath attach, and x-smc-account mismatch", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    try {
      const foreignConv = await messagesRoute.GET(req(`http://localhost/api/social/messages?conversationId=${CONV_23}`));
      expect(foreignConv.status).toBe(404);
      expect(await foreignConv.text()).not.toContain("Private between 2 and 3");
    } finally {
      vi.unstubAllEnvs();
    }
    expect((await postsRoute.POST(req("http://localhost/api/social/posts", "POST", {
      kind: "photo", caption: "Foreign photo", mediaPath: `${PROF_2}/stolen.jpg`, mimeType: "image/jpeg", previewFramesBase64: ["aGVsbG8="], tribe: "sweet",
    }))).status).toBe(400);

    state.adminCalls = 0;
    state.mismatch = true;
    expect((await feedRoute.GET(req("http://localhost/api/social/feed"))).status).toBe(409);
    expect(state.adminCalls).toBe(0);
  });

  it.each([
    ["JF-004a: adult_verified=false", (db: MockDb) => { db.tables["public.social_accounts"][0].adult_verified = false; }, false],
    ["JF-004b: social_opted_in=false", (db: MockDb) => { db.tables["public.social_accounts"][0].social_opted_in = false; }, true],
    ["JF-004c: minor_under_18 dietary profile", (db: MockDb) => { db.tables["public.user_dietary_profiles"].push({ user_id: USER_1, profile_id: "minor_under_18" }); }, true],
  ])("%s hides profile, avatarUrl, and Flex Chips on GET /api/social/profile", async (_label, setup, seedBadge) => {
    const db = state.db!;
    setup(db);
    if (seedBadge) {
      db.tables["public.social_metric_consents"].push({ user_id: USER_1, metric: "active_streak", enabled: true, consent_version: 1 });
      db.tables["public.log_entries"].push({ id: "l1", user_id: USER_1, local_date: "2026-12-12", deleted_at: null });
    }
    const body = await (await profileRoute.GET(req(PROFILE_URL))).json();
    expect(body).toMatchObject({ adultVerified: false, profile: null, avatarUrl: null });
    if (seedBadge) expect(db.tables["social.profile_badges"]).toHaveLength(0);
    expect(state.adminCalls).toBe(0);
  });

  it.each([
    ["JF-005a: minor_under_18 despite adult birthDate", (db: MockDb) => { db.tables["public.user_dietary_profiles"].push({ user_id: USER_1, profile_id: "minor_under_18" }); },
      PROFILE_URL, { handle: "minor_bypass", displayName: "Minor Bypass", bio: "Oats", tribe: "sweet", birthDate: "1992-04-10" }, null, 0],
    ["JF-005b: minor birth_year despite adult birthDate", (db: MockDb) => { db.tables["public.user_settings"][0].birth_year = 2011; },
      PROFILE_URL, { handle: "birth_year_conflict", displayName: "Conflict", bio: "Oats", tribe: "sweet", birthDate: "1992-04-10" }, null, 0],
    ["JF-005c: is_active=false cannot self-reactivate", (db: MockDb) => { db.tables["social.profiles"][0].is_active = false; },
      PROFILE_URL, { handle: "adult_one", displayName: "Self Reactivated", bio: "Back online", tribe: "sweet" }, "social_profile_inactive", null],
    ["JF-005e: is_adult=false cannot self-restore", (db: MockDb) => { db.tables["social.profiles"][0].is_adult = false; },
      PROFILE_URL, { handle: "adult_one", displayName: "Self Restored Adult", bio: "Back online", tribe: "sweet", birthDate: "1992-04-10" }, "adult_required", null],
    ["JF-005d: pre-birthday teen spoofing ?date and time_zone", (db: MockDb) => {
      db.tables["public.user_settings"][0].birth_year = 2008;
      db.tables["public.user_settings"][0].time_zone = "Pacific/Kiritimati";
      db.tables["public.social_accounts"] = [];
      db.tables["social.profiles"] = [];
    }, `${PROFILE_URL}?date=2026-12-13`, { handle: "spoof_teen", displayName: "Spoof Teen", bio: "Oats", tribe: "sweet", birthDate: "2008-12-13" }, null, 0],
  ])("%s -> 403 on PUT /api/social/profile", async (_label, setup, url, body, errCode, adminCalls) => {
    setup(state.db!);
    const res = await profileRoute.PUT(req(url, "PUT", body));
    expect(res.status).toBe(403);
    if (errCode) expect((await res.json()).error).toBe(errCode);
    if (adminCalls !== null) expect(state.adminCalls).toBe(adminCalls);
    if (errCode === "social_profile_inactive") expect(state.db!.tables["social.profiles"][0].is_active).toBe(false);
    if (errCode === "adult_required") expect(state.db!.tables["social.profiles"][0].is_adult).toBe(false);
  });

  it.each([["is_active", "suspended"], ["is_adult", "marked not adult"]])(
    "JF-005f: a profile %s = false set while the text check runs (%s) survives the save",
    async (flag) => {
      const row = state.db!.tables["social.profiles"][0];
      vi.mocked(moderateSocialText).mockImplementationOnce(async () => {
        state.db!.tables["social.profiles"][0] = { ...row, [flag]: false };
        return modOk(84, ["ok"]);
      });
      const res = await profileRoute.PUT(req(PROFILE_URL, "PUT", { handle: "adult_one", displayName: "Raced", bio: "Back online", tribe: "sweet" }));
      expect(res.status).toBe(403);
      expect(state.db!.tables["social.profiles"][0]).toMatchObject({ [flag]: false, display_name: "Adult One" });
    },
  );

  it("JF-005g: a first save creates an adult, active profile", async () => {
    state.db!.tables["social.profiles"] = state.db!.tables["social.profiles"].slice(1);
    const res = await profileRoute.PUT(req(PROFILE_URL, "PUT", { handle: "adult_one", displayName: "First save", bio: "", tribe: "sweet", birthDate: "1992-04-10" }));
    expect(res.status).toBe(200);
    expect(state.db!.tables["social.profiles"].find((r) => r.user_id === USER_1))
      .toMatchObject({ public_profile_id: PROF_1, display_name: "First save", is_adult: true, is_active: true });
  });

  it.each([
    ["JF-008a: comments", () => commentsRoute.GET(req(`http://localhost/api/social/posts/${POST_2}/comments`), idParam(POST_2)),
      () => commentsRoute.POST(req(`http://localhost/api/social/posts/${POST_2}/comments`, "POST", { body: "Free text comment at launch" }), idParam(POST_2))],
    ["JF-008b: messages", () => messagesRoute.GET(req("http://localhost/api/social/messages")),
      () => messagesRoute.POST(req("http://localhost/api/social/messages", "POST", { recipientProfileId: PROF_2, body: "Unsolicited direct message at launch" }))],
  ])("%s remain launch-restricted (403) under 07b", async (_label, getRun, postRun) => {
    for (const run of [getRun, postRun]) {
      const res = await run();
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("launch_restricted");
    }
    expect(state.adminCalls).toBe(0);
  });

  it("JF-010b: GET /api/social/messages?conversationId= hides messages from a deactivated peer (is_active=false)", async () => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    state.db!.tables["social.profiles"][1].is_active = false;
    const res = await messagesRoute.GET(req(`http://localhost/api/social/messages?conversationId=${CONV_12}`));
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("social_profile_inactive");
    expect(JSON.stringify(body)).not.toContain("Message from deactivated peer");
  });
});
