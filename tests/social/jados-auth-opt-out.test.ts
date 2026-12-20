import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, modOk, protectedRouteCalls, req, seedAccount, seedPost, type MockDb } from "./_harness";

const SUBJECT_USER = "10000000-0000-4000-8000-0000000000d1";
const SUBJECT_PROF = "11000000-0000-4000-8000-0000000000d1";
const PEER_USER = "20000000-0000-4000-8000-0000000000d2";
const PEER_PROF = "22000000-0000-4000-8000-0000000000d2";
const PEER_POST = "33000000-0000-4000-8000-0000000000d3";

const state = vi.hoisted(() => ({ activeUser: "", db: null as MockDb | null, adminCalls: 0 }));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: vi.fn(async () => ({ userId: state.activeUser, client: state.db!.client })),
}));
vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => { state.adminCalls += 1; return state.db!.client; }),
}));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: vi.fn(async () => modOk()),
}));

import * as profileRoute from "@/app/api/social/profile/route";
import * as feed from "@/app/api/social/feed/route";
import * as posts from "@/app/api/social/posts/route";
import * as upload from "@/app/api/social/media/upload-url/route";
import * as interact from "@/app/api/social/posts/[id]/interact/route";
import * as comments from "@/app/api/social/posts/[id]/comments/route";
import * as messages from "@/app/api/social/messages/route";
import * as circles from "@/app/api/social/circles/route";
import * as handle from "@/app/api/social/profiles/[handle]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

describe("JF-002: social_opted_in enforcement in social-auth", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = SUBJECT_USER;
    state.adminCalls = 0;
    seedAccount(state.db, { userId: SUBJECT_USER, profileId: SUBJECT_PROF, handle: "opted_out_adult", displayName: "Opted Out Adult", socialOptedIn: false });
    seedAccount(state.db, { userId: PEER_USER, profileId: PEER_PROF, handle: "peer_adult", displayName: "Peer Adult", birthDate: "1990-05-15", tribe: "salty" });
    seedPost(state.db, { id: PEER_POST, author_profile_id: PEER_PROF });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("JF-002: denies 403 on all 12 protected community endpoints when social_opted_in is false", async () => {
    const routes = { feed, posts, upload, interact, comments, messages, circles, handle };
    for (const { name, run } of protectedRouteCalls(routes, PEER_POST, PEER_PROF)) {
      const res = await run();
      expect(res.status, `${name} must deny opted-out user with 403`).toBe(403);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await res.json()).error).toBe("social_opt_in_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it("keeps GET /api/social/profile reachable (200) for opted-out user setup/status", async () => {
    const res = await profileRoute.GET(req("http://localhost/api/social/profile"));
    expect(res.status).toBe(200);
    expect((await res.json()).socialOptedIn).toBe(false);
  });
});
