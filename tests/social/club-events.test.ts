// What a club plans: only its members see where and when, and only who goes sees who else goes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClubEventView, SocialClubView } from "@/lib/social/types";
import { createMockDb, req, seedAccount, type MockDb, type Row } from "./_harness";

const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "", passed: true, checked: [] as string[], during: null as null | (() => Promise<unknown>) }));
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.client }),
}));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: async (text: unknown) => {
    const { during } = state;
    state.during = null; await during?.();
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
  time_zone: "America/Chicago", created_by: prof(BEN), is_active: true, cancelled_at: null, created_at: at(1), ...over });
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
  resetRateLimits(); state.passed = true; state.checked = []; state.during = null;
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

  it("do not count who is out of the club, and an event of a host who is out is off", async () => {
    event(RUN, at(21)); goes(BEN); goes(ANN); goes(CAT);
    const out = (n: number) => { state.db!.tables["social.club_members"] = table("social.club_members").filter((m) => m.profile_id !== prof(n)); };
    out(CAT);
    expect(await page(ANN)).toMatchObject([{ goingCount: 2, with: ["BEN"], cancelled: false }]);
    out(BEN);
    expect(await page(ANN)).toMatchObject([{ goingCount: 1, with: [], cancelled: true, canCancel: false }]);
    expect(await send(ANN, { action: "join_event", eventId: RUN })).toMatchObject({ status: 409, error: "event_cancelled" });
    // Who did not want to go has nothing to know about it.
    state.db!.tables["social.club_event_guests"] = [];
    expect(await page(ANN)).toEqual([]);
  });

  it("are the next 30 that this member may see, and a cancelled one is for who wanted to go", async () => {
    const id = (n: number) => `e1000000-0000-4000-8000-0000000001${n}`;
    for (let n = 10; n < 45; n += 1) event(id(n), at(21), { created_by: prof(ANN) });
    for (let n = 45; n < 80; n += 1) event(id(n), at(21), { created_by: prof(CAT), cancelled_at: at(20) });
    event(RUN, at(22)); goes(BEN); goes(BEN, id(60));
    event(id(90), at(21), { club_id: "c1000000-0000-4000-8000-000000000009", cancelled_at: at(20) }); goes(BEN, id(90));
    expect((await page(BEN))!.map((e) => e.id)).toEqual([...Array.from({ length: 30 }, (_, n) => id(10 + n)), id(60)]);
    add("social.blocks", { blocker_profile_id: prof(BEN), blocked_profile_id: prof(ANN) });
    expect((await page(CAT))!).toHaveLength(30);
    state.db!.tables["social.blocks"] = [{ blocker_profile_id: prof(CAT), blocked_profile_id: prof(ANN) }];
    state.db!.tables["social.clubs"][0].creator_profile_id = prof(BEN);
    // The events of Ann are hidden from Cat, so the one of Ben has a place.
    expect((await page(CAT))!.map((e) => e.id)).toEqual([RUN]);
  });

  it("show one that is cancelled while they are read once, as cancelled", async () => {
    event(RUN, at(21)); goes(BEN);
    let read = false;
    state.db!.setOnQuery((q) => {
      if (read && q.key === "social.club_events") state.db!.tables["social.club_events"][0].cancelled_at = at(20);
      if (q.key === "social.club_events") read = true;
      return undefined;
    });
    expect(await page(BEN)).toMatchObject([{ id: RUN, cancelled: true }]);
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
    ["in a zone that is none", { timeZone: "Mars/Base" }], ["in a zone that not every phone can show", { timeZone: "+05:30" }], ["without a place", { place: " " }]])("refuses one %s", async (_, over) => {
    expect((await send(CAT, { ...input, ...over })).status).toBe(400);
    expect(table("social.club_events")).toEqual([]);
  });

  it("is for members, five at a time", async () => {
    expect((await send(DAN, input)).status).toBe(403);
    for (let n = 1; n <= 5; n += 1) event(`e1000000-0000-4000-8000-00000000002${n}`, at(21 + n), { created_by: prof(CAT) });
    expect(await send(CAT, input)).toMatchObject({ status: 409, error: "too_many_events" });
    expect((await send(BEN, input)).status).toBe(201);
    // The ones of another club and the ones that began do not count.
    for (const over of [{ club_id: "c1000000-0000-4000-8000-000000000009" }, { starts_at: at(20, 11) }]) {
      const row = state.db!.tables["social.club_events"][1], before = { ...row };
      Object.assign(row, over);
      expect((await send(CAT, input)).status).toBe(201);
      state.db!.tables["social.club_events"] = table("social.club_events").filter((e) => e.title !== "Long run" || e.created_by !== prof(CAT));
      Object.assign(row, before);
    }
    state.db!.tables["social.club_events"][0].cancelled_at = at(20);
    expect((await send(CAT, input)).status).toBe(201);
  });
});

