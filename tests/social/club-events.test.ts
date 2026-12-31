// What a club plans: only its members see where and when, and only who goes sees who else goes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClubEventView, SocialClubView } from "@/lib/social/types";
import { createMockDb, req, seedAccount, type MockDb, type Row } from "./_harness";

const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "", passed: true, checked: [] as string[] }));
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.client }),
}));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: async (text: unknown) => {
    state.checked = [...state.checked, JSON.stringify(text)];
    return { passed: state.passed, spectrumScore: state.passed ? 86 : 10, domainOk: state.passed, visualOk: true, reasonCodes: ["x"], provider: "test", model: "test" };
  },
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));

import { POST } from "@/app/api/social/clubs/route";
import { GET } from "@/app/api/social/feed/route";
import { POST as ACT } from "@/app/api/social/profiles/[handle]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const ANN = 1, BEN = 2, CAT = 3, DAN = 4;
const uid = (n: number) => `10000000-0000-4000-8000-00000000000${n}`, prof = (n: number) => `a1000000-0000-4000-8000-00000000000${n}`;
const CLUB = "c1000000-0000-4000-8000-000000000001", RUN = "e1000000-0000-4000-8000-000000000001", REQUEST = "f1000000-0000-4000-8000-000000000001";
const add = (name: string, ...rows: Row[]) => { state.db!.tables[name] = [...(state.db!.tables[name] ?? []), ...rows]; };
const table = (name: string) => state.db!.tables[name] ?? [];
const at = (day: number, hour = 0) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();
const event = (id: string, starts_at: string, over: Row = {}) => add("social.club_events", { id, club_id: CLUB, title: "Easy run", place: "North gate", note: "", starts_at,
  time_zone: "America/Chicago", created_by: prof(BEN), cancelled_at: null, created_at: at(1), ...over });
const goes = (n: number, id = RUN) => add("social.club_event_guests", { event_id: id, profile_id: prof(n), joined_at: at(n) });

async function page(user: number, query = "club=tempo-crew"): Promise<ClubEventView[] | null | undefined> {
  state.user = uid(user);
  const res = await GET(req(`http://localhost/api/social/feed?${query}`));
  expect(res.status).toBe(200);
  return ((await res.json()) as { club?: SocialClubView }).club?.events;
}
async function send(user: number, body: Record<string, unknown>) {
  state.user = uid(user);
  const res = await POST(req("http://localhost/api/social/clubs", "POST", body));
  return { status: res.status, ...await res.json() as { event?: ClubEventView; error?: string; message?: string } };
}

beforeEach(() => {
  resetRateLimits(); state.passed = true; state.checked = [];
  vi.useFakeTimers({ now: new Date(at(20, 12)), toFake: ["Date"] });
  state.db = createMockDb();
  for (const [n, handle] of [[ANN, "ann"], [BEN, "ben"], [CAT, "cat"], [DAN, "dan"]] as const) {
    seedAccount(state.db, { userId: uid(n), profileId: prof(n), handle, displayName: handle.toUpperCase(), birthDate: "1990-06-18" });
    if (n !== DAN) add("social.club_members", { club_id: CLUB, profile_id: prof(n), role: n === ANN ? "owner" : "member", joined_at: at(n) });
  }
  add("social.clubs", { id: CLUB, slug: "tempo-crew", name: "Tempo Crew", description: "", focus: "running", creator_profile_id: prof(ANN), is_active: true, created_at: at(1), updated_at: at(1) });
});

