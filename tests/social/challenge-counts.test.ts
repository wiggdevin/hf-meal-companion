// What a challenge counts: workouts logged in the app only, for the person who did them, and for others only after that person shows it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SocialChallengeView, SocialClubView } from "@/lib/social/types";
import { createMockDb, req, seedAccount, type MockDb, type Row } from "./_harness";

const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "" }));
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.client }),
}));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: async () => ({ passed: true, spectrumScore: 86, domainOk: true, visualOk: true, reasonCodes: ["supportive"], provider: "test", model: "test" }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));

import { POST } from "@/app/api/social/clubs/route";
import { GET } from "@/app/api/social/feed/route";
import { DELETE, PUT } from "@/app/api/social/profile/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const ANN = 1, BEN = 2, CAT = 3, DAN = 4;
const uid = (n: number) => `10000000-0000-4000-8000-00000000000${n}`, prof = (n: number) => `a1000000-0000-4000-8000-00000000000${n}`;
const CLUB = "c1000000-0000-4000-8000-000000000001", RUNS = "c2000000-0000-4000-8000-000000000001", KM = "c2000000-0000-4000-8000-000000000002", DAYS = "c2000000-0000-4000-8000-000000000003";
const add = (name: string, ...rows: Row[]) => { state.db!.tables[name] = [...(state.db!.tables[name] ?? []), ...rows]; };
const at = (day: number) => new Date(Date.UTC(2026, 11, day)).toISOString();
let made = 0;
/** A workout logged in the app, unless `over` says where it came from. */
const workout = (n: number, start_time: string, over: Row = {}) => add("public.health_workouts", {
  id: `w-${String(made += 1).padStart(4, "0")}`, user_id: uid(n), source_id: null, vendor_workout_id: null, deleted_at: null, start_time, tz: "UTC", distance_m: null, ...over });
const enter = (n: number, challenge: string, shares_count = false) =>
  add("social.challenge_participants", { challenge_id: challenge, profile_id: prof(n), joined_at: at(n), shares_count });

async function challenges(user: number): Promise<SocialChallengeView[]> {
  state.user = uid(user);
  const res = await GET(req("http://localhost/api/social/feed?club=tempo-crew"));
  expect(res.status).toBe(200);
  return ((await res.json()) as { club: SocialClubView }).club.challenges;
}
const countIn = async (user: number, id = RUNS) => (await challenges(user)).find((c) => c.id === id)!.count;
async function send(user: number, body: Record<string, unknown>) {
  state.user = uid(user);
  const res = await POST(req("http://localhost/api/social/clubs", "POST", body));
  return { status: res.status, ...await res.json() as { challenge?: SocialChallengeView; error?: string; message?: string } };
}

beforeEach(() => {
  resetRateLimits(); made = 0;
  vi.useFakeTimers({ now: new Date("2026-12-20T12:00:00Z"), toFake: ["Date"] });
  state.db = createMockDb();
  for (const [n, handle] of [[ANN, "ann"], [BEN, "ben"], [CAT, "cat"], [DAN, "dan"]] as const) {
    seedAccount(state.db, { userId: uid(n), profileId: prof(n), handle, displayName: handle.toUpperCase(), birthDate: "1990-06-18" });
    if (n !== DAN) add("social.club_members", { club_id: CLUB, profile_id: prof(n), role: n === ANN ? "owner" : "member", joined_at: at(n) });
  }
  add("social.clubs", { id: CLUB, slug: "tempo-crew", name: "Tempo Crew", description: "", focus: "running", creator_profile_id: prof(ANN), is_active: true, created_at: at(1), updated_at: at(1) });
  const challenge = (id: string, metric_kind: string, target: number | null) => ({ id, club_id: CLUB, title: metric_kind, summary: "", metric_kind, target,
    starts_on: "2026-12-10", ends_on: "2026-12-16", created_by: prof(ANN), is_active: true, created_at: at(9) });
  add("social.challenges", challenge(RUNS, "sessions", 4), challenge(KM, "distance_km", null), challenge(DAYS, "consistency_learning", 5));
  });

