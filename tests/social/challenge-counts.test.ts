// What a challenge counts: workouts logged in the app only, for the person who did them, and for others only after that person shows it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChallengeCount, SocialChallengeView, SocialClubView } from "@/lib/social/types";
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

import { GET as CLUBS, POST } from "@/app/api/social/clubs/route";
import { GET } from "@/app/api/social/feed/route";
import { DELETE, PUT } from "@/app/api/social/profile/route";
import { POST as ACT } from "@/app/api/social/profiles/[handle]/route";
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
  add("social.challenge_participants", { challenge_id: challenge, profile_id: prof(n), joined_at: at(n), shares_count, shares_key: crypto.randomUUID() });

const dates = (starts_on: string, ends_on: string) => { state.db!.tables["social.challenges"] = state.db!.tables["social.challenges"].map((c) => (c.id === RUNS ? { ...c, starts_on, ends_on } : c)); };

async function challenges(user: number): Promise<SocialChallengeView[]> {
  state.user = uid(user);
  const res = await GET(req("http://localhost/api/social/feed?club=tempo-crew"));
  expect(res.status).toBe(200);
  return ((await res.json()) as { club: SocialClubView }).club.challenges;
}
const mine = async (user: number, id = RUNS) => { const { done, shown, othersShown } = (await challenges(user)).find((c) => c.id === id)!; return { done, shown, othersShown }; };
type Answer = { status: number; challenge?: SocialChallengeView; counts?: ChallengeCount[]; more?: boolean; shown?: boolean; showKey?: string; error?: string; message?: string };
const answer = async (res: Response): Promise<Answer> => ({ status: res.status, ...await res.json() as Omit<Answer, "status"> });
async function send(user: number, body: Record<string, unknown>) {
  state.user = uid(user);
  return answer(await POST(req("http://localhost/api/social/clubs", "POST", body)));
}
const row = (n: number, id = RUNS) => state.db!.tables["social.challenge_participants"].find((p) => p.profile_id === prof(n) && p.challenge_id === id);
/** The key is the one that the page of the club gave this person. */
const show = (user: number, shown = true, challengeId = RUNS, key: unknown = row(user, challengeId)?.shares_key ?? CLUB) =>
  send(user, { action: "show_count", challengeId, shown, ...(shown && { key }) });
