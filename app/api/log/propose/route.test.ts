import { describe, expect, it } from "vitest";
import { rateLimitKey } from "@/lib/server/capture-rate-limit";
const req = (path: string, headers: HeadersInit) => new Request(`http://test${path}`, { headers });
// Finding #56: key on trusted x-real-ip, never spoofable x-forwarded-for.
describe("rateLimitKey", () => {
  it("ignores spoofed x-forwarded-for", () => {
    expect(rateLimitKey(req("/api/log/propose", { "x-forwarded-for": "1.1.1.1", "x-real-ip": "9.9.9.9" })))
      .toBe(rateLimitKey(req("/api/log/propose", { "x-forwarded-for": "2.2.2.2", "x-real-ip": "9.9.9.9" })));
  });
  it("keys on x-real-ip and isolates route buckets", () => {
    const inspire = req("/api/plan/inspire", { "x-real-ip": "9.9.9.9" });
    expect(rateLimitKey(req("/api/log/propose", { "x-real-ip": "9.9.9.9" }))).toBe("log:propose:ip:9.9.9.9");
    expect(rateLimitKey(inspire, "plan:inspire")).toBe("plan:inspire:ip:9.9.9.9");
    expect(rateLimitKey(inspire, "plan:document")).not.toBe(rateLimitKey(inspire));
  });
});
