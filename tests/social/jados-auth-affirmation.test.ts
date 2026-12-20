import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, modOk, protectedRouteCalls, seedAccount, seedDmPrefs, seedPost, type MockDb } from "./_harness";

const SUBJECT_USER = "10000000-0000-4000-8000-0000000000a1";
const SUBJECT_PROF = "11000000-0000-4000-8000-0000000000a1";
const PEER_USER = "20000000-0000-4000-8000-0000000000b2";
const PEER_PROF = "22000000-0000-4000-8000-0000000000b2";
const PEER_POST = "33000000-0000-4000-8000-0000000000c3";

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

describe("JF-001: explicit 18+ affirmation and birthday boundary in social-auth", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    resetRateLimits();
    state.db = createMockDb();
    state.activeUser = SUBJECT_USER;
    state.adminCalls = 0;
    seedAccount(state.db, { userId: PEER_USER, profileId: PEER_PROF, handle: "peer_adult", displayName: "Peer Adult", birthDate: "1990-05-15", tribe: "salty" });
    seedPost(state.db, { id: PEER_POST, author_profile_id: PEER_PROF });
    seedDmPrefs(state.db, PEER_PROF);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it.each([
    {
      name: "JF-001a: denies 403 on all 12 protected endpoints when adult_verified is false despite adult DOB",
      acct: { adultVerified: false, birthDate: "1992-04-10", adultVerifiedAt: null, birthYear: null },
      error: "adult_required", checkNoStore: true,
    },
    {
      name: "JF-001b: denies 403 when social_accounts row is absent even if user_settings holds an adult birth_date",
      acct: { skipAccount: true, birthYear: null, settingsExtra: { birth_date: "1992-04-10" } },
      error: "adult_required", checkNoStore: false,
    },
    {
      name: "denies 403 when birth date is missing (including birth_year only without exact date)",
      acct: { birthDate: null, birthYear: 1992 },
      error: null, checkNoStore: false,
    },
    {
      name: "denies 403 for pre-birthday teen turning 18 tomorrow (2008-12-13 on 2026-12-12)",
      acct: { birthDate: "2008-12-13", birthYear: 2008, adultVerifiedAt: "2026-12-12T00:00:00Z" },
      error: null, checkNoStore: false,
    },
  ])("$name", async ({ acct, error, checkNoStore }) => {
    seedAccount(state.db!, { userId: SUBJECT_USER, profileId: SUBJECT_PROF, handle: "synth_subject", ...acct });
    for (const { name, run } of protectedRouteCalls(routes, PEER_POST, PEER_PROF)) {
      const res = await run();
      expect(res.status, `${name} must fail closed with 403`).toBe(403);
      if (checkNoStore) expect(res.headers.get("cache-control")).toBe("no-store");
      if (error) expect((await res.json()).error).toBe(error);
    }
    expect(state.adminCalls).toBe(0);
  });

  it("allows consenting adult and exact 18th birthday boundary (2008-12-12 on 2026-12-12) across protected endpoints", async () => {
    seedAccount(state.db!, { userId: SUBJECT_USER, profileId: SUBJECT_PROF, handle: "synth_subject", birthDate: "2008-12-12", birthYear: 2008, adultVerifiedAt: "2026-12-12T00:00:00Z" });
    for (const { name, run } of protectedRouteCalls(routes, PEER_POST, PEER_PROF)) {
      expect([200, 201], `${name} should allow exact 18th birthday boundary`).toContain((await run()).status);
    }
  });
});