/** What the list of the others' counts holds for this person. */
async function others(user: number, id = RUNS) {
  state.user = uid(user);
  return answer(await CLUBS(req(`http://localhost/api/social/clubs?challenge=${id}`)));
}
async function block(user: number, other: string) {
  state.user = uid(user);
  expect((await ACT(req(`http://localhost/api/social/profiles/${other}`, "POST", { action: "block" }), { params: Promise.resolve({ handle: other }) })).status).toBe(200);
}
const stored = (n: number, id = RUNS) => row(n, id)?.shares_count;
const failWorkouts = () => state.db!.setOnQuery((q) => (q.key === "public.health_workouts" ? { data: null, error: { message: "down" } } : undefined));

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
    workout(BEN, "2026-12-10T18:00:00Z", { distance_m: "3059.5" });
    workout(BEN, "2026-12-16T23:59:59Z");
    // Not counted: the day before, the day after, removed, from Apple Health, and from a service that was disconnected.
    workout(BEN, "2026-12-09T23:59:59Z", { distance_m: 1000 }); workout(BEN, "2026-12-17T00:00:00Z", { distance_m: 1000 });
    workout(BEN, "2026-12-12T10:00:00Z", { distance_m: 1000, deleted_at: at(13) });
    workout(BEN, "2026-12-12T10:00:00Z", { distance_m: 1000, source_id: "s-1", vendor_workout_id: "hk-1" });
    workout(BEN, "2026-12-12T10:00:00Z", { distance_m: 1000, vendor_workout_id: "hk-2" });
    workout(BEN, "2026-12-12T10:00:00Z", { distance_m: 1000, source_id: "s-2" });
    workout(ANN, "2026-12-12T10:00:00Z", { distance_m: 1000 });
    expect(await mine(BEN)).toEqual({ done: 3, shown: false, othersShown: 0 });
    // 8,099.5 m is not 8.1 km yet.
    expect(await mine(BEN, KM)).toMatchObject({ done: 8 });
    expect(await mine(BEN, DAYS)).toMatchObject({ done: 2 });
  });

  it("goes by the day it was where the workout began", async () => {
    enter(BEN, RUNS);
    workout(BEN, "2026-12-10T05:00:00Z", { tz: "America/Chicago" });
    workout(BEN, "2026-12-17T05:00:00Z", { tz: "America/Chicago" });
    workout(BEN, "2026-12-09T12:00:00Z", { tz: "Pacific/Auckland" });
    workout(BEN, "2026-12-16T12:00:00Z", { tz: "Pacific/Auckland" });
    workout(BEN, "2026-12-12T12:00:00Z", { tz: "Nowhere/At-all" }); workout(BEN, "2026-12-12T13:00:00Z", { tz: null });
    // 9 December 23:00 in Chicago is out, 16 December 23:00 is in. 10 December 01:00 in Auckland is in, 17 December is out.
    expect((await mine(BEN)).done).toBe(3);
  });

  it("does not count a workout with a date that has not come", async () => {
    dates("2026-12-10", "2026-12-30"); enter(BEN, RUNS);
    workout(BEN, "2026-12-20T11:00:00Z"); workout(BEN, "2026-12-20T13:00:00Z");
    expect((await mine(BEN)).done).toBe(1);
  });

  it("counts a challenge from before there was a limit, which ends in the year 9999", async () => {
    dates("0001-01-01", "9999-12-31"); enter(BEN, RUNS, true); enter(CAT, RUNS); workout(BEN, "2026-12-12T10:00:00Z");
    const asked: unknown[] = [];
    state.db!.setOnQuery((q) => { if (q.key === "public.health_workouts") for (const f of q.filters) if ("val" in f && f.col === "start_time") asked[asked.length] = f.val; });
    expect([(await mine(BEN)).done, (await others(CAT)).counts!.map((c) => c.done)]).toEqual([1, [1]]);
    // Four digits for the year: Postgres refuses more.
    expect(asked).toHaveLength(4);
    for (const v of asked) expect(v).toMatch(/^20\d\d-\d\d-\d\dT/);
  });

  it("is absent for a challenge that has not begun or ended long ago, which can still be hidden", async () => {
    enter(BEN, RUNS, true);
    for (const [from, to] of [["2026-12-22", "2026-12-30"], ["2025-01-01", "2025-12-01"]]) {
      dates(from, to);
      expect(await mine(BEN)).toEqual({ done: undefined, shown: true, othersShown: 0 });
    }
  });

  it("is absent for someone who is not in the challenge or not in the club", async () => {
    enter(BEN, RUNS, true); workout(BEN, "2026-12-12T10:00:00Z");
    for (const user of [CAT, DAN]) {
      for (const c of await challenges(user)) expect([c.joined, c.done, c.shown, c.othersShown]).toEqual([false, undefined, undefined, undefined]);
    }
    expect([(await others(CAT)).status, (await others(DAN)).status]).toEqual([409, 403]);
  });

  it("does not take the club, a join or a new challenge down with it when it cannot be read", async () => {
    failWorkouts(); enter(BEN, RUNS, true);
    expect(await mine(BEN)).toEqual({ done: null, shown: true, othersShown: 0 });
    expect(await send(CAT, { action: "join_challenge", challengeId: RUNS })).toMatchObject({ status: 200, challenge: { joined: true, done: null } });
    expect(await send(CAT, { action: "create_challenge", clubId: CLUB, title: "New", metricKind: "sessions", startsOn: "2026-12-20", endsOn: "2026-12-26" }))
      .toMatchObject({ status: 201, challenge: { joined: true, done: null } });
    expect((await others(CAT)).status).toBe(503);
  });
});

