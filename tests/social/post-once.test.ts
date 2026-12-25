// The answer to "publish" can be lost after the post is saved. Sending the same draft again must not make a second post.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { extraJpeg } from "../helpers/synthetic-media";
import { createMockDb, idParam, req, seedAccount, type MockDb } from "./_harness";

const ANN = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222";
const ANN_PROFILE = "a1000000-0000-4000-8000-000000000001", BEN_PROFILE = "b1000000-0000-4000-8000-000000000001";
const REQUEST = "33333333-3333-4333-8333-333333333333", OTHER_REQUEST = "44444444-4444-4444-8444-444444444444";
const state = vi.hoisted(() => ({ db: null as MockDb | null, user: "", review: null as null | (() => Promise<void>), reviews: 0 }));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: async () => ({ userId: state.user, client: state.db!.userClient }),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => state.db!.adminClient }));
vi.mock("@/lib/social/moderation", async () => {
  const passed = async () => { state.reviews += 1; await state.review?.(); return { passed: true, spectrumScore: 80, domainOk: true, visualOk: true, reasonCodes: [] }; };
  return { ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")), moderateSocialText: passed, moderateSocialMedia: passed };
});

import { DELETE } from "@/app/api/social/posts/[id]/route";
import { POST } from "@/app/api/social/posts/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const URL_ = "http://localhost/api/social/posts";
const publish = async (over: Record<string, unknown> = {}) => {
  const res = await POST(req(URL_, "POST", { kind: "tip", caption: "Cook on Sunday", tribe: "sweet", requestId: REQUEST, ...over }));
  return { status: res.status, body: await res.json() as { post?: { id: string; caption: string; mediaUrl: string | null }; error?: string } };
};
const posts = () => state.db!.tables["social.posts"] as { id: string; status: string; author_profile_id: string; media_path?: string }[];

beforeEach(() => {
  resetRateLimits();
  state.user = ANN; state.review = null; state.reviews = 0;
  const db = state.db = createMockDb({ uniqueIdTables: ["social.posts"] });
  seedAccount(db, { userId: ANN, profileId: ANN_PROFILE, handle: "ann_eats", displayName: "Ann", birthDate: "1991-04-12" });
  seedAccount(db, { userId: BEN, profileId: BEN_PROFILE, handle: "ben_eats", displayName: "Ben", birthDate: "1990-06-18" });
});

describe("the same draft sent twice", () => {
  it("answers with the first post, without a second one and without a second review", async () => {
    const first = await publish(), reviews = state.reviews;
    const again = await publish();
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body.post).toEqual(first.body.post);
    expect(posts()).toHaveLength(1);
    expect(state.reviews).toBe(reviews);
  });

  it("keeps one post and one photo when both are being reviewed at once", async () => {
    const db = state.db!, files = [`${ANN_PROFILE}/one.jpg`, `${ANN_PROFILE}/two.jpg`];
    for (const f of files) db.storageFiles.set(f, Buffer.from(extraJpeg()).toString("base64"));
    let open = () => {};
    const gate = new Promise<void>((resolve) => { open = resolve; });
    state.review = () => gate;
    const both = files.map((mediaPath) => publish({ kind: "photo", mediaPath, mimeType: "image/jpeg" }));
    await vi.waitFor(() => expect(state.reviews).toBe(2));
    open();
    const [a, b] = await Promise.all(both);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.post!.id).toBe(b.body.post!.id);
    expect(posts()).toHaveLength(1);
    expect([...db.storageFiles.keys()]).toEqual([posts()[0].media_path]);
  });

  it("does not bring back a post that was taken down, and says so", async () => {
    const { id } = (await publish()).body.post!;
    expect((await DELETE(req(`${URL_}/${id}`, "DELETE"), idParam(id))).status).toBe(200);
    const again = await publish();
    expect([again.status, again.body.error]).toEqual([409, "post_removed"]);
    expect(posts().map((p) => p.status)).toEqual(["removed"]);
    posts()[0].status = "rejected";
    expect((await publish()).body.error).toBe("post_moderated");
  });
});

describe("the database saves the post and its answer is lost", () => {
  const path = `${ANN_PROFILE}/one.jpg`, photo = { kind: "photo", mediaPath: path, mimeType: "image/jpeg" };
  /** The row is saved, the answer is an error, and the first `unread` reads after it fail too. */
  const loseTheAnswer = (unread = 0) => {
    const db = state.db!; let lost = false, left = unread;
    db.storageFiles.set(path, Buffer.from(extraJpeg()).toString("base64"));
    db.setOnQuery(({ mode, key, payload }) => {
      if (key !== "social.posts") return;
      if (mode === "insert" && !lost) { lost = true; db.tables[key] = [...(db.tables[key] ?? []), { created_at: "2026-12-25T10:00:00Z", ...(payload as object) }]; return { data: null, error: { message: "fetch failed" } }; }
      if (mode === "select" && lost && left > 0) { left -= 1; return { data: null, error: { message: "fetch failed" } }; }
    });
    return db;
  };
  it.each([["with", REQUEST], ["without", undefined]])("answers with the post and keeps its photo, %s a request id", async (_, requestId) => {
    const db = loseTheAnswer(), { status, body } = await publish({ ...photo, requestId });
    expect(status).toBe(201); expect(posts()).toHaveLength(1); expect(body.post!.id).toBe(posts()[0].id); expect([...db.storageFiles.keys()]).toEqual([posts()[0].media_path]);
  });
  it("keeps the photo when nobody can say if the post is there, so that the next try gives a whole post", async () => {
    const db = loseTheAnswer(1); expect((await publish(photo)).status).toBe(503); expect([...db.storageFiles.keys()]).toEqual([posts()[0].media_path]);
    const again = await publish(photo); expect(again.status).toBe(201); expect(again.body.post!.id).toBe(posts()[0].id); expect(posts()).toHaveLength(1);
  });
  it.each([["removes", "the database says that the post was not saved", { code: "08006", message: "gone" }, 0], ["keeps", "the post can still arrive", { message: "fetch failed", code: "" }, 1]])("%s the photo when %s", async (_, __, error, files) => {
    const db = state.db!; db.storageFiles.set(path, Buffer.from(extraJpeg()).toString("base64"));
    db.setOnQuery(({ mode, key }) => { if (mode === "insert" && key === "social.posts") return { data: null, error }; });
    expect((await publish(photo)).status).toBe(503); expect(db.storageFiles.size).toBe(files);
  });
});

it("another draft, another account and a draft without an id each make their own post", async () => {
  const ids = [(await publish()).body.post!.id, (await publish({ requestId: OTHER_REQUEST })).body.post!.id];
  for (let i = 0; i < 2; i += 1) ids.push((await publish({ requestId: undefined })).body.post!.id);
  state.user = BEN;
  ids.push((await publish()).body.post!.id);
  expect(new Set(ids).size).toBe(5);
  expect(posts().map((p) => p.author_profile_id)).toEqual([...Array(4).fill(ANN_PROFILE), BEN_PROFILE]);
});

it("refuses an id that is not one, and leaves the draft free to be sent again after a failed save", async () => {
  expect((await publish({ requestId: "again" })).status).toBe(400);
  let fail = true;
  state.db!.setOnQuery(({ mode, key }) => {
    if (fail && mode === "insert" && key === "social.posts") return { data: null, error: { code: "08006", message: "gone" } };
  });
  expect((await publish()).status).toBe(503);
  fail = false;
  expect((await publish()).status).toBe(201);
  expect(posts()).toHaveLength(1);
});
