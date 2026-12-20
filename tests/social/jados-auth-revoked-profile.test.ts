import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, req, seedAccount, type MockDb } from "./_harness";

const USER_REV = "10000000-0000-4000-8000-000000000077";
const PROF_REV = "11000000-0000-4000-8000-000000000077";

const state = vi.hoisted(() => ({ db: null as MockDb | null }));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: vi.fn(async () => ({ userId: USER_REV, client: state.db!.client })),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn(() => state.db!.client) }));

import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as uploadRoute from "@/app/api/social/media/upload-url/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import * as circlesRoute from "@/app/api/social/circles/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

describe("JF-007: revoked social.profiles (is_adult=false or is_active=false) fail closed", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    seedAccount(state.db, { userId: USER_REV, profileId: PROF_REV, handle: "revoked_adult", skipProfile: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("JF-007: fails closed with 403 and never auto-flips is_adult back to true when social.profiles.is_adult is false", async () => {
    state.db!.tables["social.profiles"].push({
      public_profile_id: PROF_REV, user_id: USER_REV, handle: "revoked_adult", display_name: "Revoked Adult",
      bio: "", avatar_path: null, tribe: "sweet", city: null, is_adult: false, is_active: true,
    });
    const calls = [
      () => feedRoute.GET(req("http://localhost/api/social/feed")),
      () => postsRoute.GET(req("http://localhost/api/social/posts")),
      () => uploadRoute.POST(req("http://localhost/api/social/media/upload-url", "POST", { mimeType: "image/jpeg", byteLength: 1024 })),
      () => messagesRoute.GET(req("http://localhost/api/social/messages")),
      () => circlesRoute.GET(req("http://localhost/api/social/circles")),
    ];
    for (const run of calls) {
      const res = await run();
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("adult_required");
    }
    expect(state.db!.updateCalls.filter((u) => u.key === "social.profiles")).toHaveLength(0);
    expect(state.db!.tables["social.profiles"][0].is_adult).toBe(false);
  });

  it("fails closed with 403 social_profile_inactive when social.profiles.is_active is false", async () => {
    state.db!.tables["social.profiles"].push({
      public_profile_id: PROF_REV, user_id: USER_REV, handle: "suspended_member", display_name: "Suspended Member",
      bio: "", avatar_path: null, tribe: "sweet", city: null, is_adult: true, is_active: false,
    });
    const res = await feedRoute.GET(req("http://localhost/api/social/feed"));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("social_profile_inactive");
  });
});
