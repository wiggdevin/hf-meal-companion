import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, idParam, req as request, seedAccount, seedPost, type MockDb } from "./_harness";

const uuid = (n: number) => "88888888-4444-4444-8444-121212121212".replace(/^\d+/, String(n).repeat(8));
const [REVIEWER, AUTHOR, MEMBER, P_REVIEWER, P_AUTHOR, P_MEMBER, POST, POST_2, CLUB] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(uuid);
const ctx = vi.hoisted(() => ({ db: null as MockDb | null, userId: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (orig) => ({ ...await orig<typeof import("@/lib/server/auth")>(),
  requireUser: vi.fn(async () => ({ userId: ctx.userId, client: ctx.db!.client, timeZone: "UTC" })) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ctx.db!.adminClient }));

import * as feedRoute from "@/app/api/social/feed/route";
import * as postRoute from "@/app/api/social/posts/[id]/route";
import * as profileRoute from "@/app/api/social/profile/route";
import * as reportsRoute from "@/app/api/social/reports/route";
import * as reviewRoute from "@/app/api/social/review/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import type { ReviewList } from "@/lib/social/types";

const req = (path: string, method?: string, body?: unknown) => request(`http://localhost${path}`, method, body);
const as = (userId: string) => { ctx.userId = userId; };
const report = async (targetKind: string, targetId: string, reason = "spam", detail?: string) =>
  expect((await reportsRoute.POST(req("/api/social/reports", "POST", { targetKind, targetId, reason, detail }))).status).toBeLessThan(300);
const list = async (show = "open"): Promise<ReviewList> => (await reviewRoute.GET(req(`/api/social/review?show=${show}`))).json();
const decide = async (targetKind: string, targetId: string, action: string, seen?: string) =>
  (await reviewRoute.POST(req("/api/social/review", "POST", { targetKind, targetId, action, seen }))).status;
const feed = async (): Promise<string[]> =>
  ((await (await feedRoute.GET(req("/api/social/feed?filter=for_you"))).json()) as { items: { id: string }[] }).items.map((p) => p.id);
const row = (table: string, id: string, key = "id") => ctx.db!.tables[`social.${table}`].find((r) => r[key] === id)!;

beforeEach(() => {
  resetRateLimits();
  vi.stubEnv("SOCIAL_REVIEWER_USER_IDS", ` ${REVIEWER} `);
  const db = ctx.db = createMockDb();
  seedAccount(db, { userId: REVIEWER, profileId: P_REVIEWER, handle: "rae" });
  seedAccount(db, { userId: AUTHOR, profileId: P_AUTHOR, handle: "ada" });
  seedAccount(db, { userId: MEMBER, profileId: P_MEMBER, handle: "mel" });
  seedPost(db, { id: POST, author_profile_id: P_AUTHOR, caption: "Buy my tea", tags: ["tea"],
    recipe_payload: { title: "Tea", ingredients: [{ name: "Laxative tea" }], steps: ["Drink ten cups"] } });
  seedPost(db, { id: POST_2, author_profile_id: P_REVIEWER, caption: "By the reviewer" });
  db.tables["social.clubs"] = [{ id: CLUB, slug: "ada-club", name: "Ada club", description: "Runs", focus: "running",
    creator_profile_id: P_AUTHOR, is_active: true, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" }];
  as(MEMBER);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("acting on Community reports", () => {
  it.each([["another account", REVIEWER], ["nobody", ""], ["a star", "*"]])("does not exist for a member when the list names %s", async (_, value) => {
    vi.stubEnv("SOCIAL_REVIEWER_USER_IDS", value);
    await report("post", POST);
    expect((await reviewRoute.GET(req("/api/social/review"))).status).toBe(404);
    expect(await decide("post", POST, "remove")).toBe(404);
    expect(row("posts", POST).status).toBe("published");
    expect(await (await profileRoute.GET(req("/api/social/profile"))).json()).not.toHaveProperty("reports");
  });

  it("shows what was reported and why, a child's safety first, and never who reported", async () => {
    await report("post", POST, "spam", "Sells tea");
    await report("club", CLUB, "minor_safety");
    as(AUTHOR); await report("post", POST_2);
    as(REVIEWER);
    const { items, total } = await list();
    expect(total).toBe(3);
    expect(items[0]).toMatchObject({ targetKind: "club", text: "Ada club\nRuns", up: true, person: { handle: "ada", you: false } });
    expect(items.find((i) => i.targetId === POST)).toMatchObject({ text: "Buy my tea\nAustin\nTea\nLaxative tea\nDrink ten cups\n#tea", reports: [{ reason: "Spam or scam", detail: "Sells tea" }] });
    const text = JSON.stringify(items);
    for (const hidden of [P_MEMBER, MEMBER, "mel", AUTHOR]) expect(text).not.toContain(hidden);
    expect(await (await profileRoute.GET(req("/api/social/profile"))).json()).toMatchObject({ reports: 3 });
  });

  describe("when the text is changed after the report", () => {
    const say = (caption: string) => Object.assign(row("posts", POST), { caption, city: null, tags: [], recipe_payload: null });
    const item = async (show?: string) => (await list(show)).items.find((i) => i.targetId === POST)!;
    const kept = () => ctx.db!.tables["social.report_texts"].map((t) => t.body);

    it("shows both texts, and each earlier one once", async () => {
      say("Buy my tea"); await report("post", POST);
      as(REVIEWER); expect(await item()).toMatchObject({ text: "Buy my tea", earlier: [] });
      await report("post", POST);
      say("Lovely tea");
      const at = (await item()).reports[0].at;
      expect(await item()).toMatchObject({ text: "Lovely tea", earlier: [{ text: "Buy my tea", at }] });
      // Someone else reports the new text, and it is changed once more.
      row("posts", POST).author_profile_id = P_MEMBER; as(AUTHOR); await new Promise((r) => setTimeout(r, 5)); await report("post", POST);
      row("posts", POST).author_profile_id = P_AUTHOR; as(REVIEWER);
      expect((await item()).earlier.map((e) => e.text)).toEqual(["Buy my tea"]);
      say("Tea");
      expect((await item()).earlier.map((e) => e.text)).toEqual(["Lovely tea", "Buy my tea"]);
      say("Buy my tea");
      expect((await item()).earlier.map((e) => e.text)).toEqual(["Lovely tea"]);
    });

    it("still shows what was reported after a take down, and forgets it when nothing was wrong", async () => {
      say("Buy my tea"); await report("post", POST); await report("club", CLUB); say("Lovely tea");
      as(REVIEWER);
      expect(await decide("post", POST, "remove")).toBe(200);
      expect(await item("closed")).toMatchObject({ text: "Lovely tea", earlier: [{ text: "Buy my tea" }] });
      expect(await decide("post", POST, "restore")).toBe(200);
      expect(await item("closed")).toMatchObject({ earlier: [] });
      expect(kept()).toEqual(["Ada club\nRuns"]);
      expect(await decide("club", CLUB, "keep")).toBe(200);
      expect(kept()).toEqual([]);
    });

    it("keeps the text of a report that came in after the screen was opened", async () => {
      say("Buy my tea"); await report("post", POST);
      as(REVIEWER); const { at } = (await item()).reports[0];
      say("Buy more tea"); await new Promise((r) => setTimeout(r, 5));
      row("posts", POST).author_profile_id = P_MEMBER; as(AUTHOR); await report("post", POST); row("posts", POST).author_profile_id = P_AUTHOR;
      as(REVIEWER); expect(await decide("post", POST, "keep", at)).toBe(200);
      expect(kept()).toEqual(["Buy more tea"]);
    });

    it("keeps the handle and the city of a person too", async () => {
      Object.assign(row("profiles", P_AUTHOR, "public_profile_id"), { handle: "official_nhs", display_name: "Ada", bio: "Doctor", city: "London" });
      await report("profile", P_AUTHOR, "impersonation");
      Object.assign(row("profiles", P_AUTHOR, "public_profile_id"), { handle: "ada_new", city: "Leeds" });
      as(REVIEWER);
      expect((await list()).items).toMatchObject([{ text: "@ada_new\nAda\nDoctor\nLeeds", earlier: [{ text: "@official_nhs\nAda\nDoctor\nLondon" }] }]);
      // Letting them back in does not say that nothing was wrong.
      for (const action of ["suspend", "readmit"]) expect(await decide("profile", P_AUTHOR, action)).toBe(200);
      expect(kept()).toHaveLength(1);
    });

    it("still knows who wrote a comment that went with its post", async () => {
      const [mine, theirs] = [POST.replace(/^7/, "a"), POST.replace(/^7/, "b")], comment = (id: string, author: string, body: string) =>
        ({ id, post_id: POST, author_profile_id: author, body, status: "published", created_at: "2026-12-01T00:00:00Z" });
      ctx.db!.tables["social.comments"] = [comment(mine, P_REVIEWER, "By the reviewer"), comment(theirs, P_AUTHOR, "You are fat")];
      await report("comment", mine, "harassment", "You wrote to me on Tuesday"); await report("comment", theirs, "harassment", "This hurts");
      ctx.db!.tables["social.comments"] = [];
      as(REVIEWER);
      const { items } = await list(), of = (id: string) => items.find((i) => i.targetId === id)!;
      expect(of(mine)).toMatchObject({ gone: true, person: { you: true }, reports: [{ detail: "" }] });
      expect(of(theirs)).toMatchObject({ gone: true, person: { handle: "ada", you: false }, earlier: [{ text: "You are fat" }], reports: [{ detail: "This hurts" }] });
      expect(await decide("comment", mine, "keep")).toBe(403);
      expect(await decide("comment", theirs, "remove")).toBe(404);
      expect(await decide("comment", theirs, "suspend")).toBe(200);
      expect(row("profiles", P_AUTHOR, "public_profile_id").is_active).toBe(false);
      expect((await list("closed")).items).toMatchObject([{ targetId: theirs, person: { handle: "ada", active: false }, earlier: [{ text: "You are fat" }] }]);
      expect(await decide("comment", theirs, "readmit")).toBe(200);
      expect(row("profiles", P_AUTHOR, "public_profile_id").is_active).toBe(true);
    });

    it("does not keep a message a second time", async () => {
      const id = POST.replace(/^7/, "c");
      ctx.db!.tables["social.conversation_members"] = [P_MEMBER, P_AUTHOR].map((profile_id) => ({ conversation_id: POST_2, profile_id }));
      ctx.db!.tables["social.messages"] = [{ id, conversation_id: POST_2, sender_profile_id: P_AUTHOR, body: "CANARY", created_at: "2026-12-01T00:00:00Z" }];
      await report("message", id, "harassment");
      expect(kept()).toEqual([]);
      as(REVIEWER); expect((await list()).items).toMatchObject([{ text: "CANARY", earlier: [] }]);
    });

    it("puts nothing back while the kept text cannot be deleted, and keeps it when the author took the post down", async () => {
      await report("post", POST); as(REVIEWER);
      expect(await decide("post", POST, "remove")).toBe(200);
      ctx.db!.failOps.add("delete:social.report_texts");
      expect(await decide("post", POST, "restore")).toBe(503);
      ctx.db!.failOps.clear();
      expect(row("posts", POST).status).toBe("rejected");
      row("posts", POST).status = "removed";
      expect(await decide("post", POST, "restore")).toBe(409);
      expect(kept()).toHaveLength(1);
    });

    it("shows it when the thing itself is gone, whatever the letters of its id", async () => {
      await report("club", CLUB.toUpperCase());
      ctx.db!.tables["social.clubs"] = [];
      as(REVIEWER);
      expect((await list()).items).toMatchObject([{ gone: true, text: "", earlier: [{ text: "Ada club\nRuns" }] }]);
    });

    it("takes the report when the text cannot be kept", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      ctx.db!.failOps.add("insert:social.report_texts");
      await report("post", POST);
      as(REVIEWER); expect(await item()).toMatchObject({ earlier: [], reports: [{ reason: "Spam or scam" }] });
      expect(log).toHaveBeenCalledWith("the text of a report was not kept", expect.anything());
      log.mockRestore();
    });

    it("leaves the report open when the kept text could not be deleted", async () => {
      await report("post", POST); as(REVIEWER);
      ctx.db!.failOps.add("delete:social.report_texts");
      expect(await decide("post", POST, "keep")).toBe(503);
      ctx.db!.failOps.clear();
      expect((await list()).total).toBe(1);
      expect(await decide("post", POST, "keep")).toBe(200);
    });
  });

  it("takes a post down for everyone, keeps a record, and can put it back", async () => {
    await report("post", POST);
    const post = ctx.db!.tables["social.posts"].find((p) => p.id === POST)!, changedAt = post.updated_at;
    as(AUTHOR); expect(await feed()).toContain(POST);
    as(REVIEWER); expect(await decide("post", POST, "remove")).toBe(200);
    expect((await list()).items).toEqual([]);
    expect(ctx.db!.tables["social.moderation_audit"].at(-1)).toMatchObject({ subject_type: "post", subject_id: POST, passed: false,
      policy_version: "review-1", reason_codes: ["review:remove", `of:${P_AUTHOR}`, `by:${REVIEWER}`, "reported:spam"] });
    expect((await list("closed")).items).toMatchObject([{ targetId: POST, up: false, gone: false, decided: { action: "remove" }, reports: [{ reason: "Spam or scam" }] }]);
    as(AUTHOR); expect(await feed()).not.toContain(POST);
    as(REVIEWER); expect(await decide("post", POST, "restore")).toBe(200);
    as(AUTHOR); expect(await feed()).toContain(POST);
    // The author changed nothing, so the date of the last change is as it was.
    expect(ctx.db!.tables["social.posts"].find((p) => p.id === POST)!.updated_at).toBe(changedAt);
  });

  it("closes the reports of a post that is fine", async () => {
    await report("post", POST);
    as(REVIEWER);
    expect(await decide("post", POST, "keep")).toBe(200);
    expect(row("posts", POST).status).toBe("published");
    expect(ctx.db!.tables["social.moderation_reports"]).toMatchObject([{ status: "dismissed" }]);
  });

  it("pauses an account, hides all of it, and lets it back in", async () => {
    await report("profile", P_AUTHOR, "harassment");
    as(REVIEWER);
    expect(await decide("profile", P_AUTHOR, "remove")).toBe(400);
    expect(await decide("profile", P_AUTHOR, "suspend")).toBe(200);
    expect(await feed()).not.toContain(POST);
    as(AUTHOR); expect((await feedRoute.GET(req("/api/social/feed"))).status).toBe(403);
    as(REVIEWER);
    expect((await list("closed")).items).toMatchObject([{ up: null, gone: false, person: { active: false } }]);
    expect(await decide("profile", P_AUTHOR, "readmit")).toBe(200);
    expect(await feed()).toContain(POST);
  });

  it("never brings back what its author took down", async () => {
    await report("post", POST);
    as(AUTHOR); expect((await postRoute.DELETE(req(`/api/social/posts/${POST}`, "DELETE"), idParam(POST))).status).toBe(200);
    as(REVIEWER);
    expect((await list()).items).toMatchObject([{ up: null, gone: true }]);
    expect(await decide("post", POST, "remove")).toBe(200); expect(await decide("post", POST, "restore")).toBe(409);
    expect(row("posts", POST).status).toBe("removed");
  });

  it("takes a club down and leaves the account of its creator alone", async () => {
    await report("club", CLUB);
    as(REVIEWER);
    expect(await decide("club", CLUB, "remove")).toBe(200);
    expect(row("clubs", CLUB).is_active).toBe(false);
    expect(row("profiles", P_AUTHOR, "public_profile_id").is_active).toBe(true);
    expect(ctx.db!.tables["social.moderation_audit"].at(-1)).toMatchObject({ subject_type: "profile", subject_id: P_AUTHOR,
      reason_codes: ["review:remove", `club:${CLUB}`, `by:${REVIEWER}`, "reported:spam"] });
  });

  it("refuses what nobody reported, and a decision about the reviewer", async () => {
    as(REVIEWER);
    expect(await decide("post", POST, "remove")).toBe(404);
    as(MEMBER); await report("post", POST_2, "harassment", "You wrote to me on Tuesday");
    as(REVIEWER);
    for (const id of [POST_2, POST_2.toUpperCase()]) expect(await decide("post", id, "keep")).toBe(403);
    // The words of a report can give away who wrote it.
    expect((await list()).items).toMatchObject([{ person: { you: true }, reports: [{ reason: "Harassment", detail: "" }] }]);
  });

  it("closes only the reports that were on the screen", async () => {
    await report("post", POST);
    as(REVIEWER);
    const [{ reports: [{ at }] }] = (await list()).items;
    await new Promise((r) => setTimeout(r, 5));
    as(AUTHOR); ctx.db!.tables["social.posts"][0].author_profile_id = P_MEMBER; await report("post", POST, "minor_safety");
    ctx.db!.tables["social.posts"][0].author_profile_id = P_AUTHOR; as(REVIEWER);
    expect(await decide("post", POST, "keep", at)).toBe(200);
    expect((await list()).items).toMatchObject([{ urgent: true, reports: [{ reason: "Minor safety" }] }]);
  });

  it("can undo a decision after the people who reported it are gone", async () => {
    await report("post", POST); await report("club", CLUB);
    as(REVIEWER);
    for (const [kind, id] of [["post", POST], ["club", CLUB]]) expect(await decide(kind, id, "remove")).toBe(200);
    ctx.db!.tables["social.moderation_reports"] = [];
    expect((await list("closed")).total).toBe(2);
    await new Promise((r) => setTimeout(r, 5)); // The newest decision counts, and the test is quicker than the clock.
    for (const [kind, id] of [["post", POST], ["club", CLUB]]) expect(await decide(kind, id, "restore")).toBe(200);
    expect(row("posts", POST).status).toBe("published"); expect(row("clubs", CLUB).is_active).toBe(true);
    expect((await list("closed")).items.map((i) => i.decided?.action)).toEqual(["restore", "restore"]);
  });

  it("leaves the report open when the record could not be saved", async () => {
    await report("post", POST);
    as(REVIEWER);
    ctx.db!.failOps.add("insert:social.moderation_audit");
    expect(await decide("post", POST, "remove")).toBe(503);
    ctx.db!.failOps.clear();
    expect((await list()).items).toMatchObject([{ up: false }]);
    // Hidden, and the report still waits: "it is fine" would leave it hidden.
    expect(await decide("post", POST, "keep")).toBe(409);
    expect(await decide("post", POST, "remove")).toBe(200);
    expect((await list()).total).toBe(0);
  });
});