describe("the count of a challenge", () => {
  it("is what this person logged in the app between its first and last day", async () => {
    for (const c of [RUNS, KM, DAYS]) enter(BEN, c);
    workout(BEN, "2026-12-10T00:00:00Z", { distance_m: 5040 });
    workout(BEN, "2026-12-10T18:00:00Z", { distance_m: "3020.5" });
    workout(BEN, "2026-12-16T23:59:59Z");
    // Not counted: the day before, the day after, removed, from Apple Health, and from a service that was disconnected.
    workout(BEN, "2026-12-09T23:59:59Z", { distance_m: 1000 }); workout(BEN, "2026-12-17T00:00:00Z", { distance_m: 1000 });
    workout(BEN, "2026-12-12T10:00:00Z", { distance_m: 1000, deleted_at: at(13) });
    workout(BEN, "2026-12-12T10:00:00Z", { distance_m: 1000, source_id: "s-1", vendor_workout_id: "hk-1" });
    workout(BEN, "2026-12-12T10:00:00Z", { distance_m: 1000, vendor_workout_id: "hk-2" });
    workout(BEN, "2026-12-12T10:00:00Z", { distance_m: 1000, source_id: "s-2" });
    workout(ANN, "2026-12-12T10:00:00Z", { distance_m: 1000 });
    expect(await countIn(BEN)).toEqual({ done: 3, shown: false, others: [] });
    expect(await countIn(BEN, KM)).toMatchObject({ done: 8.1 });
    expect(await countIn(BEN, DAYS)).toMatchObject({ done: 2 });
  });

  it("goes by the day it was where the workout began", async () => {
    enter(BEN, RUNS);
    workout(BEN, "2026-12-10T05:00:00Z", { tz: "America/Chicago" });
    workout(BEN, "2026-12-17T05:00:00Z", { tz: "America/Chicago" });
    workout(BEN, "2026-12-09T12:00:00Z", { tz: "Pacific/Auckland" });
    workout(BEN, "2026-12-16T12:00:00Z", { tz: "Pacific/Auckland" });
    workout(BEN, "2026-12-12T12:00:00Z", { tz: "Nowhere/At-all" }); workout(BEN, "2026-12-12T13:00:00Z", { tz: null });
    // 9 December 23:00 in Chicago is out, 16 December 23:00 is in. 10 December 01:00 in Auckland is in, 17 December is out.
    expect((await countIn(BEN))!.done).toBe(3);
  });

  it("does not count a workout with a date that has not come", async () => {
    state.db!.tables["social.challenges"] = state.db!.tables["social.challenges"].map((c) => ({ ...c, ends_on: "2026-12-30" }));
    enter(BEN, RUNS);
    workout(BEN, "2026-12-20T11:00:00Z"); workout(BEN, "2026-12-20T13:00:00Z");
    expect((await countIn(BEN))!.done).toBe(1);
  });

  it("is absent for someone who is not in the challenge or not in the club", async () => {
    enter(BEN, RUNS, true); workout(BEN, "2026-12-12T10:00:00Z");
    expect((await challenges(CAT)).map((c) => [c.joined, c.count])).toEqual([[false, undefined], [false, undefined], [false, undefined]]);
    expect((await challenges(DAN)).every((c) => c.count === undefined)).toBe(true);
  });
});

