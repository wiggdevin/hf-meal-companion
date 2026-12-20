import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError, requireUser } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { accountTaste } from "@/lib/server/taste-admission";
import { GET } from "@/app/api/foods/taste/route";
import { expectJson } from "./_helpers";
vi.mock("@/lib/server/auth", async (o) => ({ ...(await o<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/taste-admission", async (o) => ({
  ...(await o<typeof import("@/lib/server/taste-admission")>()), accountTaste: vi.fn() }));
const BODY = { version: "taste-1", asOf: "2026-10-06", windowDays: 180, m: 0, episodes: 0, rulesRevision: 1, items: [] };
beforeEach(() => { resetRateLimits();
  vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: {} } as Awaited<ReturnType<typeof requireUser>>);
  vi.mocked(accountTaste).mockResolvedValue(BODY as Awaited<ReturnType<typeof accountTaste>>); });
describe("GET /api/foods/taste", () => {
  it("answers the caller's own account, dated by the phone's day, never cached", async () => {
    const today = new Date().toISOString().slice(0, 10), res = await GET(new Request(`http://x/api/foods/taste?date=${today}`));
    expect(await expectJson(res, 200)).toEqual(BODY); expect(res.headers.get("cache-control")).toBe("no-store");
    expect(accountTaste).toHaveBeenCalledWith({}, "u1", today,
      expect.objectContaining({ evidence: expect.any(Function) }), expect.any(Date), expect.any(Function)); });
  it("refuses an unauthenticated caller before any read", async () => {
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized", "Sign in."));
    expect((await GET(new Request("http://x/api/foods/taste"))).status).toBe(401); expect(accountTaste).not.toHaveBeenCalled(); }); });
