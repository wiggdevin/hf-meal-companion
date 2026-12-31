import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOCIAL_IDS, createMockDb, expectAuthUser, socialAcct, socialProf, socialReq } from "./_mock-db";

const { A: USER_A, B: USER_B, C: USER_C_MINOR, PROF_A, PROF_B } = SOCIAL_IDS;
const [CLUB_B, CHALLENGE_B, CONV_B, MSG_B] = [
  "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444",
  "55555555-5555-4555-8555-555555555555", "66666666-6666-4666-8666-666666666666",
];
const mocks = vi.hoisted(() => ({
  authMode: "userA" as "unauth" | "mismatch" | "userA" | "userB" | "minorC",
  db: null as ReturnType<typeof createMockDb> | null,
  adminCalls: 0,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return { ...actual, requireUser: vi.fn((r: Request) => expectAuthUser(r, mocks.authMode, mocks.db!.client, actual.HttpError)) };
});
vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn(() => { mocks.adminCalls += 1; return mocks.db!.client; }) }));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: vi.fn(async () => ({ passed: true, spectrumScore: 88, domainOk: true, visualOk: true, reasonCodes: ["ok"] })),
}));

import * as blocksRoute from "@/app/api/social/blocks/route";
import * as clubsRoute from "@/app/api/social/clubs/route";
import * as dmPrefsRoute from "@/app/api/social/dm-preferences/route";
import * as peopleRoute from "@/app/api/social/profiles/route";
import * as personRoute from "@/app/api/social/profiles/[handle]/route";
import * as reportsRoute from "@/app/api/social/reports/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as reviewRoute from "@/app/api/social/review/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const req = socialReq;
const noneOf = (text: string, ...secrets: string[]) => secrets.forEach((s) => expect(text).not.toContain(s));
const [acct, prof] = [socialAcct, socialProf];

