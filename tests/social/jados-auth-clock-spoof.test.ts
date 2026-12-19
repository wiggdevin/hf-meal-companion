import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, modOk, req, seedAccount, type MockDb } from "./_harness";

const TEEN_USER = "10000000-0000-4000-8000-0000000000f1";
const TEEN_PROF = "11000000-0000-4000-8000-0000000000f1";

const state = vi.hoisted(() => ({ db: null as MockDb | null, adminCalls: 0 }));

vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: vi.fn(async () => ({ userId: TEEN_USER, client: state.db!.client })),
}));
vi.mock("@/lib/server/admin", () => ({
  adminClient: vi.fn(() => { state.adminCalls += 1; return state.db!.client; }),
}));
vi.mock("@/lib/social/moderation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/social/moderation")>("@/lib/social/moderation")),
  moderateSocialText: vi.fn(async () => modOk(80, ["ok"])),
}));

import * as feedRoute from "@/app/api/social/feed/route";
import * as postsRoute from "@/app/api/social/posts/route";
import * as uploadRoute from "@/app/api/social/media/upload-url/route";
import * as messagesRoute from "@/app/api/social/messages/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

describe("JF-006: pre-birthday teen cannot spoof 18+ age check via ?date= query param", () => {
  beforeEach(() => {
    vi.stubEnv("JADOS_SOCIAL_FREE_TEXT", "on");
    vi.useFakeTimers();
    resetRateLimits();
    state.db = createMockDb();
    state.adminCalls = 0;
    seedAccount(state.db, {
      userId: TEEN_USER, profileId: TEEN_PROF, handle: "almost_18", displayName: "Almost 18",
      bio: "", city: null, timeZone: "America/Los_Angeles", birthYear: 2008, skipAccount: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  const pushTeenAcct = (birthDate: string) => state.db!.tables["public.social_accounts"].push({
    user_id: TEEN_USER, public_profile_id: TEEN_PROF, adult_verified: true,
    adult_birth_date: birthDate, adult_verified_at: "2026-12-12T00:00:00Z",
    tribe: "sweet", social_opted_in: true, updated_at: "2026-12-12T00:00:00Z",
  });

  it("JF-006a: denies 403 when pre-birthday teen (2008-12-13) passes ?date=2026-12-13 on 2026-12-12", async () => {
    vi.setSystemTime(new Date("2026-12-12T18:00:00.000Z"));
    pushTeenAcct("2008-12-13");
    const calls = [
      () => feedRoute.GET(req("http://localhost/api/social/feed?date=2026-12-13")),
      () => postsRoute.POST(req("http://localhost/api/social/posts?date=2026-12-13", "POST", { kind: "tip", caption: "Oats", tribe: "sweet" })),
      () => uploadRoute.POST(req("http://localhost/api/social/media/upload-url?date=2026-12-13", "POST", { mimeType: "image/jpeg", byteLength: 1024 })),
      () => messagesRoute.GET(req("http://localhost/api/social/messages?date=2026-12-13")),
    ];
    for (const run of calls) {
      const res = await run();
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("adult_required");
    }
    expect(state.adminCalls).toBe(0);
  });

  it("JF-006b: enforces UTC-12 boundary around 18th birthday (denies 03:00Z and 11:59Z, allows 12:00Z)", async () => {
    pushTeenAcct("2008-12-12");
    vi.setSystemTime(new Date("2026-12-12T03:00:00.000Z"));
    expect((await feedRoute.GET(req("http://localhost/api/social/feed?date=2026-12-12"))).status).toBe(403);
    expect(state.adminCalls).toBe(0);

    vi.setSystemTime(new Date("2026-12-12T11:59:00.000Z"));
    expect((await feedRoute.GET(req("http://localhost/api/social/feed"))).status).toBe(403);
    vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
    expect((await feedRoute.GET(req("http://localhost/api/social/feed"))).status).toBe(200);
  });

  it("JF-006c: a client-set zone ahead of UTC cannot open the gate before the 18th birthday", async () => {
    state.db!.tables["public.user_settings"][0].time_zone = "Pacific/Kiritimati";
    pushTeenAcct("2008-12-13");
    vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
    expect((await feedRoute.GET(req("http://localhost/api/social/feed"))).status).toBe(403);
    expect(state.adminCalls).toBe(0);
  });
});
