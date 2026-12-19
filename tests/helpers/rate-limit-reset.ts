// W035: reset in-memory rate-limit windows per test; dynamic import preserves per-file vi.mock.
import { beforeEach } from "vitest";

beforeEach(async () => {
  const limiter = await import("@/lib/server/ratelimit");
  try { if (typeof limiter.resetRateLimits === "function") limiter.resetRateLimits(); } catch { /* mocked without reset */ }
});
