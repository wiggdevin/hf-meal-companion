// One club by its link: what anyone in Community may know, and for its members who is in it and what they post.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ClubMember, SocialClubView } from "@/lib/social/types";
import { createMockDb, req, seedAccount, seedPost, type MockDb, type Row, type SeedAccountOpts } from "./_harness";

const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "" }));
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.client }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));

import { GET } from "@/app/api/social/feed/route";
import { POST as ACT } from "@/app/api/social/profiles/[handle]/route";
import { listPostsBy } from "@/lib/server/social-lists";
import { resetRateLimits } from "@/lib/server/ratelimit";

const ANN = 1, BEN = 2, CAT = 3, DAN = 4, EVE = 5, FAY = 6;
const uid = (n: number) => `10000000-0000-4000-8000-00000000000${n}`, prof = (n: number) => `a1000000-0000-4000-8000-00000000000${n}`;
const id = (n: number) => `44000000-0000-4000-8000-${String(n).padStart(12, "0")}`, CLUB = "c1000000-0000-4000-8000-000000000001";
const table = (name: string) => (state.db!.tables[name] ??= []);
const add = (name: string, ...rows: Row[]) => { state.db!.tables[name] = [...table(name), ...rows]; };
const at = (day: number) => new Date(Date.UTC(2026, 11, day)).toISOString();
const person = (n: number, handle: string, over: Partial<SeedAccountOpts> = {}) =>
  seedAccount(state.db!, { userId: uid(n), profileId: prof(n), handle, displayName: handle.toUpperCase(), birthDate: "1990-06-18", ...over });
const join = (n: number, day: number, role = "member") => add("social.club_members", { club_id: CLUB, profile_id: prof(n), role, joined_at: at(day) });
type Page = { status: number; items: { id: string }[]; nextCursor: string | null; club?: SocialClubView; members?: ClubMember[]; error?: string };
async function open(user: number, query = "club=tempo-crew"): Promise<Page> {
  state.user = uid(user);
  const res = await GET(req(`http://localhost/api/social/feed?${query}`));
  return { status: res.status, ...await res.json() as Omit<Page, "status"> };
}
const numbers = (p: Page) => p.items.map((i) => Number(i.id.slice(-4)));

beforeEach(() => {
  resetRateLimits();
  state.db = createMockDb();
  person(ANN, "ann"); person(BEN, "ben"); person(CAT, "cat"); person(DAN, "dan");
  person(EVE, "eve", { socialOptedIn: false }); person(FAY, "fay");
  add("social.clubs", { id: CLUB, slug: "tempo-crew", name: "Tempo Crew", description: "Easy miles", focus: "running",
    creator_profile_id: prof(ANN), is_active: true, created_at: at(1), updated_at: at(1) });
  join(ANN, 1, "owner"); join(BEN, 2); join(CAT, 3); join(EVE, 4);
  // Posts 1 to 6 by the members in turn, 7 by someone else and 8 by a member who left Community.
  for (let n = 1; n <= 8; n += 1) {
    seedPost(state.db!, { id: id(n), author_profile_id: prof(n === 7 ? DAN : n === 8 ? EVE : [ANN, BEN, CAT][n % 3]), created_at: at(n + 1) });
  }
});

