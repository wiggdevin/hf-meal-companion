import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, req, seedAccount, seedPost, type MockDb } from "./_harness";

const USER_A = "10000000-0000-4000-8000-000000000701";
const USER_B = "20000000-0000-4000-8000-000000000702";
const USER_C = "30000000-0000-4000-8000-000000000703";
const PROF_A = "11000000-0000-4000-8000-000000000701";
const PROF_B = "22000000-0000-4000-8000-000000000702";
const PROF_C = "33000000-0000-4000-8000-000000000703";
const POST_B = "44000000-0000-4000-8000-000000000704";
const CONV_BC = "55000000-0000-4000-8000-000000000705";
const MSG_BC = "66000000-0000-4000-8000-000000000706";
const CLUBS_URL = "http://localhost/api/social/clubs";
const REPORTS_URL = "http://localhost/api/social/reports";
const DM_PREFS_URL = "http://localhost/api/social/dm-preferences";
const MSG_URL = "http://localhost/api/social/messages";

const state = vi.hoisted(() => ({
  activeUser: "",
  authMode: "ok" as "ok" | "unauth" | "mismatch",
  db: null as MockDb | null,
  adminCalls: 0,
  moderationScore: 86,
  clubSlugConflicts: 0,
  checking: 0,
  checkDone: null as Promise<void> | null,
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
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: vi.fn(async () => {
    state.checking += 1;
    await state.checkDone;
    return {
      passed: state.moderationScore >= 45, spectrumScore: state.moderationScore,
      domainOk: state.moderationScore >= 45, visualOk: true,
      reasonCodes: state.moderationScore >= 45 ? ["supportive"] : ["below_threshold"],
    };
  }),
}));

import * as clubsRoute from "@/app/api/social/clubs/route";
import * as dmPrefsRoute from "@/app/api/social/dm-preferences/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as reportsRoute from "@/app/api/social/reports/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

