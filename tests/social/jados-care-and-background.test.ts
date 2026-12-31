import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, req, type MockDb } from "./_harness";

const MINOR_USER = "10000000-0000-4000-8000-000000000201";
const OTHER_USER = "20000000-0000-4000-8000-000000000202";
const MINOR_PROF = "11000000-0000-4000-8000-000000000201";
const OTHER_ENTRY = "33000000-0000-4000-8000-000000000203";

const state = vi.hoisted(() => ({
  activeUser: "",
  authError: null as null | "unauth" | "mismatch",
  db: null as MockDb | null,
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (state.authError === "unauth") throw new actual.HttpError(401, "unauthorized", "Sign in required.");
      if (state.authError === "mismatch") throw new actual.HttpError(409, "account_mismatch", "Mismatch.");
      return { userId: state.activeUser, client: state.db!.client };
    }),
  };
});
vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn(() => state.db!.client) }));

import * as careAccoladesRoute from "@/app/api/care/accolades/route";
import * as careAccoladesSeenRoute from "@/app/api/care/accolades/seen/route";
import * as mediaSweepRoute from "@/app/api/jobs/media-sweep/route";
import * as mediaThumbnailRoute from "@/app/api/media/thumbnail/route";
import { deleteAccount } from "@/lib/server/account-delete";
import { recomputeFlexChips } from "@/lib/server/flex-chips";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { hydrateProfiles } from "@/lib/server/social-store";

function sweepNow() {
  vi.stubEnv("CRON_SECRET", "sweep-secret");
  return mediaSweepRoute.POST(new Request("https://app.test/api/jobs/media-sweep", {
    method: "POST", headers: { authorization: "Bearer sweep-secret" },
  }));
}