describe("showing a count to the others in the challenge", () => {
  it("is off until the person turns it on, and can be turned off again", async () => {
    enter(BEN, RUNS); enter(CAT, RUNS); enter(BEN, KM);
    workout(BEN, "2026-12-11T10:00:00Z"); workout(BEN, "2026-12-12T10:00:00Z"); workout(CAT, "2026-12-12T10:00:00Z");
    expect(await countIn(CAT)).toEqual({ done: 1, shown: false, others: [] });

    expect(await send(BEN, { action: "show_count", challengeId: RUNS, shown: true })).toMatchObject({ status: 200, challenge: { joined: true, count: { done: 2, shown: true } } });
    expect(await countIn(CAT)).toEqual({ done: 1, shown: false, others: [{ publicProfileId: prof(BEN), handle: "ben", displayName: "BEN", done: 2 }] });
    // One challenge at a time.
    expect(await countIn(BEN, KM)).toMatchObject({ shown: false });

    await send(BEN, { action: "show_count", challengeId: RUNS, shown: false });
    expect((await countIn(CAT))!.others).toEqual([]);
  });

  it("stays as it was when the person joins the challenge again, and ends when they leave it", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS);
    expect((await send(BEN, { action: "join_challenge", challengeId: RUNS })).challenge!.count).toMatchObject({ shown: true });
    await send(BEN, { action: "leave_challenge", challengeId: RUNS });
    expect((await countIn(CAT))!.others).toEqual([]);
    expect((await send(BEN, { action: "join_challenge", challengeId: RUNS })).challenge!.count).toMatchObject({ shown: false });
  });

  it("needs the person to be in the challenge and in the club", async () => {
    expect(await send(BEN, { action: "show_count", challengeId: RUNS, shown: true })).toMatchObject({ status: 409, error: "not_in_challenge" });
    expect((await send(DAN, { action: "show_count", challengeId: RUNS, shown: true })).status).toBe(403);
    expect(state.db!.tables["social.challenge_participants"] ?? []).toEqual([]);
  });

  it("shows nobody a count across a block, in either direction", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS, true); workout(BEN, "2026-12-11T10:00:00Z");
    add("social.blocks", { blocker_profile_id: prof(BEN), blocked_profile_id: prof(CAT) });
    expect([(await countIn(BEN))!.others, (await countIn(CAT))!.others]).toEqual([[], []]);
  });

  it("ends when the person leaves Community, also after they come back", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS);
    expect((await countIn(CAT))!.others).toHaveLength(1);
    state.user = uid(BEN);
    expect((await DELETE(req("http://localhost/api/social/profile", "DELETE"))).status).toBe(200);
    expect((await countIn(CAT))!.others).toEqual([]);
    state.user = uid(BEN);
    expect((await PUT(req("http://localhost/api/social/profile", "PUT", { handle: "ben", displayName: "BEN", tribe: "salty", birthDate: "1990-06-18" }))).status).toBe(200);
    expect((await countIn(CAT))!.others).toEqual([]);
    expect(await countIn(BEN)).toMatchObject({ shown: false });
  });

  it("leaves out who left Community in any other way", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS);
    state.db!.tables["public.social_accounts"] = state.db!.tables["public.social_accounts"].map((a) => (a.user_id === uid(BEN) ? { ...a, social_opted_in: false } : a));
    expect((await countIn(CAT))!.others).toEqual([]);
  });

  it("lists the highest first and at most 30 people, the first to join", async () => {
    enter(CAT, RUNS);
    for (let n = 0; n < 32; n += 1) {
      const id = String(n).padStart(12, "0"), profileId = `b1000000-0000-4000-8000-${id}`;
      seedAccount(state.db!, { userId: `b2000000-0000-4000-8000-${id}`, profileId, handle: `many_${n}`, displayName: `M${n}`, birthDate: "1990-06-18" });
      add("social.challenge_participants", { challenge_id: RUNS, profile_id: profileId, joined_at: new Date(Date.UTC(2026, 11, 10, 0, n)).toISOString(), shares_count: true });
      if (n === 7 || n === 31) for (let k = 0; k < 3; k += 1) workout(0, "2026-12-12T10:00:00Z", { user_id: `b2000000-0000-4000-8000-${id}` });
    }
    const { others } = (await countIn(CAT))!;
    expect([others.length, others[0], others.some((o) => o.handle === "many_31")]).toMatchObject([30, { handle: "many_7", done: 3 }, false]);
  });
});

describe("the goal of a challenge", () => {
  const input = { action: "create_challenge", clubId: CLUB, title: "Ten runs", metricKind: "sessions", startsOn: "2026-12-20", endsOn: "2026-12-26" };
  it("is optional, and comes back with the creator's own count", async () => {
    workout(BEN, "2026-12-20T08:00:00Z");
    expect(await send(BEN, { ...input, target: 10 })).toMatchObject({ status: 201, challenge: { target: 10, joined: true, count: { done: 1, shown: false, others: [] } } });
    expect(await send(BEN, { ...input, title: "No goal" })).toMatchObject({ status: 201, challenge: { target: null } });
    expect(await send(BEN, { ...input, title: "Far", metricKind: "distance_km", target: 42.2 })).toMatchObject({ status: 201, challenge: { target: 42.2 } });
  });

  it.each([[0, "sessions"], [-1, "sessions"], [2.5, "sessions"], [10_001, "distance_km"], [0.05, "distance_km"]])("refuses %s %s", async (target, metricKind) => {
    expect((await send(BEN, { ...input, metricKind, target })).status).toBe(400);
  });

  it("cannot ask for more active days than there are", async () => {
    expect(await send(BEN, { ...input, metricKind: "consistency_learning", target: 8 })).toMatchObject({ status: 400, error: "invalid_target",
      message: "This challenge has 7 days. Choose a goal of that many days or fewer." });
    expect((await send(BEN, { ...input, metricKind: "consistency_learning", target: 7 })).status).toBe(201);
  });
});