describe("showing a count to the others in the challenge", () => {
  it("is off until the person turns it on, and can be turned off again", async () => {
    enter(BEN, RUNS); enter(CAT, RUNS); enter(BEN, KM);
    workout(BEN, "2026-12-11T10:00:00Z"); workout(BEN, "2026-12-12T10:00:00Z"); workout(CAT, "2026-12-12T10:00:00Z");
    expect([await mine(CAT), await others(CAT)]).toMatchObject([{ done: 1, shown: false, othersShown: 0 }, { status: 200, counts: [], more: false }]);

    expect(await show(BEN)).toEqual({ status: 200, ok: true, shown: true, showKey: row(BEN)!.shares_key });
    expect([await mine(CAT), await others(CAT)]).toMatchObject([{ othersShown: 1 }, { counts: [{ publicProfileId: prof(BEN), handle: "ben", displayName: "BEN", done: 2 }] }]);
    // One challenge at a time, and never one's own count in the list of the others.
    expect([await mine(BEN), await mine(BEN, KM), (await others(BEN)).counts]).toMatchObject([{ shown: true, othersShown: 0 }, { shown: false }, []]);

    expect(await show(BEN, false)).toMatchObject({ status: 200, shown: false });
    expect([(await mine(CAT)).othersShown, (await others(CAT)).counts]).toEqual([0, []]);
  });

  it("answers from what was saved, not from what could be read after it", async () => {
    enter(BEN, RUNS); failWorkouts();
    expect(await show(BEN)).toMatchObject({ status: 200, shown: true });
    expect(await show(BEN, false)).toMatchObject({ status: 200, shown: false });
    expect(stored(BEN)).toBe(false);
  });

  it("never comes back with a late request, once the person has hidden it", async () => {
    enter(BEN, RUNS); enter(CAT, RUNS);
    const { showKey } = (await challenges(BEN)).find((c) => c.id === RUNS)!;
    const hidden = await show(BEN, false);
    expect(hidden).toMatchObject({ status: 200, shown: false });
    // The tap on "Show" from before, which was slower than the tap on "Hide".
    expect(await show(BEN, true, RUNS, showKey)).toMatchObject({ status: 409, error: "count_changed", message: "You changed this in the meantime. Open the club again to see how it stands." });
    expect([stored(BEN), (await others(CAT)).counts]).toEqual([false, []]);
    // Hidden while the server is still checking a "Show".
    state.db!.setOnQuery((q) => { if (q.key === "social.clubs") Object.assign(row(BEN)!, { shares_count: false, shares_key: CLUB }); return undefined; });
    expect((await show(BEN, true, RUNS, hidden.showKey)).status).toBe(409);
    state.db!.setOnQuery(null);
    expect(stored(BEN)).toBe(false);
    expect(await show(BEN, true, RUNS, CLUB)).toMatchObject({ status: 200, shown: true });
  });

  it("does not come back with a late request after leaving and joining the challenge, or Community, again", async () => {
    enter(BEN, RUNS);
    const old = row(BEN)!.shares_key;
    await send(BEN, { action: "leave_challenge", challengeId: RUNS });
    expect(await show(BEN, true, RUNS, old)).toMatchObject({ status: 409, error: "not_in_challenge" });
    await send(BEN, { action: "join_challenge", challengeId: RUNS });
    expect((await show(BEN, true, RUNS, old)).error).toBe("count_changed");
    const again = row(BEN)!.shares_key; state.user = uid(BEN);
    await DELETE(req("http://localhost/api/social/profile", "DELETE"));
    await PUT(req("http://localhost/api/social/profile", "PUT", { handle: "ben", displayName: "BEN", tribe: "salty", birthDate: "1990-06-18" }));
    expect((await show(BEN, true, RUNS, again)).error).toBe("count_changed");
    expect(stored(BEN)).toBe(false);
  });

  it("cannot be shown without the key", async () => {
    enter(BEN, RUNS);
    expect((await send(BEN, { action: "show_count", challengeId: RUNS, shown: true })).status).toBe(400);
    expect(stored(BEN)).toBe(false);
  });

  it("stays as it was when the person joins the challenge again, and ends when they leave it", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS);
    expect((await send(BEN, { action: "join_challenge", challengeId: RUNS })).challenge).toMatchObject({ shown: true });
    await send(BEN, { action: "leave_challenge", challengeId: RUNS });
    expect((await others(CAT)).counts).toEqual([]);
    expect((await send(BEN, { action: "join_challenge", challengeId: RUNS })).challenge).toMatchObject({ shown: false });
  });

  it("needs the person to be in the challenge and in the club", async () => {
    expect(await show(BEN)).toMatchObject({ status: 409, error: "not_in_challenge" });
    expect((await show(DAN)).status).toBe(403);
    expect(state.db!.tables["social.challenge_participants"] ?? []).toEqual([]);
  });

  it("shows nobody a count across a block, in either direction", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS, true); workout(BEN, "2026-12-11T10:00:00Z");
    expect([(await others(BEN)).counts!.length, (await others(CAT)).counts!.length]).toEqual([1, 1]);
    await block(BEN, "cat");
    for (const user of [BEN, CAT]) expect([(await others(user)).counts, (await mine(user)).othersShown]).toEqual([[], 0]);
  });

  it("ends when the person leaves Community, also after they come back", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS);
    expect((await others(CAT)).counts).toHaveLength(1);
    state.user = uid(BEN);
    expect((await DELETE(req("http://localhost/api/social/profile", "DELETE"))).status).toBe(200);
    expect((await others(CAT)).counts).toEqual([]);
    state.user = uid(BEN);
    expect((await PUT(req("http://localhost/api/social/profile", "PUT", { handle: "ben", displayName: "BEN", tribe: "salty", birthDate: "1990-06-18" }))).status).toBe(200);
    expect((await others(CAT)).counts).toEqual([]);
    expect(await mine(BEN)).toMatchObject({ shown: false });
  });

  it("leaves out who left Community in any other way", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS);
    state.db!.tables["public.social_accounts"] = state.db!.tables["public.social_accounts"].map((a) => (a.user_id === uid(BEN) ? { ...a, social_opted_in: false } : a));
    expect([(await others(CAT)).counts, (await mine(CAT)).othersShown]).toEqual([[], 0]);
  });

  it("ends with the club, also when leaving it stopped half way", async () => {
    enter(BEN, RUNS, true); enter(CAT, RUNS);
    state.db!.setOnQuery((q) => (q.key === "social.club_members" && q.mode === "delete" ? { data: null, error: { message: "down" } } : undefined));
    expect((await send(BEN, { action: "leave_club", clubId: CLUB })).status).toBe(503);
    expect((await others(CAT)).counts).toEqual([]);
    state.db!.setOnQuery(null);
    // Rows from an older app that left the other way round: out of the club, still in the challenge.
    enter(BEN, RUNS, true); state.db!.tables["social.club_members"] = state.db!.tables["social.club_members"].filter((m) => m.profile_id !== prof(BEN));
    expect([(await others(CAT)).counts, (await challenges(CAT)).find((c) => c.id === RUNS)!.participantCount, (await mine(CAT)).othersShown]).toEqual([[], 1, 0]);
    expect((await show(BEN, false)).status).toBe(200);
    expect(stored(BEN)).toBe(false);
  });

  it("lists the highest first and at most 30 people, the first to join", async () => {
    enter(CAT, RUNS);
    for (let n = 0; n < 32; n += 1) {
      const id = String(n).padStart(12, "0"), profileId = `b1000000-0000-4000-8000-${id}`;
      seedAccount(state.db!, { userId: `b2000000-0000-4000-8000-${id}`, profileId, handle: `many_${n}`, displayName: `M${n}`, birthDate: "1990-06-18" });
      add("social.club_members", { club_id: CLUB, profile_id: profileId, role: "member", joined_at: at(5) });
      add("social.challenge_participants", { challenge_id: RUNS, profile_id: profileId, joined_at: new Date(Date.UTC(2026, 11, 10, 0, n)).toISOString(), shares_count: true, shares_key: crypto.randomUUID() });
      if (n === 7 || n === 31) for (let k = 0; k < 3; k += 1) workout(0, "2026-12-12T10:00:00Z", { user_id: `b2000000-0000-4000-8000-${id}` });
    }
    const { counts, more } = await others(CAT);
    expect([counts!.length, counts![0], counts!.some((o) => o.handle === "many_31"), more]).toMatchObject([30, { handle: "many_7", done: 3 }, false, true]);
    expect((await mine(CAT)).othersShown).toBe(32);
  });
});

