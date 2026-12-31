// Events and challenges of a club can be reported, and a reviewer can take one down without touching the club or the account.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, req as request, seedAccount, seedPost, type MockDb, type Row } from "./_harness";

const uuid = (n: number) => `${String(n).repeat(8)}-4444-4444-8444-131313131313`;
const [REVIEWER, OWNER, HOST, MEMBER, STRANGER] = [1, 2, 3, 4, 5].map(uuid);
const prof = (user: string) => user.replace("-8444-", "-9444-");
const [CLUB, RUN, STREAK, POST] = [6, 7, 8, 9].map(uuid), COMMENT = POST.replace("-8444-", "-a444-");
const ctx = vi.hoisted(() => ({ db: null as MockDb | null, userId: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (orig) => ({ ...await orig<typeof import("@/lib/server/auth")>(),
  requireUser: vi.fn(async () => ({ userId: ctx.userId, client: ctx.db!.client, timeZone: "UTC" })) }));
vi.mock("@/lib/social/moderation", async (orig) => ({ ...await orig<typeof import("@/lib/social/moderation")>(),
  moderateSocialText: async () => ({ passed: true, spectrumScore: 86, domainOk: true, visualOk: true, reasonCodes: [], provider: "test", model: "test" }) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ctx.db!.adminClient }));

import * as clubsRoute from "@/app/api/social/clubs/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as reportsRoute from "@/app/api/social/reports/route";
import * as reviewRoute from "@/app/api/social/review/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import type { ReviewList, SocialClubView } from "@/lib/social/types";

const req = (path: string, method?: string, body?: unknown) => request(`http://localhost${path}`, method, body);
const table = (name: string): Row[] => ctx.db!.tables[`social.${name}`] ?? [];
const report = async (user: string, targetKind: string, targetId: string, reason = "harassment") => {
  ctx.userId = user;
  const res = await reportsRoute.POST(req("/api/social/reports", "POST", { targetKind, targetId, reason }));
  return res.ok ? "ok" : ((await res.json()) as { error: string }).error;
};
const list = async (show = "open"): Promise<ReviewList> => {
  ctx.userId = REVIEWER;
  return (await reviewRoute.GET(req(`/api/social/review?show=${show}`))).json();
};
const decide = async (targetKind: string, targetId: string, action: string) => {
  ctx.userId = REVIEWER;
  return (await reviewRoute.POST(req("/api/social/review", "POST", { targetKind, targetId, action }))).status;
};
/** What this member sees on the page of the club. */
const page = async (user: string) => {
  ctx.userId = user;
  const { club } = (await (await feedRoute.GET(req("/api/social/feed?club=park-crew"))).json()) as { club: SocialClubView };
  return { events: club.events?.map((e) => e.title), challenges: club.challenges.map((c) => c.title) };
};
const act = async (user: string, body: unknown) => {
  ctx.userId = user;
  return (await clubsRoute.POST(req("/api/social/clubs", "POST", body))).status;
};

beforeEach(() => {
  resetRateLimits();
  vi.stubEnv("SOCIAL_REVIEWER_USER_IDS", REVIEWER);
  vi.useFakeTimers({ now: new Date("2026-12-20T12:00:00Z"), toFake: ["Date"] });
  const db = ctx.db = createMockDb(), made = "2026-12-01T00:00:00.000Z";
  for (const [user, handle] of [[REVIEWER, "rae"], [OWNER, "ona"], [HOST, "hal"], [MEMBER, "mel"], [STRANGER, "sid"]]) {
    seedAccount(db, { userId: user, profileId: prof(user), handle });
  }
  db.tables["social.clubs"] = [{ id: CLUB, slug: "park-crew", name: "Park crew", description: "", focus: "running",
    creator_profile_id: prof(OWNER), is_active: true, created_at: made, updated_at: made }];
  db.tables["social.club_members"] = [OWNER, HOST, MEMBER].map((user) => ({ club_id: CLUB, profile_id: prof(user), role: user === OWNER ? "owner" : "member", joined_at: made }));
  db.tables["social.club_events"] = [{ id: RUN, club_id: CLUB, title: "Night run", place: "Behind Mel's house", note: "Bring nobody", starts_at: "2026-12-26T14:00:00.000Z",
    time_zone: "UTC", created_by: prof(HOST), is_active: true, cancelled_at: null, created_at: made }];
  db.tables["social.challenges"] = [{ id: STREAK, club_id: CLUB, title: "No food week", summary: "Seven days", metric_kind: "sessions", starts_on: "2026-12-10",
    ends_on: "2026-12-30", created_by: prof(HOST), is_active: true, target: null, created_at: made }];
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("reports on what a club plans", () => {
  it.each([
    { kind: "event", id: RUN, on: "club_events", title: "Club event", text: "Night run\nBehind Mel's house\nBring nobody", shown: { events: [], challenges: ["No food week"] } },
    { kind: "challenge", id: STREAK, on: "challenges", title: "Club challenge", text: "No food week\nSeven days", shown: { events: ["Night run"], challenges: [] } },
  ])("shows a reported $kind, takes it down alone, and can put it back", async ({ kind, id, on, title, text, shown }) => {
    const all = { events: ["Night run"], challenges: ["No food week"] };
    expect(await report(MEMBER, kind, id)).toBe("ok");
    expect((await list()).items).toMatchObject([{ targetKind: kind, targetId: id, title, text, up: true, gone: false, person: { handle: "hal", active: true } }]);
    expect(await decide(kind, id, "remove")).toBe(200);
    for (const user of [MEMBER, HOST, OWNER]) expect(await page(user)).toEqual(shown);
    // Only this one row changed: not the club, not the account of who made it.
    expect([table("clubs")[0].is_active, table("profiles").every((p) => p.is_active), table(on)[0].is_active]).toEqual([true, true, false]);
    // The record cannot name an event or a challenge as its subject, so it stands on who made it, with a code for the thing.
    expect(table("moderation_audit").at(-1)).toMatchObject({ subject_type: "profile", subject_id: prof(HOST), passed: false,
      reason_codes: ["review:remove", `${kind}:${id}`, `by:${REVIEWER}`, "reported:harassment"] });
    expect((await list()).items).toEqual([]);
    expect((await list("closed")).items).toMatchObject([{ targetKind: kind, targetId: id, up: false, decided: { action: "remove" } }]);
    // The reason is found again for the undo, also when the reports are gone.
    ctx.db!.tables["social.moderation_reports"] = [];
    vi.setSystemTime(new Date("2026-12-20T12:01:00Z"));
    expect(await decide(kind, id, "restore")).toBe(200);
    expect(table("moderation_audit").at(-1)!.reason_codes).toEqual(["review:restore", `${kind}:${id}`, `by:${REVIEWER}`, "reported:harassment"]);
    expect(await page(MEMBER)).toEqual(all);
  });

  it.each(["event", "challenge", "comment"])("can let a paused account back in when the %s, its report and its text went with another account", async (kind) => {
    const id = kind === "event" ? RUN : kind === "challenge" ? STREAK : COMMENT;
    seedPost(ctx.db!, { id: POST, author_profile_id: prof(OWNER), caption: "Lunch", tags: [] });
    ctx.db!.tables["social.comments"] = [{ id: COMMENT, post_id: POST, author_profile_id: prof(HOST), body: "Go away", status: "published", created_at: "2026-12-02T00:00:00.000Z" }];
    expect(await report(OWNER, kind, id)).toBe("ok");
    expect(await decide(kind, id, "suspend")).toBe(200);
    const paused = () => !table("profiles").find((p) => p.public_profile_id === prof(HOST))!.is_active;
    expect(paused()).toBe(true);
    // The owner of the club and of the post deletes their account. The database takes all of this along.
    for (const name of ["clubs", "club_events", "challenges", "posts", "comments", "moderation_reports", "report_texts"]) ctx.db!.tables[`social.${name}`] = [];
    expect((await list("closed")).items).toMatchObject([{ targetKind: kind, targetId: id, gone: true, person: { handle: "hal", active: false } }]);
    vi.setSystemTime(new Date("2026-12-20T12:01:00Z"));
    expect(await decide(kind, id, "restore")).toBe(404);
    expect(await decide(kind, id, "readmit")).toBe(200);
    expect(paused()).toBe(false);
  });

  it("closes an event and a challenge that were taken down to everything a member can do", async () => {
    for (const [kind, id] of [["event", RUN], ["challenge", STREAK]]) {
      await report(MEMBER, kind, id);
      expect(await decide(kind, id, "remove")).toBe(200);
      expect(await report(OWNER, kind, id)).toBe("report_target_not_found");
    }
    expect(await act(MEMBER, { action: "join_event", eventId: RUN })).toBe(404);
    expect(await act(HOST, { action: "cancel_event", eventId: RUN })).toBe(404);
    expect(await act(MEMBER, { action: "join_challenge", challengeId: STREAK })).toBe(404);
    expect(table("club_events")[0].cancelled_at).toBeNull();
    // Cancelled as well, it would stay on the page of who wanted to go.
    table("club_events")[0].cancelled_at = "2026-12-20T11:00:00.000Z";
    ctx.db!.tables["social.club_event_guests"] = [{ event_id: RUN, profile_id: prof(MEMBER), joined_at: "2026-12-02T00:00:00.000Z" }];
    expect((await page(MEMBER)).events).toEqual([]);
  });

  it("does not count an event that was taken down among the five that a member can have planned", async () => {
    const [run] = table("club_events");
    ctx.db!.tables["social.club_events"] = [run, ...[1, 2, 3, 4].map((n) => ({ ...run, id: uuid(n) }))];
    const plan = { action: "create_event", clubId: CLUB, title: "Easy walk", place: "North gate", startsAt: "2026-12-27T14:00:00.000Z", timeZone: "UTC" };
    expect(await act(HOST, plan)).toBe(409);
    await report(MEMBER, "event", RUN);
    expect(await decide("event", RUN, "remove")).toBe(200);
    expect(await act(HOST, plan)).toBe(201);
  });

  it("tells nobody that an event exists who cannot see it", async () => {
    expect(await report(STRANGER, "event", RUN)).toBe("report_target_not_found");
    // Everyone in Community sees the club with its challenges.
    expect(await report(STRANGER, "challenge", STREAK)).toBe("ok");
    expect(await report(MEMBER, "event", STREAK)).toBe("report_target_not_found");
    for (const by of [HOST, OWNER]) {
      ctx.db!.tables["social.blocks"] = [{ blocker_profile_id: prof(by), blocked_profile_id: prof(MEMBER) }];
      for (const [kind, id] of [["event", RUN], ["challenge", STREAK]]) expect(await report(MEMBER, kind, id)).toBe("report_target_not_found");
    }
    ctx.db!.tables["social.blocks"] = [];
    table("clubs")[0].is_active = false;
    for (const [kind, id] of [["event", RUN], ["challenge", STREAK]]) expect(await report(MEMBER, kind, id)).toBe("report_target_not_found");
    expect(table("moderation_reports")).toHaveLength(1);
  });

  it("takes no report while it cannot be read who is in the club", async () => {
    ctx.db!.failOps.add("select:social.club_members");
    expect(await report(MEMBER, "event", RUN)).toBe("social_unavailable");
    expect(table("moderation_reports")).toHaveLength(0);
  });
});

it("shows the reviewer the workout of a reported post, and who a recipe is from", async () => {
  seedPost(ctx.db!, { id: POST, author_profile_id: prof(HOST), caption: "Try this", tags: [],
    workout: { name: "Max out", program: true, days: [{ name: "Day 1", exercises: ["Squat without a rack"] }, { name: "Day 2", exercises: ["Rest", "Sauna"] }] },
    recipe_payload: { title: "Tea", ingredients: [], steps: [], credit: { name: "Aunt May", url: "https://example.com/tea" } } });
  expect(await report(MEMBER, "post", POST)).toBe("ok");
  const [{ text }] = (await list()).items;
  for (const line of ["Try this", "Max out", "Day 1: Squat without a rack", "Day 2: Rest, Sauna", "Aunt May", "https://example.com/tea"]) expect(text.split("\n")).toContain(line);
});
