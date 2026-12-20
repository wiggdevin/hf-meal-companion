import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { GET } from "./route";
const get = (ip: string) => new Request("https://app.test/api/health/oura/callback", { headers: { "x-real-ip": ip } });
const reason = (res: Response) => new URL(res.headers.get("location")!).searchParams.get("reason");
describe("GET /api/health/oura/callback rate limiting", () => {
  beforeEach(() => {
    resetRateLimits();
    vi.stubEnv("HEALTH_INGEST_ENABLED", "1");
  });
  it("isolates buckets across callers", async () => {
    for (let i = 0; i < 20; i += 1) expect(reason(await GET(get("203.0.113.1")))).toBe("bad_state");
    expect(reason(await GET(get("198.51.100.9")))).toBe("bad_state");
  });
});
