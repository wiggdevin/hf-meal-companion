// GET /api/social/posts/[id] signs new media links for one post, behind the same checks as the lists.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, idParam, req, seedAccount, seedPost, type MockDb } from "./_harness";

const ANN = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222";
const ANN_PROFILE = "a1000000-0000-4000-8000-000000000001", BEN_PROFILE = "b1000000-0000-4000-8000-000000000001";
const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OLD = id(1);
const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "" }));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.userClient }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));

import { GET } from "@/app/api/social/posts/[id]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const read = async (postId = OLD) => {
  const res = await GET(req(`http://localhost/api/social/posts/${postId}`), idParam(postId));
  return { status: res.status, body: await res.json() as { error?: string; post?: { id: string; mediaUrl: string | null; mediaIsVideo?: boolean } } };
};
const row = (table: string, key: string, value: string) => state.db!.tables[table].find((r) => r[key] === value)!;

beforeEach(() => {
  resetRateLimits();
  state.user = BEN;
  const db = state.db = createMockDb();
  seedAccount(db, { userId: ANN, profileId: ANN_PROFILE, handle: "ann_eats", displayName: "Ann", birthDate: "1991-04-12" });
  seedAccount(db, { userId: BEN, profileId: BEN_PROFILE, handle: "ben_eats", displayName: "Ben", birthDate: "1990-06-18" });
  // The post asked for is older than the 50 newest videos of its author.
  for (let n = 1; n <= 60; n += 1) {
    seedPost(db, {
      id: id(n), author_profile_id: ANN_PROFILE, kind: "video", media_path: `${ANN_PROFILE}/${n}.mp4`, mime_type: "video/mp4",
      created_at: new Date(Date.parse("2026-12-01T00:00:00Z") + n * 1000).toISOString(),
    });
  }
});

describe("one post by its id", () => {
  it("has a new media link, however old the post is", async () => {
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(body.post!.id).toBe(OLD);
    expect(body.post!.mediaUrl).toContain(`${ANN_PROFILE}/1.mp4`);
  });

  it.each([
    ["the viewer blocked the author", () => state.db!.tables["social.blocks"].push({ blocker_profile_id: BEN_PROFILE, blocked_profile_id: ANN_PROFILE })],
    ["the author blocked the viewer", () => state.db!.tables["social.blocks"].push({ blocker_profile_id: ANN_PROFILE, blocked_profile_id: BEN_PROFILE })],
    ["the author left", () => { row("public.social_accounts", "user_id", ANN).social_opted_in = false; }],
    ["the author is suspended", () => { row("social.profiles", "public_profile_id", ANN_PROFILE).is_active = false; }],
    ["the post was withdrawn", () => { row("social.posts", "id", OLD).status = "removed"; }],
    ["the post waits for review", () => { row("social.posts", "id", OLD).status = "pending"; }],
  ])("is not found, and nothing is signed, when %s", async (_, change) => {
    change();
    const { status, body } = await read();
    expect([status, body.error]).toEqual([404, "post_not_found"]);
    expect(state.db!.signedMediaPaths).toEqual([]);
  });

  it("is refused to a viewer who left, and to an id that is not one", async () => {
    expect((await read("again")).status).toBe(400);
    row("public.social_accounts", "user_id", BEN).social_opted_in = false;
    expect((await read()).status).toBe(403);
    expect(state.db!.signedMediaPaths).toEqual([]);
  });
});

// Before new posts were checked, a tip, a recipe or a routine could be saved with a video.
it("says that the file of a post is a video, whatever the kind of the post", async () => {
  row("social.posts", "id", OLD).kind = "tip";
  expect((await read()).body.post!.mediaIsVideo).toBe(true);
  row("social.posts", "id", OLD).media_path = `${ANN_PROFILE}/1.jpg`;
  expect((await read()).body.post!.mediaIsVideo).toBeUndefined();
});
