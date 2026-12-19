// @vitest-environment jsdom
/** Explicit feature-off 503 is cached as disabled; transient 503s and outages are never remembered as off. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { BODY_CAPABILITY_KEY, probeBodyCapability, readBodyCapability, resetCapabilityCache } from "@/lib/health/capability";
import { fetchDaily, HealthRequestError, isHealthFeatureOff } from "@/lib/health-client";
import { TEST_USER } from "@/tests/helpers/account";
import { jsonRes } from "./_body_fixtures";

const off = () => jsonRes({ error: "unavailable", message: "Health data is off." }, 503);
const transient = () => jsonRes({ error: "rate_limit_unavailable", message: "Try again soon." }, 503);

beforeEach(() => { unbindAccount(); resetCapabilityCache(); globalThis.sessionStorage?.clear(); });

describe("isHealthFeatureOff", () => {
  it("classifies only the explicit off 503 answer", async () => {
    expect(await isHealthFeatureOff(off())).toBe(true);
    for (const res of [
      transient(),
      new Response("<html>bad gateway</html>", { status: 503 }),
      new Response(null, { status: 503 }),
      jsonRes({ error: "unavailable" }, 500),
    ]) expect(await isHealthFeatureOff(res)).toBe(false);
  });
});

describe("probeBodyCapability", () => {
  it("caches the explicit off answer as disabled", async () => {
    markAccountReady(bindAccount(TEST_USER));
    await expect(probeBodyCapability(vi.fn(async () => off()) as never)).resolves.toBe("disabled");
    expect(readBodyCapability()).toBe("disabled");
    expect(globalThis.sessionStorage.getItem(BODY_CAPABILITY_KEY)).toBe("disabled");
  });
  it("does not cache a transient 503 and retries on the next probe", async () => {
    markAccountReady(bindAccount(TEST_USER));
    const f = vi.fn(async () => transient());
    await expect(probeBodyCapability(f as never)).resolves.toBe("unknown");
    expect(readBodyCapability()).toBe("unknown");
    expect(globalThis.sessionStorage.getItem(BODY_CAPABILITY_KEY)).toBeNull();
    f.mockImplementation(async () => new Response("{}", { status: 200 }));
    await expect(probeBodyCapability(f as never)).resolves.toBe("enabled");
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("does not cache a network outage", async () => {
    markAccountReady(bindAccount(TEST_USER));
    await expect(probeBodyCapability(vi.fn(async () => { throw new TypeError("offline"); }) as never)).resolves.toBe("unknown");
    expect(readBodyCapability()).toBe("unknown");
  });
});

describe("fetchDaily", () => {
  it.each([
    ["explicit off", off, { disabled: true, offline: false, response: null }],
    ["transient 503", transient, { disabled: false, offline: true, response: null }],
  ])("handles %s", async (_name, makeRes, expected) => {
    const out = await fetchDaily(bindAccount(TEST_USER), "2026-09-15", "2026-09-15", { fetchImpl: (async () => makeRes()) as never });
    expect(out).toMatchObject(expected);
  });
});

describe("HealthRequestError", () => {
  it("carries the server's code and message", () => {
    expect(new HealthRequestError(429, "rate_limited", "Slow down."))
      .toMatchObject({ status: 429, code: "rate_limited", serverMessage: "Slow down.", message: "Slow down." });
  });
});