describe("the events on the page of a club", () => {
  it("come in the order of their time, without the ones that are over", async () => {
    const id = (n: number) => `e1000000-0000-4000-8000-00000000001${n}`;
    event(id(1), at(23)); event(id(2), at(21)); event(id(3), at(20, 8)); event(id(4), at(20, 10)); event(id(5), at(22), { club_id: "c1000000-0000-4000-8000-000000000009" });
    expect((await page(CAT))!.map((e) => e.id)).toEqual([id(4), id(2), id(1)]);
  });

  it("are for members only, place and time included", async () => {
    event(RUN, at(21), { place: "CANARY_PLACE" }); goes(BEN);
    expect(await page(CAT)).toMatchObject([{ place: "CANARY_PLACE" }]);
    state.user = uid(DAN);
    const text = await (await GET(req("http://localhost/api/social/feed?club=tempo-crew"))).text();
    expect(text).toContain("Tempo Crew"); expect(text).not.toMatch(/CANARY_PLACE|"events"/);
    state.user = uid(CAT);
    expect(await (await GET(req("http://localhost/api/social/clubs"))).text()).not.toContain("CANARY_PLACE");
  });

  it("give a member the number of people, and the names only to who goes too", async () => {
    event(RUN, at(21)); goes(BEN); goes(ANN);
    expect(await page(CAT)).toEqual([{ id: RUN, title: "Easy run", place: "North gate", note: "", startsAt: at(21), timeZone: "America/Chicago", hostHandle: "ben",
      cancelled: false, going: false, goingCount: 2, with: [], mine: false, canCancel: false }]);
    expect(await page(BEN)).toMatchObject([{ going: true, goingCount: 2, with: ["ANN"], mine: true, canCancel: true }]);
    // Who started the club can call it off.
    expect(await page(ANN)).toMatchObject([{ going: true, with: ["BEN"], mine: false, canCancel: true }]);
  });

  it("leave out a blocked host, a blocked guest and who left Community", async () => {
    event(RUN, at(21)); goes(BEN); goes(ANN); goes(CAT);
    add("social.blocks", { blocker_profile_id: prof(ANN), blocked_profile_id: prof(CAT) });
    expect(await page(BEN)).toMatchObject([{ goingCount: 3 }]);
    state.db!.tables["social.blocks"] = [{ blocker_profile_id: prof(CAT), blocked_profile_id: prof(BEN) }];
    expect(await page(CAT)).toEqual([]);
    expect(await page(BEN)).toMatchObject([{ goingCount: 2, with: ["ANN"] }]);
    state.db!.tables["social.blocks"] = [];
    const out = (n: number, on: boolean) => { state.db!.tables["public.social_accounts"] = table("public.social_accounts").map((a) => (a.user_id === uid(n) ? { ...a, social_opted_in: on } : a)); };
    out(CAT, false);
    expect(await page(BEN)).toMatchObject([{ goingCount: 2, with: ["ANN"] }]);
    out(CAT, true); out(BEN, false);
    expect(await page(CAT)).toEqual([]);
  });

  it("do not take the club down with them when they cannot be read", async () => {
    event(RUN, at(21));
    state.db!.setOnQuery((q) => (q.key === "social.club_event_guests" ? { data: null, error: { message: "down" } } : undefined));
    expect(await page(CAT)).toBeNull();
  });

  it("are not read again for the next posts", async () => {
    event(RUN, at(21));
    expect(await page(CAT, `club=tempo-crew&cursor=${Buffer.from(`${at(30)}|${RUN}`).toString("base64url")}`)).toBeUndefined();
  });
});

describe("planning an event", () => {
  const input = { action: "create_event", clubId: CLUB, title: " Long run ", place: "North gate", note: "Slow", startsAt: "2026-12-27T08:00:00-06:00", timeZone: "America/Chicago" };
  it("checks the words, keeps the time and counts who planned it as going", async () => {
    expect(await send(CAT, input)).toMatchObject({ status: 201, event: { title: "Long run", place: "North gate", note: "Slow", startsAt: at(27, 14), hostHandle: "cat", going: true, goingCount: 1, mine: true } });
    expect(state.checked).toHaveLength(1);
    for (const word of ["Long run", "North gate", "Slow"]) expect(state.checked[0]).toContain(word);
    expect(await page(BEN)).toMatchObject([{ title: "Long run", hostHandle: "cat", going: false, goingCount: 1 }]);
  });

  it("saves nothing when the words are refused", async () => {
    state.passed = false;
    expect((await send(CAT, input)).status).toBe(422);
    expect([table("social.club_events"), table("social.club_event_guests")]).toEqual([[], []]);
  });

  it("saves one event when the same request comes twice", async () => {
    const first = await send(CAT, { ...input, requestId: REQUEST }), again = await send(CAT, { ...input, requestId: REQUEST });
    expect([first.status, again.status, again.event!.id]).toEqual([201, 201, first.event!.id]);
    expect([table("social.club_events").length, table("social.club_event_guests").length, state.checked.length]).toEqual([1, 1, 1]);
  });

  it.each([["in the past", { startsAt: at(20, 11) }], ["more than a year away", { startsAt: "2028-01-01T00:00:00Z" }], ["without a zone", { startsAt: "2026-12-27T08:00" }],
    ["in a zone that is none", { timeZone: "Mars/Base" }], ["without a place", { place: " " }]])("refuses one %s", async (_, over) => {
    expect((await send(CAT, { ...input, ...over })).status).toBe(400);
    expect(table("social.club_events")).toEqual([]);
  });

  it("is for members, five at a time", async () => {
    expect((await send(DAN, input)).status).toBe(403);
    for (let n = 1; n <= 5; n += 1) event(`e1000000-0000-4000-8000-00000000002${n}`, at(21 + n), { created_by: prof(CAT) });
    expect(await send(CAT, input)).toMatchObject({ status: 409, error: "too_many_events" });
    expect((await send(BEN, input)).status).toBe(201);
    state.db!.tables["social.club_events"][0].cancelled_at = at(20);
    expect((await send(CAT, input)).status).toBe(201);
  });
});