describe("a block between a member and who started the club or the challenge", () => {
  it.each([[ANN, BEN, "ben"], [BEN, ANN, "ann"]])("takes the member out, whoever of the two blocks (%s blocks %s)", async (who, _, handle) => {
    enter(BEN, RUNS, true); enter(CAT, RUNS);
    await block(who, handle);
    // The club is closed to Ben now. Nobody in it sees him any more.
    expect(stored(BEN)).toBeUndefined();
    expect([(await others(CAT)).counts, (await challenges(CAT)).find((c) => c.id === RUNS)!.participantCount]).toEqual([[], 1]);
    state.user = uid(CAT);
    expect(await (await GET(req("http://localhost/api/social/feed?club=tempo-crew"))).text()).not.toContain(prof(BEN));
  });

  it.each([["the club", "social.clubs", CAT, ANN], ["the challenge", "social.challenges", ANN, CAT]])("hides the count from everybody at once, also when the way out of %s could not be saved", async (_, down, startedChallenge, startedClub) => {
    state.db!.tables["social.challenges"].find((c) => c.id === RUNS)!.created_by = prof(startedChallenge);
    state.db!.tables["social.clubs"][0].creator_profile_id = prof(startedClub);
    add("social.club_members", { club_id: CLUB, profile_id: prof(DAN), role: "member", joined_at: at(4) });
    enter(BEN, RUNS, true); enter(DAN, RUNS);
    const blocker = down === "social.clubs" ? startedClub : startedChallenge;
    expect((await others(DAN)).counts).toHaveLength(1);
    state.db!.setOnQuery((q) => (q.key === "social.challenge_participants" && q.mode === "delete" ? { data: null, error: { message: "down" } } : undefined));
    state.user = uid(blocker);
    expect((await ACT(req("http://localhost/api/social/profiles/ben", "POST", { action: "block" }), { params: Promise.resolve({ handle: "ben" }) })).status).toBe(503);
    state.db!.setOnQuery(null);
    expect([stored(BEN), (await others(DAN)).counts]).toEqual([true, []]);
    // The same block again finishes it.
    await block(blocker, "ben");
    expect(stored(BEN)).toBeUndefined();
  });

  it("ends a membership that was on its way when the block was saved", async () => {
    state.db!.setOnQuery((q) => { if (q.key === "social.club_members" && q.mode === "upsert") add("social.blocks", { blocker_profile_id: prof(ANN), blocked_profile_id: prof(DAN) }); return undefined; });
    expect((await send(DAN, { action: "join_club", clubId: CLUB })).status).toBe(404);
    expect(state.db!.tables["social.club_members"].map((m) => m.profile_id)).toEqual([ANN, BEN, CAT].map(prof));
  });

  it("tells who blocks which clubs they left, and nothing about the clubs that the other one left", async () => {
    const answer = async (who: number, handle: string) => { state.user = uid(who);
      return (await ACT(req(`http://localhost/api/social/profiles/${handle}`, "POST", { action: "block" }), { params: Promise.resolve({ handle }) })).json(); };
    expect(await answer(BEN, "ann")).toMatchObject({ ok: true, left: ["Tempo Crew"] });
    expect(await answer(ANN, "cat")).toMatchObject({ ok: true, left: [] });
  });

  it("takes them out of that person's challenge only, when the club is someone else's", async () => {
    state.db!.tables["social.challenges"].find((c) => c.id === RUNS)!.created_by = prof(CAT);
    enter(BEN, RUNS, true); enter(BEN, KM); enter(CAT, KM);
    await block(CAT, "ben");
    expect([stored(BEN), stored(BEN, KM), stored(CAT, KM)]).toEqual([undefined, false, false]);
    expect((await challenges(BEN)).map((c) => c.id).sort()).toEqual([KM, DAYS]);
  });

  it("leaves the clubs and challenges of everybody else as they are", async () => {
    enter(BEN, RUNS); enter(CAT, RUNS);
    await block(BEN, "cat");
    expect([stored(BEN), stored(CAT), state.db!.tables["social.club_members"].length]).toEqual([false, false, 3]);
  });
});

