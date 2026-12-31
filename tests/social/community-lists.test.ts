// The member's own lists: saved, liked and hidden posts, and blocked accounts. Three made-up accounts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, idParam, req, seedAccount, seedPost, type MockDb } from "./_harness";

const ANN = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222", CAT = "33333333-3333-4333-8333-333333333333";
const ANN_P = "a1000000-0000-4000-8000-000000000001", BEN_P = "b1000000-0000-4000-8000-000000000001", CAT_P = "c1000000-0000-4000-8000-000000000001";
const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "" }));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.userClient }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));

import * as blocksRoute from "@/app/api/social/blocks/route";
import * as feedRoute from "@/app/api/social/feed/route";
import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const table = (name: string) => state.db!.tables[name];
/** `minute` orders the marks, and not the posts. */
const mark = (n: number, kind: string, minute: number, who = BEN_P) => table("social.post_reactions").push({
  post_id: id(n), viewer_profile_id: who, kind, reason: null, created_at: new Date(Date.UTC(2026, 11, 20, 0, minute)).toISOString(),
});
type Page = { items: { id: string }[]; nextCursor: string | null; error?: string };
const list = async (query: string): Promise<Page & { status: number }> => {
  const res = await feedRoute.GET(req(`http://localhost/api/social/feed?${query}`));
  return { status: res.status, ...(await res.json() as Page) };
};
const numbers = (p: Page) => p.items.map((x) => Number(x.id.slice(-12)));
const interact = (n: number, action: string) =>
  interactRoute.POST(req(`http://localhost/api/social/posts/${id(n)}/interact`, "POST", { action }), idParam(id(n)));

beforeEach(() => {
  resetRateLimits();
  state.user = BEN;
  const db = state.db = createMockDb();
  seedAccount(db, { userId: ANN, profileId: ANN_P, handle: "ann_eats", birthDate: "1991-04-12" });
  seedAccount(db, { userId: BEN, profileId: BEN_P, handle: "ben_eats", birthDate: "1990-06-18" });
  seedAccount(db, { userId: CAT, profileId: CAT_P, handle: "cat_eats", birthDate: "1990-06-18" });
  for (let n = 1; n <= 30; n += 1) {
    seedPost(db, { id: id(n), author_profile_id: n <= 25 ? ANN_P : CAT_P, created_at: new Date(Date.UTC(2026, 11, 1, n)).toISOString() });
  }
});

describe("GET /api/social/feed?list=", () => {
  it("keeps each list apart, newest mark first, and never another member's", async () => {
    mark(3, "save_recipe", 1); mark(9, "save_recipe", 3); mark(5, "save_recipe", 2);
    mark(7, "like", 1); mark(8, "not_interested", 1);
    mark(11, "save_recipe", 9, CAT_P);
    expect(numbers(await list("list=saved"))).toEqual([9, 5, 3]);
    expect(numbers(await list("list=liked"))).toEqual([7]);
    expect(numbers(await list("list=hidden"))).toEqual([8]);
    state.user = CAT;
    expect(numbers(await list("list=saved"))).toEqual([11]);
  });

  it("reads page after page, over posts that cannot be shown", async () => {
    for (let n = 1; n <= 30; n += 1) mark(n, "save_recipe", n);
    // 20 to 25 were taken down, and the author of 26 to 30 blocked the viewer.
    for (const p of table("social.posts")) if (/00(2[0-5])$/.test(String(p.id))) p.status = "removed";
    table("social.blocks").push({ blocker_profile_id: CAT_P, blocked_profile_id: BEN_P });
    const first = await list("list=saved&limit=8");
    expect(numbers(first)).toEqual([19, 18, 17, 16, 15, 14, 13, 12]);
    // The last post of the page loses its mark, and the next page still goes on from there.
    table("social.post_reactions").splice(table("social.post_reactions").findIndex((r) => r.post_id === id(12)), 1);
    const second = await list(`list=saved&limit=8&cursor=${first.nextCursor}`);
    expect(numbers(second)).toEqual([11, 10, 9, 8, 7, 6, 5, 4]);
    const third = await list(`list=saved&limit=8&cursor=${second.nextCursor}`);
    expect(numbers(third)).toEqual([3, 2, 1]);
    expect(third.nextCursor).toBeNull();
  });

  it("leaves out a post that the viewer reported", async () => {
    mark(3, "save_recipe", 1); mark(3, "report", 2); mark(4, "save_recipe", 3);
    expect(numbers(await list("list=saved"))).toEqual([4]);
  });

  it("keeps a hidden post in the hidden list only", async () => {
    mark(3, "save_recipe", 1); mark(3, "like", 1); mark(3, "not_interested", 2); mark(4, "save_recipe", 3);
    expect(numbers(await list("list=saved"))).toEqual([4]);
    expect(numbers(await list("list=liked"))).toEqual([]);
    expect(numbers(await list("list=hidden"))).toEqual([3]);
  });

  it("refuses a list or a cursor that is not one", async () => {
    expect((await list("list=reported")).status).toBe(400);
    expect((await list("list=toString")).status).toBe(400);
    const cursor = (text: string) => Buffer.from(text).toString("base64url");
    for (const bad of ["abc", cursor(`2026-12-20Tgarbage|${id(1)}`), cursor("2026-12-20T00:00:00Z|zzz")]) {
      expect((await list(`list=saved&cursor=${bad}`)).status).toBe(400);
    }
  });
});