describe("JADOS 07a-07b Clubs, Challenges, DM Safeguards, and Safety Reports", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb({ uniqueIdTables: ["social.clubs", "social.challenges"] });
    state.db.setOnQuery(({ mode, key }) => {
      if (mode === "insert" && key === "social.clubs" && state.clubSlugConflicts > 0) {
        state.clubSlugConflicts -= 1;
        return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint clubs_slug_key" } };
      }
    });
    state.activeUser = USER_A;
    state.authMode = "ok";
    state.adminCalls = 0;
    state.moderationScore = 86;
    state.clubSlugConflicts = 0;

    seedAccount(state.db, { userId: USER_A, profileId: PROF_A, handle: "alpha_runner", birthDate: "1991-04-10", bio: "Runner & meal prepper" });
    seedAccount(state.db, { userId: USER_B, profileId: PROF_B, handle: "beta_lifter", birthDate: "1991-04-10", bio: "Runner & meal prepper" });
    seedAccount(state.db, { userId: USER_C, profileId: PROF_C, handle: "gamma_chef", birthDate: "1991-04-10", bio: "Runner & meal prepper" });
    seedPost(state.db, { id: POST_B, author_profile_id: PROF_B, caption: "Post-run recovery rice bowl", tags: [], spectrum_score: 88 });
    state.db.tables["social.conversations"].push({ id: CONV_BC, updated_at: "2026-12-12T10:00:00.000Z" });
    state.db.tables["social.conversation_members"].push(
      { conversation_id: CONV_BC, profile_id: PROF_B, last_read_at: null },
      { conversation_id: CONV_BC, profile_id: PROF_C, last_read_at: null },
    );
    state.db.tables["social.messages"].push({
      id: MSG_BC, conversation_id: CONV_BC, sender_profile_id: PROF_B,
      body: "Private DM between B and C", shared_post_id: null, spectrum_score: 80, created_at: "2026-12-12T10:05:00.000Z",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("enforces full Gate 07a boundary matrix (S1-S9) and Cache-Control: no-store across all new routes", async () => {
    const db = state.db!;
    const allCalls = () => [
      () => clubsRoute.GET(req(CLUBS_URL)),
      () => clubsRoute.POST(req(CLUBS_URL, "POST", { action: "create_club", name: "Tempo Crew", focus: "running" })),
      () => dmPrefsRoute.GET(req(DM_PREFS_URL)),
      () => dmPrefsRoute.PUT(req(DM_PREFS_URL, "PUT", { allowDmsFrom: "mutuals", dailyCap: 10, cooldownSeconds: 60 })),
      () => reportsRoute.GET(req(REPORTS_URL)),
      () => reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "post", targetId: POST_B, reason: "spam" })),
    ];
    const expectAll = async (status: number, err?: string) => {
      for (const run of allCalls()) {
        const res = await run();
        expect(res.status).toBe(status);
        expect(res.headers.get("cache-control")).toBe("no-store");
        if (err) expect((await res.json()).error).toBe(err);
      }
      expect(state.adminCalls).toBe(0);
    };

    state.authMode = "mismatch";
    await expectAll(409);
    state.authMode = "ok";

    db.tables["public.social_accounts"][0].adult_verified = false;
    await expectAll(403, "adult_required");
    db.tables["public.social_accounts"][0].adult_verified = true;

    db.tables["public.social_accounts"][0].adult_birth_date = "2008-12-13";
    db.tables["public.user_settings"][0].birth_year = 2008;
    const spoofRes = await clubsRoute.GET(req(`${CLUBS_URL}?date=2026-12-13`));
    expect(spoofRes.status).toBe(403);
    expect((await spoofRes.json()).error).toBe("adult_required");
    expect(state.adminCalls).toBe(0);

    db.tables["public.social_accounts"][0].adult_birth_date = "2008-12-12";
    const exactRes = await clubsRoute.GET(req(CLUBS_URL));
    expect(exactRes.status).toBe(200);
    expect(exactRes.headers.get("cache-control")).toBe("no-store");

    state.adminCalls = 0;
    db.tables["public.social_accounts"][0].adult_birth_date = "1991-04-10";
    db.tables["public.user_settings"][0].birth_year = 1991;
    db.tables["public.user_dietary_profiles"].push({ user_id: USER_A, profile_id: "minor_under_18" });
    expect((await clubsRoute.GET(req(CLUBS_URL))).status).toBe(403);
    expect(state.adminCalls).toBe(0);
    db.tables["public.user_dietary_profiles"] = [];

    db.tables["public.social_accounts"][0].adult_birth_date = null;
    expect((await dmPrefsRoute.GET(req(DM_PREFS_URL))).status).toBe(403);
    expect(state.adminCalls).toBe(0);
    db.tables["public.social_accounts"][0].adult_birth_date = "1991-04-10";

    db.tables["public.social_accounts"][0].social_opted_in = false;
    await expectAll(403, "social_opt_in_required");
    db.tables["public.social_accounts"][0].social_opted_in = true;

    db.tables["social.profiles"][0].is_active = false;
    const suspendedRes = await reportsRoute.GET(req(REPORTS_URL));
    expect(suspendedRes.status).toBe(403);
    expect((await suspendedRes.json()).error).toBe("social_profile_inactive");
  });

  it("runs full club & challenge lifecycle with membership gates, search/focus filters, and mutual block hiding", async () => {
    const createRes = await clubsRoute.POST(req(CLUBS_URL, "POST", {
      action: "create_club", name: "Austin Tempo Runners", description: "Easy Zone 2 miles and recovery oats", focus: "running",
    }));
    expect(createRes.status).toBe(201);
    const createdClub = (await createRes.json()).club;
    expect(createdClub).toMatchObject({ joined: true, viewerRole: "owner", memberCount: 1 });

    state.moderationScore = 20;
    expect((await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "create_club", name: "Crash Starve Club", focus: "nutrition" }))).status).toBe(422);
    state.moderationScore = 86;

    state.activeUser = USER_B;
    const unjoinedCh = await clubsRoute.POST(req(CLUBS_URL, "POST", {
      action: "create_challenge", clubId: createdClub.id, title: "10 sessions in 14 days",
      metricKind: "sessions", startsOn: "2026-12-12", endsOn: "2026-12-26",
    }));
    expect(unjoinedCh.status).toBe(403);
    expect((await unjoinedCh.json()).error).toBe("club_membership_required");

    const searchRes = await clubsRoute.GET(req(`${CLUBS_URL}?q=tempo&focus=running`));
    expect(searchRes.status).toBe(200);
    expect((await searchRes.json()).clubs).toHaveLength(1);

    const joinClubRes = await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "join_club", clubId: createdClub.id }));
    expect(joinClubRes.status).toBe(200);
    expect((await joinClubRes.json()).club.memberCount).toBe(2);

    expect((await clubsRoute.POST(req(CLUBS_URL, "POST", {
      action: "create_challenge", clubId: createdClub.id, title: "Backwards dates",
      metricKind: "distance_km", startsOn: "2026-12-20", endsOn: "2026-12-15",
    }))).status).toBe(400);

    const chRes = await clubsRoute.POST(req(CLUBS_URL, "POST", {
      action: "create_challenge", clubId: createdClub.id, title: "December Consistency",
      summary: "Show up for 8 voluntary sessions", metricKind: "consistency_learning",
      startsOn: "2026-12-12", endsOn: "2026-12-31",
    }));
    expect(chRes.status).toBe(201);
    const challenge = (await chRes.json()).challenge;
    expect(challenge.participantCount).toBe(1);

    state.activeUser = USER_A;
    const joinChRes = await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "join_challenge", challengeId: challenge.id }));
    expect(joinChRes.status).toBe(200);
    expect((await joinChRes.json()).challenge.participantCount).toBe(2);
    expect((await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "leave_challenge", challengeId: challenge.id }))).status).toBe(200);

    state.db!.tables["social.blocks"].push({ blocker_profile_id: PROF_A, blocked_profile_id: PROF_B });
    state.activeUser = USER_B;
    expect((await (await clubsRoute.GET(req(CLUBS_URL))).json()).clubs).toEqual([]);
    expect((await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "join_club", clubId: createdClub.id }))).status).toBe(404);
  });

  it("gives the clubs after the first hundred on the next page", async () => {
    await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "create_club", name: "Tempo Crew", focus: "running" }));
    const table = state.db!.tables["social.clubs"];
    const [row] = table;
    for (let i = 1; i <= 100; i += 1) {
      table.push({ ...row, id: `88000000-0000-4000-8000-${String(i).padStart(12, "0")}`, slug: `crew-${i}`,
        created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() });
    }
    const page = async (query: string) => (await clubsRoute.GET(req(`${CLUBS_URL}${query}`))).json();

    const first = await page("");
    expect(first.clubs).toHaveLength(100);
    expect(first.next).toEqual(expect.any(String));
    table.find((c) => c.slug === "crew-100")!.is_active = false;
    const rest = await page(`?after=${encodeURIComponent(first.next)}`);
    expect(rest.clubs.map((c: { slug: string }) => c.slug)).toEqual(["crew-1"]);
    expect(rest.next).toBeNull();
    expect((await page("?after=nonsense")).clubs).toHaveLength(100);
  });

  describe("a create that is sent again with the same request id", () => {
    const REQUEST = "77000000-0000-4000-8000-000000000001";
    const post = (body: Record<string, unknown>) => clubsRoute.POST(req(CLUBS_URL, "POST", body));
    const createClub = (requestId = REQUEST) => post({ action: "create_club", name: "Tempo Crew", focus: "running", requestId });

    it("returns the first club, for each member their own", async () => {
      const first = (await (await createClub()).json()).club;
      const again = await createClub();
      expect(again.status).toBe(201);
      expect((await again.json()).club).toEqual(first);

      state.activeUser = USER_B;
      expect((await (await createClub()).json()).club.id).not.toBe(first.id);
      state.activeUser = USER_A;
      expect((await (await createClub("77000000-0000-4000-8000-000000000002")).json()).club.id).not.toBe(first.id);
      expect(state.db!.tables["social.clubs"]).toHaveLength(3);
    });

    it("gives the club its owner when the first try failed after the club was saved", async () => {
      state.db!.failOps.add("upsert:social.club_members");
      expect((await createClub()).status).toBe(503);
      state.db!.failOps.clear();
      expect((await createClub()).status).toBe(201);

      const { clubs } = await (await clubsRoute.GET(req(CLUBS_URL))).json();
      expect(clubs).toMatchObject([{ name: "Tempo Crew", memberCount: 1, viewerRole: "owner" }]);
    });

    it.each(["admin:select:social.challenges", "admin:select:social.club_members", "admin:select:social.blocks"])(
      "still answers a repeated create when %s fails", async (read) => {
        const first = (await (await createClub()).json()).club;
        state.db!.failOps.add(read);
        const again = await createClub();
        expect(again.status).toBe(201);
        expect((await again.json()).club).toEqual(first);
      });

    it("makes one club and one challenge when the second request comes during the safety check of the first", async () => {
      const twice = async (send: () => Promise<Response>) => {
        let finishCheck = () => {};
        state.checking = 0;
        state.checkDone = new Promise<void>((resolve) => { finishCheck = resolve; });
        const answers = Promise.all([send(), send()]);
        await vi.waitFor(() => expect(state.checking).toBe(2));
        finishCheck();
        state.checkDone = null;
        const both = await answers;
        expect(both.map((r) => r.status)).toEqual([201, 201]);
        return Promise.all(both.map((r) => r.json()));
      };
      const [one, two] = await twice(createClub);
      expect(two.club.id).toBe(one.club.id);
      const [first, second] = await twice(() => post({
        action: "create_challenge", clubId: one.club.id, title: "10 sessions in 14 days", metricKind: "sessions",
        startsOn: "2026-12-12", endsOn: "2026-12-26", requestId: REQUEST,
      }));
      expect(second.challenge.id).toBe(first.challenge.id);
      expect(state.db!.tables["social.clubs"]).toHaveLength(1);
      expect(state.db!.tables["social.challenges"]).toHaveLength(1);
      expect(state.db!.tables["social.challenge_participants"]).toHaveLength(1);
    });

    it("returns the first challenge and enrolls its creator", async () => {
      const { club } = await (await createClub()).json();
      const createChallenge = () => post({
        action: "create_challenge", clubId: club.id, title: "10 sessions in 14 days", metricKind: "sessions",
        startsOn: "2026-12-12", endsOn: "2026-12-26", requestId: REQUEST,
      });
      state.db!.failOps.add("upsert:social.challenge_participants");
      expect((await createChallenge()).status).toBe(503);
      state.db!.failOps.clear();
      expect((await createChallenge()).status).toBe(201);
      expect((await createChallenge()).status).toBe(201);

      const { clubs } = await (await clubsRoute.GET(req(CLUBS_URL))).json();
      expect(clubs[0].challenges).toMatchObject([{ title: "10 sessions in 14 days", participantCount: 1, joined: true }]);
    });
  });

  it("keeps 07b DMs launch-restricted by default and enforces recipient opt-in, mutuals, cooldown, and daily cap when enabled", async () => {
    const sendDm = (body: string) => messagesRoute.POST(req(MSG_URL, "POST", { recipientProfileId: PROF_B, body }));
    const defaultDm = await sendDm("Hi!");
    expect(defaultDm.status).toBe(403);
    expect((await defaultDm.json()).error).toBe("launch_restricted");

    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    state.activeUser = USER_B;
    expect(await (await dmPrefsRoute.GET(req(DM_PREFS_URL))).json()).toMatchObject({
      preferences: { allowDmsFrom: "none", dailyCap: 20, cooldownSeconds: 30 },
    });

    state.activeUser = USER_A;
    const deniedNone = await sendDm("Hello!");
    expect(deniedNone.status).toBe(403);
    expect((await deniedNone.json()).error).toBe("dm_opt_in_required");

    state.activeUser = USER_B;
    expect((await dmPrefsRoute.PUT(req(DM_PREFS_URL, "PUT", { allowDmsFrom: "mutuals", dailyCap: 2, cooldownSeconds: 60 }))).status).toBe(200);

    state.activeUser = USER_A;
    const deniedNonMutual = await sendDm("Hello!");
    expect(deniedNonMutual.status).toBe(403);
    expect((await deniedNonMutual.json()).error).toBe("dm_mutuals_only");

    state.db!.tables["social.follows"].push(
      { follower_profile_id: PROF_A, following_profile_id: PROF_B },
      { follower_profile_id: PROF_B, following_profile_id: PROF_A },
    );
    expect((await sendDm("Nice run!")).status).toBe(201);

    vi.advanceTimersByTime(15_000);
    const cooldownDm = await sendDm("Second ping");
    expect(cooldownDm.status).toBe(429);
    expect((await cooldownDm.json()).error).toBe("dm_cooldown");

    vi.advanceTimersByTime(50_000);
    expect((await sendDm("Great split!")).status).toBe(201);

    vi.advanceTimersByTime(120_000);
    const cappedDm = await sendDm("One more");
    expect(cappedDm.status).toBe(429);
    expect((await cappedDm.json()).error).toBe("dm_daily_cap");
  });

  it("submits, deduplicates, scopes, and validates 07b safety reports", async () => {
    const first = await reportsRoute.POST(req(REPORTS_URL, "POST", {
      targetKind: "post", targetId: POST_B, reason: "unsafe_diet_advice", detail: "Promotes unsafe extreme restriction",
    }));
    expect(first.status).toBe(201);
    const firstJson = await first.json();
    expect(firstJson.duplicate).toBe(false);
    expect(firstJson.report.status).toBe("open");

    const second = await reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "post", targetId: POST_B, reason: "spam" }));
    expect(second.status).toBe(200);
    const secondJson = await second.json();
    expect(secondJson).toMatchObject({ duplicate: true, report: { id: firstJson.report.id } });

    expect((await reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "profile", targetId: PROF_A, reason: "other" }))).status).toBe(400);
    expect((await reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "message", targetId: MSG_BC, reason: "harassment" }))).status).toBe(404);

    state.activeUser = USER_B;
    const bReports = await reportsRoute.GET(req(REPORTS_URL));
    expect(bReports.status).toBe(200);
    expect((await bReports.json()).reports).toEqual([]);
  });

  it("closes existence oracle on POST /api/social/reports across minor, suspended, opted-out, blocked, withdrawn, and inactive targets", async () => {
    const db = state.db!;
    const [withdrawnId, rejectedId, removedCmtId, orphanCmtId, inactiveClubId, blockedClubId, convAB, msgAB] = [
      "44000000-0000-4000-8000-000000000791", "44000000-0000-4000-8000-000000000792",
      "44000000-0000-4000-8000-000000000793", "44000000-0000-4000-8000-000000000794",
      "44000000-0000-4000-8000-000000000795", "44000000-0000-4000-8000-000000000796",
      "44000000-0000-4000-8000-000000000797", "44000000-0000-4000-8000-000000000798",
    ];
    seedPost(db, { id: withdrawnId, author_profile_id: PROF_B, caption: "Withdrawn", status: "removed", tags: [], spectrum_score: 80 });
    seedPost(db, { id: rejectedId, author_profile_id: PROF_B, caption: "Rejected", status: "rejected", tags: [], spectrum_score: 20 });
    db.tables["social.comments"].push(
      { id: removedCmtId, post_id: POST_B, author_profile_id: PROF_B, body: "Removed", status: "removed", spectrum_score: 80, created_at: "2026-12-12T10:01:00Z" },
      { id: orphanCmtId, post_id: withdrawnId, author_profile_id: PROF_B, body: "Orphan comment", status: "published", spectrum_score: 80, created_at: "2026-12-12T10:01:00Z" },
    );
    db.tables["social.clubs"].push(
      {
        id: inactiveClubId, slug: "inactive-club", name: "Inactive", description: "", focus: "running",
        creator_profile_id: PROF_B, is_active: false, created_at: "2026-12-12T09:00:00Z", updated_at: "2026-12-12T09:00:00Z",
      },
      {
        id: blockedClubId, slug: "blocked-club", name: "Blocked", description: "", focus: "running",
        creator_profile_id: PROF_C, is_active: true, created_at: "2026-12-12T09:00:00Z", updated_at: "2026-12-12T09:00:00Z",
      },
    );
    db.tables["social.conversations"].push({ id: convAB, updated_at: "2026-12-12T10:00:00Z" });
    db.tables["social.conversation_members"].push(
      { conversation_id: convAB, profile_id: PROF_A, last_read_at: null },
      { conversation_id: convAB, profile_id: PROF_C, last_read_at: null },
    );
    db.tables["social.messages"].push({
      id: msgAB, conversation_id: convAB, sender_profile_id: PROF_C, body: "DM from C", shared_post_id: null, spectrum_score: 80, created_at: "2026-12-12T10:02:00Z",
    });
    db.tables["social.blocks"].push({ blocker_profile_id: PROF_C, blocked_profile_id: PROF_A });

    const forbidden = [
      { targetKind: "post", targetId: withdrawnId, reason: "spam" },
      { targetKind: "post", targetId: rejectedId, reason: "spam" },
      { targetKind: "comment", targetId: removedCmtId, reason: "harassment" },
      { targetKind: "comment", targetId: orphanCmtId, reason: "harassment" },
      { targetKind: "club", targetId: inactiveClubId, reason: "spam" },
      { targetKind: "club", targetId: blockedClubId, reason: "spam" },
      { targetKind: "profile", targetId: PROF_C, reason: "harassment" },
      { targetKind: "message", targetId: msgAB, reason: "harassment" },
    ];
    for (const payload of forbidden) {
      const res = await reportsRoute.POST(req(REPORTS_URL, "POST", payload));
      expect(res.status, JSON.stringify(payload)).toBe(404);
      expect((await res.json()).error).toBe("report_target_not_found");
    }

    const acctB = db.tables["public.social_accounts"].find((a) => a.user_id === USER_B)!;
    const profB = db.tables["social.profiles"].find((p) => p.public_profile_id === PROF_B)!;
    acctB.social_opted_in = false;
    expect((await reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "profile", targetId: PROF_B, reason: "spam" }))).status).toBe(404);
    expect((await reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "post", targetId: POST_B, reason: "spam" }))).status).toBe(404);
    acctB.social_opted_in = true;
    profB.is_active = false;
    expect((await reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "profile", targetId: PROF_B, reason: "spam" }))).status).toBe(404);
    profB.is_active = true;
    profB.is_adult = false;
    expect((await reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "profile", targetId: PROF_B, reason: "minor_safety" }))).status).toBe(404);
    expect(db.tables["social.moderation_reports"]).toHaveLength(0);
  });

  it("hides a post reported via POST /api/social/reports persistently across subsequent feed reloads", async () => {
    expect((await (await feedRoute.GET(req("http://localhost/api/social/feed"))).json()).items.some((p: { id: string }) => p.id === POST_B)).toBe(true);
    const repRes = await reportsRoute.POST(req(REPORTS_URL, "POST", { targetKind: "post", targetId: POST_B, reason: "unsafe_diet_advice" }));
    expect(repRes.status).toBe(201);
    expect(state.db!.tables["social.post_reactions"]).toContainEqual(
      expect.objectContaining({ post_id: POST_B, viewer_profile_id: PROF_A, kind: "report" }),
    );
    expect((await (await feedRoute.GET(req("http://localhost/api/social/feed"))).json()).items.some((p: { id: string }) => p.id === POST_B)).toBe(false);
  });

  it("returns 503 on visibility DB outages and prevents orphaned challenge participants when challenge creator is invisible", async () => {
    const db = state.db!;
    const clubB = "77000000-0000-4000-8000-000000000701";
    const challengeByC = "77000000-0000-4000-8000-000000000702";
    db.tables["social.clubs"].push({
      id: clubB, slug: "beta-strength", name: "Beta Strength", description: "Lifts",
      focus: "strength", creator_profile_id: PROF_B, is_active: true,
      created_at: "2026-12-12T08:00:00Z", updated_at: "2026-12-12T08:00:00Z",
    });
    db.tables["social.club_members"].push(
      { club_id: clubB, profile_id: PROF_B, role: "owner", joined_at: "2026-12-12T08:00:00Z" },
      { club_id: clubB, profile_id: PROF_A, role: "member", joined_at: "2026-12-12T08:05:00Z" },
    );
    db.tables["social.challenges"].push({
      id: challengeByC, club_id: clubB, title: "Opted-out creator challenge", summary: "",
      metric_kind: "sessions", starts_on: "2026-12-12", ends_on: "2026-12-20",
      created_by: PROF_C, is_active: true, created_at: "2026-12-12T09:00:00Z",
    });

    db.failOps.add("admin:select:public.social_accounts");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const listRes = await clubsRoute.GET(req(CLUBS_URL));
      expect(listRes.status).toBe(503);
      expect((await listRes.json()).error).toBe("social_unavailable");
      const joinRes = await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "join_club", clubId: clubB }));
      expect(joinRes.status).toBe(503);
      expect((await joinRes.json()).error).toBe("social_unavailable");
    } finally {
      errSpy.mockRestore();
      db.failOps.delete("admin:select:public.social_accounts");
    }

    db.tables["public.social_accounts"].find((a) => a.user_id === USER_C)!.social_opted_in = false;
    expect((await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "join_challenge", challengeId: challengeByC }))).status).toBe(404);
    expect(db.tables["social.challenge_participants"].filter((p) => p.challenge_id === challengeByC)).toHaveLength(0);
  });

  it("handles >100 clubs without truncation, surfaces leaveClub cleanup errors, and handles concurrent slug races", async () => {
    const db = state.db!;
    let oldestClubId = "";
    for (let i = 0; i < 105; i += 1) {
      const id = `88000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      if (i === 0) oldestClubId = id;
      const ts = new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString();
      db.tables["social.clubs"].push({
        id, slug: `club-bulk-${i + 1}`, name: i === 0 ? "Target Oldest Club 105" : `Bulk Club ${i + 1}`,
        description: "Endurance", focus: "running", creator_profile_id: PROF_B, is_active: true, created_at: ts, updated_at: ts,
      });
      db.tables["social.club_members"].push({ club_id: id, profile_id: PROF_B, role: "owner", joined_at: "2026-12-01T00:00:00Z" });
    }
    const oldestChallengeId = "88000000-0000-4000-8000-999999999999";
    db.tables["social.challenges"].push({
      id: oldestChallengeId, club_id: oldestClubId, title: "Deep Challenge 105", summary: "",
      metric_kind: "distance_km", starts_on: "2026-12-12", ends_on: "2026-12-26",
      created_by: PROF_B, is_active: true, created_at: "2026-12-01T00:00:00Z",
    });

    expect((await (await clubsRoute.GET(req(`${CLUBS_URL}?q=Target+Oldest+Club+105`))).json()).clubs).toHaveLength(1);
    const join105 = await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "join_club", clubId: oldestClubId }));
    expect(join105.status).toBe(200);
    expect((await join105.json()).club.id).toBe(oldestClubId);
    const joinCh105 = await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "join_challenge", challengeId: oldestChallengeId }));
    expect(joinCh105.status).toBe(200);
    expect((await joinCh105.json()).challenge.joined).toBe(true);

    db.failOps.add("admin:delete:social.challenge_participants");
    expect((await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "leave_club", clubId: oldestClubId }))).status).toBe(503);
    db.failOps.delete("admin:delete:social.challenge_participants");

    state.clubSlugConflicts = 1;
    const explicitRace = await clubsRoute.POST(req(CLUBS_URL, "POST", {
      action: "create_club", name: "Race Explicit", slug: "race-explicit", focus: "hybrid",
    }));
    expect(explicitRace.status).toBe(409);
    expect((await explicitRace.json()).error).toBe("club_slug_taken");

    state.clubSlugConflicts = 1;
    const autoRace = await clubsRoute.POST(req(CLUBS_URL, "POST", { action: "create_club", name: "Race Auto Club", focus: "hybrid" }));
    expect(autoRace.status).toBe(201);
    expect((await autoRace.json()).club.slug).toMatch(/^race-auto-club-[a-f0-9]{6}$/);
  });

  it("answers a repeated Create with the club as it is now, not as it was at the start", async () => {
    const create = () => clubsRoute.POST(req(CLUBS_URL, "POST",
      { action: "create_club", name: "Tempo Crew", focus: "running", requestId: "77000000-0000-4000-8000-000000000707" }));
    const post = (body: unknown) => clubsRoute.POST(req(CLUBS_URL, "POST", body));
    const { club } = await (await create()).json();
    expect(club.memberCount).toBe(1);
    state.activeUser = USER_B;
    expect((await post({ action: "join_club", clubId: club.id })).status).toBe(200);
    state.activeUser = USER_A;
    expect((await post({ action: "create_challenge", clubId: club.id, title: "Ten runs", metricKind: "sessions",
      startsOn: "2026-12-12", endsOn: "2026-12-26" })).status).toBe(201);
    const again = (await (await create()).json()).club;
    expect(again).toMatchObject({ id: club.id, memberCount: 2, viewerRole: "owner", joined: true });
    expect(again.challenges.map((c: { title: string }) => c.title)).toEqual(["Ten runs"]);
  });
});