describe("planning an event while something else happens", () => {
  const input = { action: "create_event", clubId: CLUB, title: "Long run", place: "North gate", startsAt: at(27), timeZone: "America/Chicago" };
  it("saves nothing for who left the club while the words were checked", async () => {
    state.during = () => send(CAT, { action: "leave_club", clubId: CLUB });
    expect(await send(CAT, input)).toMatchObject({ status: 403, error: "club_membership_required" });
    expect([table("social.club_events"), table("social.club_event_guests")]).toEqual([[], []]);
  });

  it("keeps to five when more are sent at the same moment", async () => {
    for (let n = 1; n <= 4; n += 1) event(`e1000000-0000-4000-8000-00000000002${n}`, at(21 + n), { created_by: prof(CAT) });
    state.during = () => send(CAT, { ...input, title: "Swim" });
    expect(await send(CAT, input)).toMatchObject({ status: 409, error: "too_many_events" });
    expect(table("social.club_events").map((e) => e.title)).toEqual(["Easy run", "Easy run", "Easy run", "Easy run", "Swim"]);
  });

  it("answers with the saved event when the same request was saved in between", async () => {
    const old = state.db!;
    state.db = createMockDb({ uniqueIdTables: ["social.club_events"] }); Object.assign(state.db.tables, old.tables);
    state.during = () => send(CAT, { ...input, requestId: REQUEST });
    expect(await send(CAT, { ...input, requestId: REQUEST })).toMatchObject({ status: 201, event: { title: "Long run", going: true, goingCount: 1 } });
    expect(table("social.club_events")).toHaveLength(1);
  });

  it("can be sent again when the event was saved and that they go was not", async () => {
    state.db!.setOnQuery((q) => (q.key === "social.club_event_guests" && q.mode === "upsert" ? { data: null, error: { message: "down" } } : undefined));
    expect((await send(CAT, { ...input, requestId: REQUEST })).status).toBe(503);
    state.db!.setOnQuery(null);
    expect(await send(CAT, { ...input, requestId: REQUEST })).toMatchObject({ status: 201, event: { going: true, goingCount: 1 } });
    expect(table("social.club_events")).toHaveLength(1);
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

  it("is taken back when the member leaves the club or a block is saved in that moment", async () => {
    const meanwhile = (change: () => void) => state.db!.setOnQuery((q) => {
      if (q.mode === "upsert" && q.key === "social.club_event_guests") { state.db!.setOnQuery(null); change(); }
      return undefined;
    });
    meanwhile(() => add("social.blocks", { blocker_profile_id: prof(BEN), blocked_profile_id: prof(CAT) }));
    expect(await send(CAT, { action: "join_event", eventId: RUN })).toMatchObject({ status: 404, error: "event_not_found" });
    state.db!.tables["social.blocks"] = [];
    const members = table("social.club_members");
    meanwhile(() => { state.db!.tables["social.club_members"] = members.filter((m) => m.profile_id !== prof(CAT)); });
    expect(await send(CAT, { action: "join_event", eventId: RUN })).toMatchObject({ status: 403, error: "club_membership_required" });
    expect(table("social.club_event_guests").map((g) => g.profile_id)).toEqual([prof(BEN)]);
    state.db!.tables["social.club_members"] = members;
    meanwhile(() => { state.db!.tables["social.club_events"][0].cancelled_at = at(20); });
    expect(await send(CAT, { action: "join_event", eventId: RUN })).toMatchObject({ status: 200, event: { cancelled: true, going: true } });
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
    const elsewhere = "e1000000-0000-4000-8000-000000000099";
    event(elsewhere, at(21), { club_id: "c1000000-0000-4000-8000-000000000009", created_by: prof(CAT) }); goes(CAT, elsewhere);
    await send(CAT, { action: "leave_club", clubId: CLUB });
    expect(await page(BEN)).toMatchObject([{ goingCount: 1 }]);
    expect(table("social.club_event_guests").filter((g) => g.profile_id === prof(CAT)).map((g) => g.event_id)).toEqual([elsewhere]);
    expect(table("social.club_events").find((e) => e.id === elsewhere)!.cancelled_at).toBeNull();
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
    expect(await send(DAN, { action: "cancel_event", eventId: RUN })).toMatchObject({ status: 403, error: "club_membership_required" });
    expect(await page(CAT)).toMatchObject([{ cancelled: false }]);
    expect(await send(ANN, { action: "cancel_event", eventId: RUN })).toMatchObject({ status: 200, event: { cancelled: true } });
  });

  it("happens to what a member planned when they leave the club", async () => {
    await send(BEN, { action: "leave_club", clubId: CLUB });
    expect(await page(CAT)).toMatchObject([{ cancelled: true, hostHandle: "ben", goingCount: 1 }]);
  });
});