it("hides a post, lists it, and shows it again in the feed", async () => {
  expect((await interact(30, "not_interested")).status).toBe(200);
  expect(numbers(await list("limit=50"))).not.toContain(30);
  expect(numbers(await list("list=hidden"))).toEqual([30]);
  state.user = ANN;
  expect((await interact(30, "interested")).status).toBe(200);
  state.user = BEN;
  expect(numbers(await list("list=hidden"))).toEqual([30]);
  expect((await interact(30, "interested")).status).toBe(200);
  expect(numbers(await list("list=hidden"))).toEqual([]);
  expect(numbers(await list("limit=50"))).toContain(30);
});

it("takes back what a hide told the ranking, for this member only", async () => {
  const counted = () => table("social.feed_events").filter((e) => e.event_type === "not_interested").map((e) => e.viewer_profile_id);
  state.user = ANN;
  await interact(1, "not_interested");
  await interact(30, "not_interested");
  state.user = BEN;
  for (let round = 0; round < 3; round += 1) { await interact(30, "not_interested"); await interact(30, "interested"); }
  expect(counted()).toEqual([ANN_P, ANN_P]);
});

describe("/api/social/blocks", () => {
  const block = (by: string, who: string, day: number) =>
    table("social.blocks").push({ blocker_profile_id: by, blocked_profile_id: who, created_at: `2026-12-0${day}T00:00:00Z` });
  const people = async () => (await (await blocksRoute.GET(req("http://localhost/api/social/blocks"))).json() as { people: unknown[] }).people;
  const unblock = (who: string) => blocksRoute.DELETE(req(`http://localhost/api/social/blocks?profileId=${who}`, "DELETE"));

  it("lists only the people this member blocked, with no name for one who left", async () => {
    block(BEN_P, ANN_P, 1); block(BEN_P, CAT_P, 2); block(ANN_P, BEN_P, 3);
    table("public.social_accounts").find((r) => r.user_id === CAT)!.social_opted_in = false;
    expect(await people()).toEqual([
      { publicProfileId: CAT_P, handle: null, displayName: null }, { publicProfileId: ANN_P, handle: "ann_eats", displayName: "ann_eats" },
    ]);
    state.user = ANN;
    expect(await people()).toEqual([{ publicProfileId: BEN_P, handle: "ben_eats", displayName: "ben_eats" }]);
    state.user = CAT;
    expect((await blocksRoute.GET(req("http://localhost/api/social/blocks"))).status).toBe(403);
  });

  it("takes back the member's own block, and never the one from the other side", async () => {
    block(BEN_P, ANN_P, 1); block(ANN_P, BEN_P, 2);
    expect((await unblock(ANN_P)).status).toBe(200);
    expect(table("social.blocks")).toEqual([expect.objectContaining({ blocker_profile_id: ANN_P })]);
    expect(numbers(await list("limit=50")).filter((n) => n <= 25)).toEqual([]);
    expect((await unblock("*")).status).toBe(400);
  });
});
