import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/training/tracks/route";
import { HttpError } from "@/lib/server/auth";
import { exampleTrack, MAX_TRACK_BYTES, trackSummary } from "@/lib/training/track";

const { claims, list, read, save, limit } = vi.hoisted(() => ({
  claims: vi.fn(), list: vi.fn(), read: vi.fn(), save: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: () => ({ auth: { getClaims: claims } }) }));
vi.mock("@/lib/server/workout-tracks", () => ({
  listWorkoutTracks: list, readWorkoutTrack: read, saveWorkoutTrack: save,
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: limit }));

const user = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const other = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const workout = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const url = "http://app.test/api/training/tracks";
const headers = { "x-smc-account": user };
const track = exampleTrack();
const summary = trackSummary(track, workout);
const get = (suffix = "", h: Record<string, string> = headers) => GET(new Request(url + suffix, { headers: h }));
const post = (body: unknown, h: Record<string, string> = headers) =>
  POST(new Request(url, { method: "POST", headers: h, body: JSON.stringify(body) }));

beforeEach(() => {
  claims.mockResolvedValue({ data: { claims: { sub: user } }, error: null });
  list.mockResolvedValue([summary]);
  read.mockResolvedValue(track);
  save.mockResolvedValue(summary);
});
afterEach(() => { vi.resetAllMocks(); });

describe("private route boundary", () => {
  it("requires an authenticated matching account header before touching storage", async () => {
    for (const res of [await get("", {}), await post(track, {})]) {
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    for (const res of [await get("", { "x-smc-account": other }), await post(track, { "x-smc-account": other })]) {
      expect(res.status).toBe(409);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(limit).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("lists and saves summaries, returning points only on an explicit owner read", async () => {
    const saved = await post({ ...track, id: track.id.toUpperCase() });
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(await saved.json()).toEqual({ summary });
    expect(save).toHaveBeenCalledWith(expect.anything(), user, track);
    expect(await (await get()).json()).toEqual({ tracks: [summary] });
    expect(list).toHaveBeenCalledWith(expect.anything(), user);
    const detail = await get("?workoutId=" + workout);
    expect(detail.headers.get("cache-control")).toBe("no-store");
    expect(await detail.json()).toEqual({ track });
    expect(read).toHaveBeenCalledWith(expect.anything(), user, workout);
    expect(limit).toHaveBeenCalledWith("training:tracks:read:" + user, 120, 60);
    expect(limit).toHaveBeenCalledWith("training:tracks:write:" + user, 30, 60);
  });

  it("rejects malformed requests without echoing positions", async () => {
    expect((await get("?workoutId=")).status).toBe(400);
    expect(read).not.toHaveBeenCalled();
    const bad = await post({ ...track, notes: "private" });
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toMatch(/private|lat|lon/);
    expect((await post("x".repeat(MAX_TRACK_BYTES))).status).toBe(413);
    expect(save).not.toHaveBeenCalled();
  });

  it("fails before a write if rate limited and preserves replay conflicts", async () => {
    limit.mockRejectedValueOnce(new HttpError(429, "rate_limited"));
    expect((await post(track)).status).toBe(429);
    expect(save).not.toHaveBeenCalled();
    save.mockRejectedValueOnce(new HttpError(409, "conflict"));
    expect((await post(track)).status).toBe(409);
  });
});
