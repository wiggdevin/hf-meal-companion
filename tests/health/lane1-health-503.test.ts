// @vitest-environment jsdom
/**
 * An explicit feature-off 503 (`{ error: "unavailable" }`) is a decision; a transient 503
 * (`rate_limit_unavailable`, a proxy page, an empty body) or a network outage is never remembered
 * as "off".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { BODY_CAPABILITY_KEY, probeBodyCapability, readBodyCapability,
  resetCapabilityCache } from "@/lib/health/capability";
import { fetchDaily, HealthRequestError, isHealthFeatureOff } from "@/lib/health-client";
import { TEST_USER } from "@/tests/helpers/account";

const off = () => new Response(JSON.stringify({ error: "unavailable", message: "Health data is off." }),
  { status: 503 });
const transient = () => new Response(
  JSON.stringify({ error: "rate_limit_unavailable", message: "Try again soon." }), { status: 503 });

beforeEach(() => {
  unbindAccount();
  resetCapabilityCache();
  globalThis.sessionStorage?.clear();
});

describe("isHealthFeatureOff", () => {
  it("classifies the explicit off answer", async () => {
    expect(await isHealthFeatureOff(off())).toBe(true);
  });
  it("does not classify transient 503s, other statuses, or unreadable bodies", async () => {
    expect(await isHealthFeatureOff(transient())).toBe(false);
    expect(await isHealthFeatureOff(new Response("<html>bad gateway</html>", { status: 503 }))).toBe(false);
    expect(await isHealthFeatureOff(new Response(null, { status: 503 }))).toBe(false);
    expect(await isHealthFeatureOff(new Response(JSON.stringify({ error: "unavailable" }),
      { status: 500 }))).toBe(false);
  });
});

describe("probeBodyCapability", () => {
  it("caches the explicit off answer as disabled", async () => {
    markAccountReady(bindAccount(TEST_USER));
    const f = vi.fn(async () => off());
    await expect(probeBodyCapability(f as never)).resolves.toBe("disabled");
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
    const f = vi.fn(async () => { throw new TypeError("offline"); });
    await expect(probeBodyCapability(f as never)).resolves.toBe("unknown");
    expect(readBodyCapability()).toBe("unknown");
  });
});

describe("fetchDaily", () => {
  it("reports disabled only for the explicit off answer", async () => {
    const h = bindAccount(TEST_USER);
    const out = await fetchDaily(h, "2026-09-15", "2026-09-15", { fetchImpl: (async () => off()) as never });
    expect(out).toMatchObject({ disabled: true, offline: false, response: null });
  });

  it("treats a transient 503 as offline, not disabled", async () => {
    const h = bindAccount(TEST_USER);
    const out = await fetchDaily(h, "2026-09-15", "2026-09-15",
      { fetchImpl: (async () => transient()) as never });
    expect(out).toMatchObject({ disabled: false, offline: true, response: null });
  });
});

describe("HealthRequestError", () => {
  it("carries the server's code and message", () => {
    const e = new HealthRequestError(429, "rate_limited", "Slow down.");
    expect(e).toMatchObject({ status: 429, code: "rate_limited", serverMessage: "Slow down.",
      message: "Slow down." });
  });
});
