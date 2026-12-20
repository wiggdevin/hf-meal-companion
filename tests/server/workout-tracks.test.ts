import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/training/tracks/route";
import { HttpError } from "@/lib/server/auth";
import { exampleTrack, MAX_TRACK_BYTES, trackSummary } from "@/lib/training/track";
import { claimsOf, expectJson, jsonReq, repeatUuid } from "./_helpers";

const { claims, list, read, save, limit } = vi.hoisted(() => ({
  claims: vi.fn(), list: vi.fn(), read: vi.fn(), save: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims: claims } }) }));
vi.mock("@/lib/server/workout-tracks", () => ({ listWorkoutTracks: list, readWorkoutTrack: read, saveWorkoutTrack: save }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: limit }));
const user = repeatUuid("a"), other = repeatUuid("c"), workout = repeatUuid("b");
const url = "http://app.test/api/training/tracks", track = exampleTrack(), summary = trackSummary(track, workout);
const get = (suffix = "", account?: string) => GET(jsonReq(url + suffix, undefined, account ? { account } : {}));
const post = (body: unknown, account?: string) => POST(jsonReq(url, JSON.stringify(body), account ? { account } : {}));
beforeEach(() => {
  claims.mockResolvedValue(claimsOf(user));
  list.mockResolvedValue([summary]); read.mockResolvedValue(track); save.mockResolvedValue(summary);
});
afterEach(() => { vi.resetAllMocks(); });
describe("private route boundary", () => {
  it("requires an authenticated matching account header before touching storage", async () => {
    for (const [account, status] of [[undefined, 401], [other, 409]] as const) {
      for (const res of [await get("", account), await post(track, account)]) {
        expect(res.status).toBe(status);
        expect(res.headers.get("cache-control")).toBe("no-store");
      }
    }
    for (const fn of [limit, list, read, save]) expect(fn).not.toHaveBeenCalled();
  });
  it("lists and saves summaries, returning points only on an explicit owner read", async () => {
    const saved = await post({ ...track, id: track.id.toUpperCase() }, user);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(await expectJson(saved, 200)).toEqual({ summary });
    expect(save).toHaveBeenCalledWith(expect.anything(), user, track);
    expect(await expectJson(await get("", user), 200)).toEqual({ tracks: [summary] });
    expect(list).toHaveBeenCalledWith(expect.anything(), user);
    const detail = await get("?workoutId=" + workout, user);
    expect(detail.headers.get("cache-control")).toBe("no-store");
    expect(await expectJson(detail, 200)).toEqual({ track });
    expect(read).toHaveBeenCalledWith(expect.anything(), user, workout);
    expect(limit).toHaveBeenCalledWith("training:tracks:read:" + user, 120, 60);
    expect(limit).toHaveBeenCalledWith("training:tracks:write:" + user, 30, 60);
  });
  it("rejects malformed requests without echoing positions", async () => {
    expect((await get("?workoutId=", user)).status).toBe(400);
    expect(read).not.toHaveBeenCalled();
    const bad = await post({ ...track, notes: "private" }, user);
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toMatch(/private|lat|lon/);
    expect((await post("x".repeat(MAX_TRACK_BYTES), user)).status).toBe(413);
    expect(save).not.toHaveBeenCalled();
  });
  it("fails before a write if rate limited and preserves replay conflicts", async () => {
    limit.mockRejectedValueOnce(new HttpError(429, "rate_limited"));
    expect((await post(track, user)).status).toBe(429);
    expect(save).not.toHaveBeenCalled();
    save.mockRejectedValueOnce(new HttpError(409, "conflict"));
    expect((await post(track, user)).status).toBe(409);
  });
});