describe("JADOS social clubs & 07b moderation tenancy canary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    mocks.authMode = "userA";
    mocks.adminCalls = 0;
    const t0 = "2026-12-12T08:00:00.000Z";
    const t1 = "2026-12-12T09:00:00.000Z";
    mocks.db = createMockDb({
      "public.user_settings": [
        { user_id: USER_A, time_zone: "UTC", birth_year: 1991 },
        { user_id: USER_B, time_zone: "UTC", birth_year: 1990 },
        { user_id: USER_C_MINOR, time_zone: "UTC", birth_year: 2012 },
      ],
      "public.social_accounts": [acct(USER_A, PROF_A, "1991-03-14", "sweet"), acct(USER_B, PROF_B, "1990-07-07", "salty")],
      "social.profiles": [
        prof(PROF_A, USER_A, "canary_alpha", "Canary Alpha", "sweet", "Austin"),
        prof(PROF_B, USER_B, "canary_beta", "Canary Beta", "salty", "LA"),
      ],
      "social.blocks": [],
      "social.clubs": [{
        id: CLUB_B, slug: "canary-beta-club", name: "Canary Beta Secret Club", description: "Canary secret club description",
        focus: "strength", creator_profile_id: PROF_B, is_active: true, created_at: t0, updated_at: t0,
      }],
      "social.club_members": [{ club_id: CLUB_B, profile_id: PROF_B, role: "owner", joined_at: t0 }],
      "social.challenges": [{
        id: CHALLENGE_B, club_id: CLUB_B, title: "Canary Beta Secret Challenge", summary: "Canary challenge",
        metric_kind: "sessions", starts_on: "2026-12-12", ends_on: "2026-12-26", created_by: PROF_B, is_active: true, created_at: t0,
      }],
      "social.dm_preferences": [{ profile_id: PROF_B, allow_dms_from: "mutuals", daily_cap: 7, cooldown_seconds: 120, updated_at: t0 }],
      "social.moderation_reports": [{
        id: "77777777-7777-4777-8777-777777777777", reporter_profile_id: PROF_B, target_kind: "club",
        target_id: CLUB_B, reason: "harassment", detail: "CANARY_SECRET_REPORT_B", status: "open", created_at: t1,
      }],
      "social.conversations": [{ id: CONV_B, updated_at: t1 }],
      "social.conversation_members": [{ conversation_id: CONV_B, profile_id: PROF_B, last_read_at: null }],
      "social.messages": [{
        id: MSG_B, conversation_id: CONV_B, sender_profile_id: PROF_B, body: "CANARY_PRIVATE_DM_B",
        shared_post_id: null, spectrum_score: 80, created_at: t1,
      }],
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

  it("enforces requireUser & x-smc-account and 18+ gate BEFORE adminClient on clubs, dm-preferences, and reports", async () => {
    const calls = [
      () => clubsRoute.GET(req("/clubs")),
      () => clubsRoute.POST(req("/clubs", "POST", { action: "join_club", clubId: CLUB_B })),
      () => dmPrefsRoute.GET(req("/dm-preferences")),
      () => dmPrefsRoute.PUT(req("/dm-preferences", "PUT", { allowDmsFrom: "none", dailyCap: 10, cooldownSeconds: 30 })),
      () => reportsRoute.GET(req("/reports")),
      () => blocksRoute.GET(req("/blocks")),
      () => peopleRoute.GET(req("/profiles?q=canary")),
      () => personRoute.POST(req("/profiles/canary_beta", "POST", { action: "follow" }), { params: Promise.resolve({ handle: "canary_beta" }) }),
      () => blocksRoute.DELETE(req(`/blocks?profileId=${PROF_B}`, "DELETE")),
      () => reportsRoute.POST(req("/reports", "POST", { targetKind: "club", targetId: CLUB_B, reason: "spam" })),
    ];
    for (const [mode, status] of [["unauth", 401], ["mismatch", 409], ["minorC", 403]] as const) {
      mocks.authMode = mode;
      for (const run of calls) expect((await run()).status).toBe(status);
      expect(mocks.adminCalls).toBe(0);
    }
  });

  it("keeps the count of B's workouts from A until B shows it, and lets A change nobody's choice but their own", async () => {
    const T = mocks.db!.tables, t1 = "2026-12-12T09:00:00.000Z";
    T["social.challenge_participants"] = [{ challenge_id: CHALLENGE_B, profile_id: PROF_B, joined_at: t1, shares_count: false, shares_key: CLUB_B }];
    T["public.health_workouts"] = [1, 2, 3].map((n) => ({ id: `w${n}`, user_id: USER_B, source_id: null, vendor_workout_id: null, deleted_at: null, start_time: t1, tz: "UTC", distance_m: 1000 }));
    const act = async (body: Record<string, unknown>) => (await clubsRoute.POST(req("/clubs", "POST", body))).json();
    const others = async () => (await clubsRoute.GET(req(`/clubs?challenge=${CHALLENGE_B}`))).json();
    await act({ action: "join_club", clubId: CLUB_B });
    expect(await others()).toMatchObject({ error: "not_in_challenge" });
    expect(await act({ action: "join_challenge", challengeId: CHALLENGE_B })).toMatchObject({ challenge: { done: 0, shown: false, othersShown: 0 } });
    Object.assign(T["social.challenge_participants"][1], { shares_count: false, shares_key: MSG_B }); // What the database fills in.
    expect(await others()).toEqual({ counts: [], more: false });
    // The key of someone else opens nothing.
    expect(await act({ action: "show_count", challengeId: CHALLENGE_B, shown: true, key: CLUB_B })).toMatchObject({ error: "count_changed" });
    await act({ action: "show_count", challengeId: CHALLENGE_B, shown: true, key: MSG_B });
    expect(T["social.challenge_participants"].map((p) => [p.profile_id, p.shares_count])).toEqual([[PROF_B, false], [PROF_A, true]]);
    mocks.authMode = "userB";
    expect(await others()).toMatchObject({ counts: [{ handle: "canary_alpha", done: 0 }] });
    await act({ action: "show_count", challengeId: CHALLENGE_B, shown: true, key: CLUB_B });
    mocks.authMode = "userA";
    const seen = JSON.stringify(await others());
    expect(seen).toContain('"handle":"canary_beta","displayName":"Canary Beta","done":3'); noneOf(seen, USER_B, t1);
  });

  it("keeps the events of B's club from A, and lets A neither join nor cancel one", async () => {
    const T = mocks.db!.tables, EVENT_B = "88888888-8888-4888-8888-888888888888";
    T["social.club_events"] = [{ id: EVENT_B, club_id: CLUB_B, title: "Canary Event B", place: "CANARY_PLACE_B", note: "", starts_at: "2026-12-14T09:00:00.000Z", time_zone: "UTC", created_by: PROF_B, is_active: true, cancelled_at: null }];
    T["social.club_event_guests"] = [{ event_id: EVENT_B, profile_id: PROF_B, joined_at: "2026-12-12T09:00:00.000Z" }];
    for (const action of ["join_event", "leave_event", "cancel_event"]) {
      const res = await clubsRoute.POST(req("/clubs", "POST", { action, eventId: EVENT_B }));
      expect([action, res.status]).toEqual([action, action === "leave_event" ? 200 : 403]);
      noneOf(await res.text(), "CANARY_PLACE_B", "Canary Event B", USER_B);
    }
    // A report on it answers the same as for an event that does not exist.
    const reported = async (targetId: string) => (await reportsRoute.POST(req("/reports", "POST", { targetKind: "event", targetId, reason: "spam" }))).text();
    expect(await reported(EVENT_B)).toContain("report_target_not_found"); expect(await reported(EVENT_B)).toBe(await reported(MSG_B));
    noneOf(await (await clubsRoute.GET(req("/clubs"))).text(), "CANARY_PLACE_B", "Canary Event B");
    expect([T["social.club_events"][0].cancelled_at, T["social.club_event_guests"].map((g) => g.profile_id)]).toEqual([null, [PROF_B]]);
  });

  it("isolates B's canary reports, DM preferences, private messages, and blocked clubs from A", async () => {
    const reportsRes = await reportsRoute.GET(req("/reports"));
    expect(reportsRes.status).toBe(200);
    noneOf(await reportsRes.text(), "CANARY_SECRET_REPORT_B", USER_B);
    expect((await reportsRoute.POST(req("/reports", "POST", { targetKind: "message", targetId: MSG_B, reason: "harassment" })))
      .status).toBe(404);
    expect(await (await dmPrefsRoute.GET(req("/dm-preferences"))).json())
      .toMatchObject({ preferences: { allowDmsFrom: "none", dailyCap: 20 } });
    await dmPrefsRoute.PUT(req("/dm-preferences", "PUT", { allowDmsFrom: "members", dailyCap: 50, cooldownSeconds: 10 }));
    expect(mocks.db!.tables["social.dm_preferences"].find((r) => r.profile_id === PROF_B))
      .toMatchObject({ allow_dms_from: "mutuals", daily_cap: 7, cooldown_seconds: 120 });
    mocks.db!.tables["social.blocks"].push({ blocker_profile_id: PROF_B, blocked_profile_id: PROF_A });
    // A does not learn that B blocked them, and cannot take that block back.
    expect(await (await blocksRoute.GET(req("/blocks"))).json()).toEqual({ people: [] });
    expect((await blocksRoute.DELETE(req(`/blocks?profileId=${PROF_B}`, "DELETE"))).status).toBe(200);
    expect(mocks.db!.tables["social.blocks"]).toHaveLength(1);
    noneOf(await (await clubsRoute.GET(req("/clubs"))).text(),
      "Canary Beta Secret Club", "Canary Beta Secret Challenge", USER_B, "1990-07-07");
    expect((await clubsRoute.POST(req("/clubs", "POST", { action: "join_club", clubId: CLUB_B }))).status).toBe(404);
    expect((await messagesRoute.POST(req("/messages", "POST", { recipientProfileId: PROF_B, body: "hi" }))).status).toBe(403);
  });

  it("shows a report to a named reviewer only, without the account behind it", async () => {
    const decide = () => reviewRoute.POST(req("/review", "POST", { targetKind: "club", targetId: CLUB_B, action: "remove" }));
    vi.stubEnv("SOCIAL_REVIEWER_USER_IDS", USER_B);
    for (const [mode, status] of [["unauth", 401], ["mismatch", 409], ["userA", 404]] as const) {
      mocks.authMode = mode;
      for (const run of [() => reviewRoute.GET(req("/review")), decide]) {
        const res = await run(); expect(res.status).toBe(status); noneOf(await res.text(), "CANARY_SECRET_REPORT_B");
      }
    }
    expect(mocks.adminCalls).toBe(0);
    vi.stubEnv("SOCIAL_REVIEWER_USER_IDS", USER_A);
    const text = await (await reviewRoute.GET(req("/review"))).text();
    expect(text).toContain("CANARY_SECRET_REPORT_B"); noneOf(text, USER_B, PROF_B, "1990-07-07", "CANARY_PRIVATE_DM_B");
  });
});