describe("the goal of a challenge", () => {
  const input = { action: "create_challenge", clubId: CLUB, title: "Ten runs", metricKind: "sessions", startsOn: "2026-12-20", endsOn: "2026-12-26" };
  it("is optional, and comes back with the creator's own count", async () => {
    workout(BEN, "2026-12-20T08:00:00Z");
    expect(await send(BEN, { ...input, target: 10 })).toMatchObject({ status: 201, challenge: { target: 10, joined: true, done: 1, shown: false, othersShown: 0 } });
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

  it.each([["2026-12-20", "2027-12-21", "A challenge can last a year at most."], ["2026-12-20", "9999-12-31", "A challenge can last a year at most."],
    ["2026-12-01", "2026-12-18", "This challenge would be over already. Choose a later end."], ["2028-01-01", "2028-01-08", "Choose a start within a year from now."]])("refuses the days %s to %s", async (startsOn, endsOn, message) => {
    expect(await send(BEN, { ...input, startsOn, endsOn })).toMatchObject({ status: 400, error: "invalid_date_range", message });
  });

  it("does not show who blocked the creator when the same request comes again", async () => {
    const again = { ...input, requestId: "f1000000-0000-4000-8000-000000000001" }, { id } = (await send(BEN, again)).challenge!;
    enter(CAT, id, true); await block(CAT, "ben"); enter(CAT, id, true);
    expect(await send(BEN, again)).toMatchObject({ status: 201, challenge: { id, othersShown: 0, participantCount: 1 } });
    expect((await others(BEN, id)).counts).toEqual([]);
  });
});
