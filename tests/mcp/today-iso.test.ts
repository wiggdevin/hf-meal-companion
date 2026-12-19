import { afterEach, describe, expect, it, vi } from "vitest";
import { todayIso } from "@/lib/server/jobs";

describe("todayIso", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("uses UTC when the account has no saved timezone", () => {
    vi.stubEnv("TZ", "UTC");
    expect(todayIso(new Date("2026-09-13T01:00:00.000Z"))).toBe("2026-09-13");
  });
});
