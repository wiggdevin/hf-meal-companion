import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, modOk, protectedRouteCalls, req, seedAccount, seedPost, type MockDb } from "./_harness";

const SUBJECT_USER = "10000000-0000-4000-8000-0000000000e1";
const SUBJECT_PROF = "11000000-0000-4000-8000-0000000000e1";
const PEER_USER = "20000000-0000-4000-8000-0000000000e2";
const PEER_PROF = "22000000-0000-4000-8000-0000000000e2";
const PEER_POST = "33000000-0000-4000-8000-0000000000e3";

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

import * as feed from "@/app/api/social/feed/route";
import * as posts from "@/app/api/social/posts/route";
import * as upload from "@/app/api/social/media/upload-url/route";
import * as interact from "@/app/api/social/posts/[id]/interact/route";
import * as comments from "@/app/api/social/posts/[id]/comments/route";
import * as messages from "@/app/api/social/messages/route";
import * as circles from "@/app/api/social/circles/route";
import * as handle from "@/app/api/social/profiles/[handle]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const routes = { feed, posts, upload, interact, comments, messages, circles, handle };

describe("JF-003: minor_under_18 profile and birth_year conflict enforcement in social-auth", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = SUBJECT_USER;
    state.adminCalls = 0;
    seedAccount(state.db, { userId: SUBJECT_USER, profileId: SUBJECT_PROF, handle: "conflict_subject", displayName: "Conflict Subject" });
    seedAccount(state.db, { userId: PEER_USER, profileId: PEER_PROF, handle: "peer_adult", displayName: "Peer Adult", birthDate: "1990-05-15", tribe: "salty" });
    seedPost(state.db, { id: PEER_POST, author_profile_id: PEER_PROF });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("JF-003a: denies 403 on all 12 protected routes when minor_under_18 dietary profile is set despite adult birth year & DOB", async () => {
    state.db!.tables["public.user_dietary_profiles"].push({ user_id: SUBJECT_USER, profile_id: "minor_under_18", source: "self" });
    for (const { name, run } of protectedRouteCalls(routes, PEER_POST, PEER_PROF)) {
      const res = await run();
      expect(res.status, `${name} must deny minor_under_18 conflict with 403`).toBe(403);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await res.json()).error).toBe("adult_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it("JF-003b: denies 403 on all 12 protected routes when user_settings.birth_year is under 18 despite adult_birth_date", async () => {
    state.db!.tables["public.user_settings"][0].birth_year = 2011;
    for (const { name, run } of protectedRouteCalls(routes, PEER_POST, PEER_PROF)) {
      const res = await run();
      expect(res.status, `${name} must deny minor birth_year conflict with 403`).toBe(403);
      expect((await res.json()).error).toBe("adult_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it.each([
    ["JF-003c: fails closed with 403 when user_settings.birth_year conflicts with adult_birth_date year", 1995, 403, "adult_required", 0],
    ["JF-003e: allows an adult whose birth_year came from a typed age (one year high before birthday)", 1993, 200, null, null],
  ])("%s", async (_name, birthYear, status, errCode, adminCalls) => {
    state.db!.tables["public.user_settings"][0].birth_year = birthYear;
    const res = await feed.GET(req("http://localhost/api/social/feed"));
    expect(res.status).toBe(status);
    if (errCode) expect((await res.json()).error).toBe(errCode);
    if (adminCalls !== null) expect(state.adminCalls).toBe(adminCalls);
  });

  it("JF-003d: fails closed with 503 when user_dietary_profiles read fails", async () => {
    state.db!.failOps.add("select:public.user_dietary_profiles");
    expect((await feed.GET(req("http://localhost/api/social/feed"))).status).toBe(503);
    expect(state.adminCalls).toBe(0);
  });
});
