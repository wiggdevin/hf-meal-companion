// One person's posts, the search for people, and follow or block without a post at hand. Made-up accounts only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, handleParam, req, seedAccount, seedPost, type MockDb } from "./_harness";

const uid = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const prof = (n: number) => `a${n}000000-0000-4000-8000-000000000001`;
const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ANN = 1, BEN = 2, CAT = 3, ANNA = 4, KID = 5, GONE = 6;
const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "" }));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.userClient }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));

import * as feedRoute from "@/app/api/social/feed/route";
import * as profilesRoute from "@/app/api/social/profiles/route";
import * as personRoute from "@/app/api/social/profiles/[handle]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const table = (name: string) => state.db!.tables[name];
type Person = { handle: string; isFollowing?: boolean; followerCount: number };
type Page = { items: { id: string }[]; nextCursor: string | null; person?: Person };
const page = async (query: string): Promise<Page & { status: number }> => {
  const res = await feedRoute.GET(req(`http://localhost/api/social/feed?${query}`));
  return { status: res.status, ...(await res.json() as Page) };
};
const numbers = (p: Page) => p.items.map((x) => Number(x.id.slice(-12)));
const search = async (q: string) => {
  const res = await profilesRoute.GET(req(`http://localhost/api/social/profiles?q=${encodeURIComponent(q)}`));
  return { status: res.status, ...(await res.json() as { people: Person[]; more: boolean }) };
};
const find = async (q: string) => (await search(q)).people.map((p) => p.handle);
/** More accounts than one page of the search holds. */
const crowd = (count: number, handle: (n: number) => string, displayName: string, more = {}) => {
  for (let n = 100; n < 100 + count; n += 1) {
    seedAccount(state.db!, { userId: `90000000-0000-4000-8000-000000000${n}`, profileId: `90000000-0000-4000-9000-000000000${n}`, handle: handle(n), displayName, birthDate: "1991-04-12", ...more });
  }
};
/** Fails the reads of one table, from the given one on. */
const failRead = (key: string, nth: number) => {
  let seen = 0;
  state.db!.setOnQuery((query) => query.mode === "select" && query.key === key && (seen += 1) >= nth ? { data: null, error: { message: "down" } } : undefined);
};
const act = (handle: string, action: string) =>
  personRoute.POST(req(`http://localhost/api/social/profiles/${handle}`, "POST", { action }), handleParam(handle));
const block = (by: number, who: number) => table("social.blocks").push({ blocker_profile_id: prof(by), blocked_profile_id: prof(who) });

beforeEach(() => {
  resetRateLimits();
  state.user = uid(BEN);
  const db = state.db = createMockDb();
  const person = (n: number, handle: string, displayName: string, more = {}) =>
    seedAccount(db, { userId: uid(n), profileId: prof(n), handle, displayName, birthDate: "1991-04-12", ...more });
  person(ANN, "ann_eats", "Ann Lee");
  person(BEN, "ben_eats", "Ben");
  person(CAT, "cat_100", "Joanna % Cole");
  person(ANNA, "anna", "Someone");
  person(KID, "anny_kid", "Ann Young", { isAdult: false });
  person(GONE, "ann_gone", "Ann Gone", { socialOptedIn: false });
  for (let n = 1; n <= 12; n += 1) {
    seedPost(db, { id: id(n), author_profile_id: prof(n <= 9 ? ANN : CAT), created_at: new Date(Date.UTC(2026, 11, 1, n)).toISOString() });
  }
});