describe("GET /api/social/feed?club=", () => {
  it("shows a member who is in the club and what they post, newest first and page by page", async () => {
    const first = await open(BEN, "club=Tempo-Crew&limit=4");
    expect(first.club).toMatchObject({ slug: "tempo-crew", name: "Tempo Crew", memberCount: 3, joined: true });
    expect(first.members).toEqual([
      { publicProfileId: prof(ANN), handle: "ann", displayName: "ANN", role: "owner" },
      { publicProfileId: prof(CAT), handle: "cat", displayName: "CAT", role: "member" },
      { publicProfileId: prof(BEN), handle: "ben", displayName: "BEN", role: "member" },
    ]);
    expect(numbers(first)).toEqual([6, 5, 4, 3]);
    const second = await open(BEN, `club=tempo-crew&limit=4&cursor=${first.nextCursor}`);
    expect([numbers(second), second.nextCursor, second.club, second.members]).toEqual([[2, 1], null, undefined, undefined]);
  });

  it("shows someone who is not in it the club only, never its members or their posts", async () => {
    const page = await open(DAN);
    expect(page.club).toMatchObject({ name: "Tempo Crew", memberCount: 3, joined: false });
    expect([page.items, page.members, page.nextCursor]).toEqual([[], [], null]);
    const cursor = Buffer.from(`${at(30)}|${id(99)}`).toString("base64url");
    expect(await open(DAN, `club=tempo-crew&cursor=${cursor}`)).toEqual({ status: 200, items: [], nextCursor: null });
  });

  it("leaves out a block on either side, and posts that the viewer hid or reported", async () => {
    add("social.blocks", { blocker_profile_id: prof(CAT), blocked_profile_id: prof(BEN) });
    add("social.post_reactions", { post_id: id(4), viewer_profile_id: prof(BEN), kind: "not_interested" }, { post_id: id(1), viewer_profile_id: prof(BEN), kind: "report" });
    const page = await open(BEN);
    expect(page.members!.map((m) => m.handle)).toEqual(["ann", "ben"]);
    expect(page.club!.memberCount).toBe(2);
    expect(numbers(page)).toEqual([6, 3]);
  });

  it.each([[ANN, "ben"], [BEN, "ann"]])("takes a member out when they and the owner part with a block (%s blocks %s)", async (who, handle) => {
    add("social.challenges", { id: id(900), club_id: CLUB, title: "Ten runs", summary: "", metric_kind: "sessions", starts_on: "2026-12-01", ends_on: "2026-12-31", created_by: prof(ANN), is_active: true, created_at: at(1) });
    for (const n of [BEN, CAT]) add("social.challenge_participants", { challenge_id: id(900), profile_id: prof(n), joined_at: at(5) });
    state.user = uid(who);
    expect((await ACT(req(`http://localhost/api/social/profiles/${handle}`, "POST", { action: "block" }), { params: Promise.resolve({ handle }) })).status).toBe(200);
    // The club is closed to Ben now, so he could not leave it any more. Nobody in it sees him.
    expect((await open(BEN)).status).toBe(404);
    const page = await open(CAT);
    expect([page.members!.map((m) => m.handle), page.club!.memberCount, page.club!.challenges[0].participantCount]).toEqual([["ann", "cat"], 2, 1]);
    expect(numbers(page)).not.toContain(4);
    expect(table("social.challenge_participants").map((p) => p.profile_id)).toEqual([prof(CAT)]);
  });

  it("leaves two members of someone else's club where they are after a block", async () => {
    state.user = uid(BEN);
    await ACT(req("http://localhost/api/social/profiles/cat", "POST", { action: "block" }), { params: Promise.resolve({ handle: "cat" }) });
    expect(table("social.club_members")).toHaveLength(4);
    expect((await open(ANN)).members!.map((m) => m.handle)).toEqual(["ann", "cat", "ben"]);
  });

  it("names who started a challenge to members only", async () => {
    add("social.challenges", { id: id(900), club_id: CLUB, title: "Ten runs", summary: "", metric_kind: "sessions", starts_on: "2026-12-01", ends_on: "2026-12-31",
      created_by: prof(CAT), is_active: true, created_at: at(1) });
    expect((await open(BEN)).club!.challenges).toMatchObject([{ title: "Ten runs", createdByHandle: "cat" }]);
    expect((await open(DAN)).club!.challenges).toMatchObject([{ title: "Ten runs", createdByHandle: "" }]);
  });

  it("answers the same for a club that is closed, of a blocked person or of nobody", async () => {
    add("social.blocks", { blocker_profile_id: prof(ANN), blocked_profile_id: prof(DAN) });
    for (const [user, query] of [[DAN, "club=tempo-crew"], [BEN, "club=no-such-club"]] as const) {
      expect(await open(user, query)).toMatchObject({ status: 404, error: "club_not_found" });
    }
    table("social.clubs")[0].is_active = false;
    expect(await open(BEN)).toMatchObject({ status: 404, error: "club_not_found" });
  });

  it("reaches every post of more people than one read takes, also when many posts have the same time", async () => {
    // Two reads: the first people have 300 newer posts, the last person older ones. So the second read is ahead of the first.
    const many = Array.from({ length: 151 }, (_, n) => `b1000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
    for (const [n, profileId] of many.entries()) {
      seedAccount(state.db!, { userId: `b2000000-0000-4000-8000-${String(n).padStart(12, "0")}`, profileId, handle: `many_${n}`, displayName: "M", birthDate: "1990-06-18" });
    }
    const stamp = (n: number) => new Date(Date.UTC(2026, 10, 1) + Math.floor(n / 7) * 60_000).toISOString();
    for (let n = 0; n < 340; n += 1) seedPost(state.db!, { id: id(1000 + n), author_profile_id: many[n < 40 ? 150 : n % 150], created_at: stamp(n) });
    // The newest 200 of the first people are hidden, so the first read has nothing to show and the other 100 must still come before the last person's.
    for (let n = 140; n < 340; n += 1) add("social.post_reactions", { post_id: id(1000 + n), viewer_profile_id: prof(BEN), kind: "not_interested" });
    const got: string[] = [];
    for (let cursor: string | undefined, more = true; more;) {
      const page = await listPostsBy(state.db!.adminClient as never, prof(BEN), many, { cursor, limit: 45 });
      got.splice(got.length, 0, ...page.items.map((i) => i.id)); cursor = page.nextCursor ?? undefined; more = page.nextCursor !== null;
    }
    expect(got).toEqual(Array.from({ length: 140 }, (_, i) => id(1139 - i)));
  });

  it("reaches every post of a busy club, once", async () => {
    for (let n = 100; n < 560; n += 1) {
      seedPost(state.db!, { id: id(n), author_profile_id: prof(n % 2 ? ANN : CAT), created_at: new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString() });
    }
    const got: number[] = [];
    for (let cursor: string | null = ""; cursor !== null;) {
      const page: Page = await open(BEN, `club=tempo-crew&limit=50${cursor && `&cursor=${cursor}`}`);
      got.splice(got.length, 0, ...numbers(page)); cursor = page.nextCursor;
    }
    expect(got).toEqual([6, 5, 4, 3, 2, 1, ...Array.from({ length: 460 }, (_, i) => 559 - i)]);
  });
});
