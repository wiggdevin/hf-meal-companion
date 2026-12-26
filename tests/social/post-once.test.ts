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
const posts = () => state.db!.tables["social.posts"] as { id: string; status: string; author_profile_id: string; media_path?: string; poster_path?: string }[];
/** Puts a photo in the private storage, as the phone does before each press. */
const upload = (...paths: string[]) => { for (const path of paths) state.db!.storageFiles.set(path, Buffer.from(extraJpeg()).toString("base64")); };
const stored = () => [...state.db!.storageFiles.keys()];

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
    const files = [`${ANN_PROFILE}/one.jpg`, `${ANN_PROFILE}/two.jpg`], cover = (path: string) => path.replace(".jpg", "-cover.jpg");
    for (const f of files) upload(f, cover(f));
    let open = () => {};
    const gate = new Promise<void>((resolve) => { open = resolve; });
    state.review = () => gate;
    const both = files.map((mediaPath) => publish({ kind: "photo", mediaPath, posterPath: cover(mediaPath), mimeType: "image/jpeg" }));
    await vi.waitFor(() => expect(state.reviews).toBe(2));
    open();
    const [a, b] = await Promise.all(both);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.post!.id).toBe(b.body.post!.id);
    expect(posts()).toHaveLength(1);
    expect(new Set(stored())).toEqual(new Set([posts()[0].media_path, posts()[0].poster_path]));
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

describe("the photo that the second press uploads again", () => {
  const photo = (name: string) => ({ kind: "photo", mediaPath: `${ANN_PROFILE}/${name}.jpg`, mimeType: "image/jpeg" });
  const press = (name: string, over: Record<string, unknown> = {}) => { upload(photo(name).mediaPath); return publish({ ...photo(name), ...over }); };

  it("goes away, and the post keeps its own", async () => {
    const first = await press("one"), own = posts()[0].media_path;
    upload(`${ANN_PROFILE}/cover.jpg`);
    const again = await press("two", { posterPath: `${ANN_PROFILE}/cover.jpg` });
    expect([again.status, again.body.post!.id]).toEqual([201, first.body.post!.id]);
    expect(stored()).toEqual([own]);
  });

  it("goes away too when the post was taken down in the meantime", async () => {
    await press("one");
    posts()[0].status = "removed";
    expect((await press("two")).body.error).toBe("post_removed");
    expect(stored()).toEqual([posts()[0].media_path]);
  });

  it("goes away when the first press was saved and taken down during the review of the second", async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => { open = resolve; });
    state.review = () => gate;
    const second = press("two");
    await vi.waitFor(() => expect(state.reviews).toBe(1));
    state.review = null;
    await press("one");
    posts()[0].status = "removed";
    open();
    expect((await second).body.error).toBe("post_removed");
    expect(stored()).toEqual([posts()[0].media_path]);
  });

  it("stays when a post or the profile picture uses it, or when nobody can tell", async () => {
    await press("one");
    const db = state.db!, [mine, face, other] = [posts()[0].media_path!, `${ANN_PROFILE}/face.jpg`, `${ANN_PROFILE}/other.jpg`];
    upload(face, other);
    db.tables["social.profiles"].find((p) => p.public_profile_id === ANN_PROFILE)!.avatar_path = face;
    expect((await publish({ ...photo("one"), mediaPath: mine, posterPath: face })).status).toBe(201);
    db.setOnQuery(({ mode, key, filters }) => { if (mode === "select" && key === "social.posts" && filters.some((f) => f.kind === "in")) return { data: null, error: { message: "gone" } }; });
    expect((await publish({ ...photo("one"), mediaPath: other })).status).toBe(201);
    expect(stored()).toEqual([mine, face, other]);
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