describe("GET /api/social/feed?author=", () => {
  it("gives one person's published posts page by page, and says who it is once", async () => {
    table("social.posts").find((p) => p.id === id(8))!.status = "removed";
    table("social.post_reactions").push({ post_id: id(7), viewer_profile_id: prof(BEN), kind: "not_interested" },
      { post_id: id(6), viewer_profile_id: prof(BEN), kind: "report" }, { post_id: id(5), viewer_profile_id: prof(CAT), kind: "report" });
    const first = await page("author=ann_eats&limit=4");
    expect(numbers(first)).toEqual([9, 5, 4, 3]);
    expect(first.person).toMatchObject({ handle: "ann_eats", isFollowing: false });
    const second = await page(`author=ann_eats&limit=4&cursor=${first.nextCursor}`);
    expect(numbers(second)).toEqual([2, 1]);
    expect(second.nextCursor).toBeNull();
    expect(second.person).toBeUndefined();
  });

  it("loses and repeats no post when many are from the same moment", async () => {
    for (const p of table("social.posts")) p.created_at = "2026-12-01T00:00:00.000Z";
    const got: number[] = [];
    for (let cursor: string | null = ""; cursor !== null;) {
      const next: Page = await page(`author=ann_eats&limit=2${cursor && `&cursor=${cursor}`}`);
      got.push(...numbers(next)); cursor = next.nextCursor;
    }
    expect(got).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1]);
  });

  it("says that it could not look, not that the person is gone", async () => {
    table("social.follows").push({ follower_profile_id: prof(CAT), following_profile_id: prof(ANN) });
    failRead("public.social_accounts", 3);
    expect((await page("author=ann_eats")).status).toBe(503);
  });

  it("shows a member their own posts", async () => {
    state.user = uid(CAT);
    const own = await page("author=cat_100");
    expect(numbers(own)).toEqual([12, 11, 10]);
    expect(own.person?.handle).toBe("cat_100");
  });

  it("answers the same for a block on either side, a member who left, a minor and nobody", async () => {
    block(CAT, BEN); block(BEN, ANNA);
    for (const handle of ["cat_100", "anna", "ann_gone", "anny_kid", "nobody_here", "x"]) {
      const res = await page(`author=${handle}`);
      expect([handle, res.status, JSON.stringify(res).includes("profile_not_found")]).toEqual([handle, 404, true]);
    }
  });
});

describe("GET /api/social/profiles", () => {
  it("finds members by handle or name, the closest handle first", async () => {
    expect(await find("ann")).toEqual(["ann_eats", "anna", "cat_100"]);
    expect(await find("@ANNA")).toEqual(["anna", "cat_100"]);
    expect(await find("cole")).toEqual(["cat_100"]);
  });

  it("reads % and _ as letters, not as wildcards", async () => {
    expect(await find("%")).toEqual(["cat_100"]);
    expect(await find("ann_")).toEqual(["ann_eats"]);
    expect(await find("a,b)")).toEqual([]);
    expect(await find("*")).toEqual([]);
    expect(await find("a*n")).toEqual([]);
    expect(await find("\\")).toEqual([]);
    table("social.profiles").find((p) => p.public_profile_id === prof(CAT))!.display_name = "J*anna \\o/";
    expect(await find("j*a")).toEqual(["cat_100"]);
    expect(await find("\\o")).toEqual(["cat_100"]);
  });

  it("finds a person behind more than a page of people who left", async () => {
    crowd(105, (n) => `aaa_${n}`, "Zoe Hill", { socialOptedIn: false });
    seedAccount(state.db!, { userId: uid(7), profileId: prof(7), handle: "zz_top", displayName: "Zoe Hill", birthDate: "1991-04-12" });
    expect(await search("zoe hi")).toMatchObject({ people: [{ handle: "zz_top" }], more: false });
  });

  it("puts an exact name before handles that only start with it, and says when there are more", async () => {
    crowd(25, (n) => `sam_${n}`, "Someone");
    seedAccount(state.db!, { userId: uid(7), profileId: prof(7), handle: "zed_200", displayName: "Sam", birthDate: "1991-04-12" });
    const res = await search("sam");
    expect(res.people).toHaveLength(20);
    expect(res.people.slice(0, 3).map((p) => p.handle)).toEqual(["zed_200", "sam_100", "sam_101"]);
    expect(res.more).toBe(true);
  });

  it("lists the followed people by handle, 200 at most, and says when there are more", async () => {
    crowd(205, (n) => `fan_${n}`, "Someone");
    for (const p of table("social.profiles")) if (String(p.handle).startsWith("fan_")) table("social.follows").push({ follower_profile_id: prof(BEN), following_profile_id: p.public_profile_id });
    const res = await search("");
    expect([res.people.length, res.people[0].handle, res.people[199].handle, res.more]).toEqual([200, "fan_100", "fan_299", true]);
  });

  it("does not read the followers of the people it finds", async () => {
    const reads: string[] = [];
    state.db!.setOnQuery(({ mode, key }) => { if (mode === "select") reads.push(key); return undefined; });
    await find("ann");
    expect(reads.filter((key) => key === "social.follows")).toHaveLength(1);
    expect(reads.length).toBeLessThan(13);
  });

  it("says that it could not look, not that nobody is there", async () => {
    failRead("public.social_accounts", 2);
    expect((await search("ann")).status).toBe(503);
  });

  it("leaves out the viewer and a block on either side", async () => {
    expect(await find("ben")).toEqual([]);
    block(ANN, BEN); block(BEN, ANNA);
    expect(await find("ann")).toEqual(["cat_100"]);
  });

  it("lists the people the viewer follows when nothing is typed", async () => {
    expect(await find("")).toEqual([]);
    table("social.follows").push({ follower_profile_id: prof(BEN), following_profile_id: prof(CAT) },
      { follower_profile_id: prof(BEN), following_profile_id: prof(GONE) }, { follower_profile_id: prof(CAT), following_profile_id: prof(ANN) });
    expect(await find("")).toEqual(["cat_100"]);
  });
});