describe("Care accolades, private media isolation, and background lifecycle boundaries", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb({ unorderedRotate: true });
    state.activeUser = MINOR_USER;
    state.authError = null;
    state.db.tables["public.user_settings"].push({ user_id: MINOR_USER, time_zone: "UTC", birth_year: 2011 });
    state.db.tables["public.user_dietary_profiles"].push({ user_id: MINOR_USER, profile_id: "minor_under_18", source: "self" });
    state.db.tables["public.care_accolades"].push({
      user_id: MINOR_USER, key: "first-meal", version: 1, earned_at: "2026-12-12T10:00:00Z", evidence: {}, seen_at: null,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("denies unauthenticated (401) and cross-account mismatch (409) on care accolades and hides another account's media thumbnail", async () => {
    state.authError = "unauth";
    expect((await careAccoladesRoute.GET(req("http://localhost/api/care/accolades"))).status).toBe(401);
    expect((await careAccoladesSeenRoute.POST(req("http://localhost/api/care/accolades/seen", "POST", { keys: ["first-meal"] }))).status).toBe(401);

    state.authError = "mismatch";
    expect((await careAccoladesRoute.GET(req("http://localhost/api/care/accolades"))).status).toBe(409);

    state.authError = null;
    state.db!.tables["public.media_objects"].push({
      path: `media/${OTHER_USER}/11111111-1111-4111-8111-111111111111.jpg`,
      user_id: OTHER_USER, entry_id: OTHER_ENTRY, kind: "image", deleted_at: null, created_at: "2026-12-12T10:00:00Z",
    });
    const thumbRes = await mediaThumbnailRoute.GET(req(`http://localhost/api/media/thumbnail?entry=${OTHER_ENTRY}`));
    expect(thumbRes.status).toBe(200);
    expect(await thumbRes.json()).toEqual({ url: null });
  });

  it.fails("JF-009a: GET /api/care/accolades must deny 403 for minor_under_18 / missing affirmation / opted-out accounts under 07a", async () => {
    expect((await careAccoladesRoute.GET(req("http://localhost/api/care/accolades"))).status).toBe(403);
  });

  it.fails("JF-009b: POST /api/care/accolades/seen must deny 403 for minor_under_18 / missing affirmation / opted-out accounts under 07a", async () => {
    expect((await careAccoladesSeenRoute.POST(req("http://localhost/api/care/accolades/seen", "POST", { keys: ["first-meal"] }))).status).toBe(403);
  });

  it("JF-010a: deleteAccount removes social-media/<publicProfileId> alongside private media/<userId>", async () => {
    const privatePath = `${MINOR_USER}/plate.jpg`;
    const socialPath = `${MINOR_PROF}/community-photo.jpg`;
    state.db!.buckets["media"].add(privatePath);
    state.db!.buckets["social-media"].add(socialPath);
    state.db!.tables["social.profiles"].push({ public_profile_id: MINOR_PROF, user_id: MINOR_USER, handle: "del_user", display_name: "Del", is_adult: true, is_active: true });

    await deleteAccount(state.db!.client as never, MINOR_USER);
    expect(state.db!.buckets["media"].has(privatePath)).toBe(false);
    expect(state.db!.buckets["social-media"].has(socialPath)).toBe(false);
  });

  it("JF-010a: deleteAccount stops with 503 storage_unavailable before delete_account RPC when social-media removal fails", async () => {
    const socialPath = `${MINOR_PROF}/community-photo.jpg`;
    state.db!.buckets["social-media"].add(socialPath);
    state.db!.failRemoveBuckets.add("social-media");
    state.db!.tables["social.profiles"].push({ public_profile_id: MINOR_PROF, user_id: MINOR_USER, handle: "del_user", display_name: "Del", is_adult: true, is_active: true });

    await expect(deleteAccount(state.db!.client as never, MINOR_USER)).rejects.toMatchObject({ status: 503, code: "storage_unavailable" });
    expect(state.db!.rpcCalls).not.toContain("delete_account");
    expect(state.db!.buckets["social-media"].has(socialPath)).toBe(true);
  });

  it("JF-010a: media-sweep removes abandoned/orphaned social-media objects, keeps live media, and counts failures", async () => {
    const activeProf = "22000000-0000-4000-8000-000000000202";
    const deletedProf = "99000000-0000-4000-8000-000000000209";
    const [liveAvatar, livePost, freshDraft, staleDraft, deletedFile] = [
      `${activeProf}/avatar.jpg`, `${activeProf}/post-live.jpg`, `${activeProf}/fresh-upload.jpg`,
      `${activeProf}/abandoned-upload.jpg`, `${deletedProf}/leftover.jpg`,
    ];
    state.db!.tables["social.profiles"].push({ public_profile_id: activeProf, user_id: OTHER_USER, handle: "active_user", display_name: "Active", avatar_path: liveAvatar, is_adult: true, is_active: true });
    state.db!.tables["social.posts"].push({ id: "post-live", author_profile_id: activeProf, media_path: livePost, poster_path: null, status: "published" });

    for (const p of [liveAvatar, livePost, freshDraft, staleDraft, deletedFile]) state.db!.buckets["social-media"].add(p);
    state.db!.bucketCreatedAt.set(`social-media:${freshDraft}`, "2026-12-12T17:30:00.000Z");
    state.db!.bucketCreatedAt.set(`social-media:${staleDraft}`, "2026-12-10T00:00:00.000Z");
    state.db!.bucketCreatedAt.set(`social-media:${deletedFile}`, "2026-12-10T17:50:00.000Z");

    const res = await sweepNow();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ swept: 2, failed: 0 });
    expect([liveAvatar, livePost, freshDraft].every((p) => state.db!.buckets["social-media"].has(p))).toBe(true);
    expect(state.db!.buckets["social-media"].has(staleDraft)).toBe(false);
    expect(state.db!.buckets["social-media"].has(deletedFile)).toBe(false);

    const failingOrphan = `${deletedProf}/stuck.jpg`;
    state.db!.buckets["social-media"].add(failingOrphan);
    state.db!.failRemoveBuckets.add("social-media");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failRes = await sweepNow();
      expect(failRes.status).toBe(200);
      expect(await failRes.json()).toEqual({ swept: 0, failed: 1, incomplete: true });
      expect(state.db!.buckets["social-media"].has(failingOrphan)).toBe(true);
    } finally {
      errSpy.mockRestore();
    }
  });

  it("JF-010a: media-sweep keeps the media of posts of every status, past the first page of posts", async () => {
    state.db!.tables["social.profiles"].push({ public_profile_id: MINOR_PROF, user_id: OTHER_USER, avatar_path: null });
    const bucket = state.db!.buckets["social-media"];
    const held: string[] = [];
    for (let i = 0; i < 1500; i += 1) {
      state.db!.tables["social.posts"].push({ id: `post-${i}`, author_profile_id: MINOR_PROF, poster_path: null, status: "published", media_path: `${MINOR_PROF}/post-${i}.jpg` });
    }
    for (const status of ["removed", "rejected", "pending_review"]) {
      held.push(`${MINOR_PROF}/${status}.jpg`, `${MINOR_PROF}/${status}-poster.jpg`);
      state.db!.tables["social.posts"].push({ id: `post-${status}`, author_profile_id: MINOR_PROF, status, media_path: `${MINOR_PROF}/${status}.jpg`, poster_path: `${MINOR_PROF}/${status}-poster.jpg` });
    }
    held.push(`${MINOR_PROF}/post-0.jpg`, `${MINOR_PROF}/post-999.jpg`, `${MINOR_PROF}/post-1499.jpg`);
    for (const path of held) bucket.add(path);
    bucket.add(`${MINOR_PROF}/orphan.jpg`);

    expect(await (await sweepNow()).json()).toEqual({ swept: 1, failed: 0 });
    expect([...bucket].sort()).toEqual([...held].sort());
  });

  it("JF-010a: media-sweep keeps a fresh file in a folder with no profile row, and clears it after 24 hours", async () => {
    state.db!.tables["social.profiles"].push({ public_profile_id: MINOR_PROF, user_id: OTHER_USER, avatar_path: null });
    const firstUpload = "99000000-0000-4000-8000-000000000209/first-upload.jpg";
    state.db!.buckets["social-media"].add(firstUpload);
    state.db!.bucketCreatedAt.set(`social-media:${firstUpload}`, "2026-12-12T17:50:00.000Z");
    expect(await (await sweepNow()).json()).toEqual({ swept: 0, failed: 0 });
    expect(state.db!.buckets["social-media"].has(firstUpload)).toBe(true);

    vi.setSystemTime(new Date("2026-12-13T18:00:00.000Z"));
    expect(await (await sweepNow()).json()).toEqual({ swept: 1, failed: 0 });
  });

  it("JF-010a: media-sweep deletes nothing when folders exist but no social profile can be read", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    state.db!.buckets["social-media"].add(`${MINOR_PROF}/old.jpg`);
    expect(await (await sweepNow()).json()).toEqual({ swept: 0, failed: 0, incomplete: true });
    expect(state.db!.buckets["social-media"].size).toBe(1);
    errSpy.mockRestore();
  });

  it("JF-010a: one folder that cannot be listed stops neither the other folders nor the Undo scrub", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = "10000000-0000-4000-8000-00000000dead";
    state.db!.tables["social.profiles"].push({ public_profile_id: MINOR_PROF, user_id: OTHER_USER, avatar_path: null });
    state.db!.buckets["social-media"].add(`${broken}/old.jpg`);
    state.db!.buckets["social-media"].add(`${MINOR_PROF}/orphan.jpg`);
    state.db!.failListPrefixes.add(broken);
    expect(await (await sweepNow()).json()).toEqual({ swept: 1, failed: 0, incomplete: true });
    expect([...state.db!.buckets["social-media"]]).toEqual([`${broken}/old.jpg`]);
    expect(state.db!.rpcCalls).toContain("scrub_coach_action_undos");
    errSpy.mockRestore();
  });

  it("JF-010a: deleteAccount works where the social-media bucket does not exist", async () => {
    state.db!.tables["public.social_accounts"].push({ user_id: MINOR_USER, public_profile_id: MINOR_PROF });
    state.db!.missingBuckets.add("social-media");
    await deleteAccount(state.db!.client as never, MINOR_USER);
    expect(state.db!.rpcCalls).toContain("delete_account");
  });

  it("JF-010a: deleteAccount never removes the folder of another account's profile named in social_accounts", async () => {
    const theirs = "22000000-0000-4000-8000-000000000202";
    state.db!.tables["social.profiles"].push({ public_profile_id: theirs, user_id: OTHER_USER });
    state.db!.tables["public.social_accounts"].push({ user_id: MINOR_USER, public_profile_id: theirs });
    state.db!.buckets["social-media"].add(`${theirs}/photo.jpg`);
    await deleteAccount(state.db!.client as never, MINOR_USER);
    expect(state.db!.buckets["social-media"].has(`${theirs}/photo.jpg`)).toBe(true);
  });

  it("JF-010c: other people stop seeing a stored weight badge as soon as its owner has a hold", async () => {
    const other = "22000000-0000-4000-8000-000000000202";
    const THIRD_USER = "30000000-0000-4000-8000-000000000203";
    const badge = (id: string, metric: string) => ({
      public_profile_id: id, metric, label: metric === "weight_milestone" ? "Weight trend" : metric, display_value: "x", window_label: "w",
      as_of: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10), consent_version: 1,
    });
    const prof = (id: string, userId: string) => ({
      public_profile_id: id, user_id: userId, handle: `h_${id.slice(0, 2)}`, display_name: "N", bio: "", tribe: "sweet", city: null, is_adult: true, is_active: true,
    });
    state.db!.tables["public.social_accounts"].push(
      { user_id: OTHER_USER, public_profile_id: MINOR_PROF, adult_verified: true, social_opted_in: true },
      { user_id: THIRD_USER, public_profile_id: other, adult_verified: true, social_opted_in: true },
    );
    state.db!.tables["social.profiles"].push(prof(MINOR_PROF, OTHER_USER), prof(other, THIRD_USER));
    state.db!.tables["social.profile_badges"].push(
      badge(MINOR_PROF, "weight_milestone"), badge(MINOR_PROF, "active_streak"), badge(other, "weight_milestone"),
    );
    state.db!.tables["public.social_metric_consents"].push(...([
      [OTHER_USER, "weight_milestone"], [OTHER_USER, "active_streak"], [THIRD_USER, "weight_milestone"],
    ] as const).map(([user_id, metric]) => ({ user_id, metric, enabled: true, consent_version: 1 })));
    const shown = async () => {
      const map = await hydrateProfiles(state.db!.client as never, [MINOR_PROF, other], other);
      return [MINOR_PROF, other].map((id) => map.get(id)!.badges.map((b) => b.metric));
    };
    expect(await shown()).toEqual([["active_streak", "weight_milestone"], ["weight_milestone"]]);

    state.db!.tables["public.user_dietary_profiles"].push({ user_id: OTHER_USER, profile_id: "eating_disorder_recovery", source: "self_selected" });
    expect(await shown()).toEqual([["active_streak"], ["weight_milestone"]]);

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const from = state.db!.client.from;
    state.db!.client.from = (table: string) => {
      if (table === "constraint_profiles") throw new Error("down");
      return from(table);
    };
    expect(await shown()).toEqual([["active_streak"], []]);
    errSpy.mockRestore();
  });

  it("JF-010c: recomputeFlexChips suppresses weight_milestone when account has an eating_disorder rate hold", async () => {
    const t = state.db!.tables, recompute = () => recomputeFlexChips(state.db!.client as never, OTHER_USER, MINOR_PROF, "2026-12-12");
    t["public.social_metric_consents"].push({ user_id: OTHER_USER, metric: "weight_milestone", enabled: true, consent_version: 1 });
    t["public.user_settings"].push({ user_id: OTHER_USER, height_cm: 178, weight_unit: "lb" });
    // Every second day, 1 lb a week down.
    for (let i = 0; i <= 70; i += 1) {
      t["public.weigh_ins"].push({ user_id: OTHER_USER, local_date: new Date(Date.UTC(2026, 11, 12 - i * 2)).toISOString().slice(0, 10),
        value: 180 + (i * 2) / 7, unit: "lb", source_kind: "manual" });
    }
    expect((await recompute()).map((b) => b.displayValue)).toEqual(["Down 15 lb since August 2026"]);
    expect(t["social.profile_badges"]).toHaveLength(1);

    t["public.constraint_profiles"].push({ user_id: OTHER_USER, conditions: ["Eating disorder recovery"] });
    t["public.user_dietary_profiles"].push({ user_id: OTHER_USER, profile_id: "eating_disorder_recovery" });
    expect(await recompute()).toEqual([]);
    expect(t["social.profile_badges"].some((b) => b.metric === "weight_milestone")).toBe(false);
  });
});