describe("going to an event", () => {
  beforeEach(() => { event(RUN, at(21)); goes(BEN); });
  it("adds the member once, and takes them off again", async () => {
    expect(await send(CAT, { action: "join_event", eventId: RUN })).toMatchObject({ status: 200, event: { going: true, goingCount: 2, with: ["BEN"] } });
    expect(await send(CAT, { action: "join_event", eventId: RUN })).toMatchObject({ event: { goingCount: 2 } });
    expect((await send(CAT, { action: "leave_event", eventId: RUN })).status).toBe(200);
    expect(await page(CAT)).toMatchObject([{ going: false, goingCount: 1, with: [] }]);
  });

  it("is refused outside the club, across a block, when it is cancelled and when it is over", async () => {
    const join = async (n: number) => (await send(n, { action: "join_event", eventId: RUN })).status;
    expect(await join(DAN)).toBe(403);
    add("social.blocks", { blocker_profile_id: prof(BEN), blocked_profile_id: prof(CAT) });
    expect(await join(CAT)).toBe(404);
    state.db!.tables["social.blocks"] = [];
    const row = state.db!.tables["social.club_events"][0];
    row.cancelled_at = at(19);
    expect(await send(CAT, { action: "join_event", eventId: RUN })).toMatchObject({ status: 409, error: "event_cancelled" });
    Object.assign(row, { cancelled_at: null, starts_at: at(20, 8) });
    expect(await join(CAT)).toBe(404);
    expect(table("social.club_event_guests")).toHaveLength(1);
  });

  it("says that it is saved when it is, also when nothing can be read after it", async () => {
    let saved = false;
    state.db!.setOnQuery((q) => {
      if (["insert", "upsert", "update"].includes(q.mode) && q.key.startsWith("social.club_event")) saved = true;
      return saved && q.mode === "select" && q.key === "social.club_event_guests" ? { data: null, error: { message: "down" } } : undefined;
    });
    expect(await send(CAT, { action: "join_event", eventId: RUN })).toMatchObject({ status: 200, event: { going: true, goingCount: 2 } });
    saved = false;
    expect(await send(BEN, { action: "cancel_event", eventId: RUN })).toMatchObject({ status: 200, event: { cancelled: true, canCancel: false } });
    saved = false;
    expect(await send(CAT, { action: "create_event", clubId: CLUB, title: "Swim", place: "City pool", startsAt: at(22), timeZone: "UTC" }))
      .toMatchObject({ status: 201, event: { title: "Swim", hostHandle: "cat", going: true, goingCount: 1, mine: true, canCancel: true } });
  });

  it.each([[BEN, "cat"], [CAT, "ben"]])("ends with a block between the guest and the host (%s blocks %s)", async (who, handle) => {
    goes(CAT); goes(ANN);
    state.user = uid(who);
    expect((await ACT(req(`http://localhost/api/social/profiles/${handle}`, "POST", { action: "block" }), { params: Promise.resolve({ handle }) })).status).toBe(200);
    // Cat cannot see the event any more, so the others who go must not read their name there.
    expect(await page(ANN)).toMatchObject([{ goingCount: 2, with: ["BEN"] }]);
    expect(table("social.club_event_guests").map((g) => g.profile_id)).toEqual([prof(BEN), prof(ANN)]);
  });

  it("ends when the member leaves the club, and does not come back when they return", async () => {
    goes(CAT);
    await send(CAT, { action: "leave_club", clubId: CLUB });
    expect(await page(BEN)).toMatchObject([{ goingCount: 1 }]);
    await send(CAT, { action: "join_club", clubId: CLUB });
    expect(await page(CAT)).toMatchObject([{ going: false }]);
  });
});

describe("cancelling an event", () => {
  beforeEach(() => { event(RUN, at(21)); goes(BEN); goes(CAT); });
  it("stays on the page as cancelled, for everyone who wanted to go", async () => {
    expect(await send(BEN, { action: "cancel_event", eventId: RUN })).toMatchObject({ status: 200, event: { cancelled: true, canCancel: false } });
    expect(await page(CAT)).toMatchObject([{ cancelled: true, going: true, canCancel: false }]);
  });

  it("is for who planned it and for who started the club", async () => {
    expect(await send(CAT, { action: "cancel_event", eventId: RUN })).toMatchObject({ status: 403, error: "not_your_event" });
    expect((await send(DAN, { action: "cancel_event", eventId: RUN })).status).toBe(403);
    expect(await page(CAT)).toMatchObject([{ cancelled: false }]);
    expect(await send(ANN, { action: "cancel_event", eventId: RUN })).toMatchObject({ status: 200, event: { cancelled: true } });
  });

  it("happens to what a member planned when they leave the club", async () => {
    await send(BEN, { action: "leave_club", clubId: CLUB });
    expect(await page(CAT)).toMatchObject([{ cancelled: true, hostHandle: "ben", goingCount: 1 }]);
  });
});