describe("POST /api/social/profiles/[handle]", () => {
  it("follows and unfollows a person who never posted", async () => {
    expect((await act("anna", "follow")).status).toBe(200);
    expect((await act("anna", "follow")).status).toBe(200);
    expect(table("social.follows")).toEqual([expect.objectContaining({ follower_profile_id: prof(BEN), following_profile_id: prof(ANNA) })]);
    expect((await page("author=anna")).person).toMatchObject({ isFollowing: true, followerCount: 1 });
    expect((await act("anna", "unfollow")).status).toBe(200);
    expect(table("social.follows")).toEqual([]);
  });

  it("blocks a person and ends the follows of both sides, and no one else's", async () => {
    table("social.follows").push({ follower_profile_id: prof(BEN), following_profile_id: prof(ANN) },
      { follower_profile_id: prof(ANN), following_profile_id: prof(BEN) }, { follower_profile_id: prof(CAT), following_profile_id: prof(ANN) });
    expect((await act("ann_eats", "block")).status).toBe(200);
    expect(table("social.follows")).toEqual([{ follower_profile_id: prof(CAT), following_profile_id: prof(ANN) }]);
    expect((await page("author=ann_eats")).status).toBe(404);
    expect((await act("ann_eats", "follow")).status).toBe(404);
    // The first answer can get lost, so blocking again is fine. Someone who blocked the viewer stays out of reach.
    expect((await act("ann_eats", "block")).status).toBe(200);
    expect(table("social.blocks")).toHaveLength(1);
    block(ANNA, BEN);
    expect((await act("anna", "block")).status).toBe(404);
  });

  it("stops a flood of searches and of actions", async () => {
    const last = async (send: () => Promise<{ status: number }>) => { let status = 0; for (let n = 0; n < 61; n += 1) status = (await send()).status; return status; };
    expect(await last(() => search("zed"))).toBe(429);
    expect(await last(() => act("anna", "follow"))).toBe(429);
  });

  it("refuses the member's own profile, someone who is not there and an unknown action", async () => {
    expect((await act("ben_eats", "follow")).status).toBe(400);
    expect((await act("ben_eats", "block")).status).toBe(400);
    expect((await act("ann_gone", "follow")).status).toBe(404);
    expect((await act("ann_eats", "delete")).status).toBe(400);
    expect(table("social.follows")).toEqual([]);
    expect(table("social.blocks")).toEqual([]);
  });
});
