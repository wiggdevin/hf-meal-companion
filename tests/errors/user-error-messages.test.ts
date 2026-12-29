// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MotionConfig } from "motion/react";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import { bindAccount, unbindAccount } from "@/lib/device/account"; import { TEST_USER } from "@/tests/helpers/account";
import {
  extractRetrySeconds, formatRetryDuration, formatUnknownError, formatUserError,
  isCleanUserMessage, parseRetryAfterHeader, sanitizeUserErrorMessage,
} from "@/lib/errors/user-message";
import { DeadlineExceeded } from "@/lib/fetch-with-deadline";
import NativeAppleHealthCard from "@/components/body/NativeAppleHealthCard";
import { listShoppingPeriods } from "@/lib/shopping-client"; import { searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import { uploadMediaToSignedUrl } from "@/components/social/media-upload";

const LEAK_PATTERN = new RegExp("\\b(?:401|403|408|409|413|429|500|502|503|504|rate_limited|nous_unconfirmed|stale_preview|"
  + "social_unavailable|rate_limit_unavailable|http_\\d+|mcp_http|supabase|openrouter|postgres|vercel|failed to fetch|"
  + "networkerror|server answered)\\b|\\b\\d+\\s*s\\b", "i");
const CALM_429 = "Apple Health synced several times recently — try again in about 47 minutes.";
// The sheet offers Connect Oura only when the server says it has an Oura client.
const WITH_OURA = { coach: false, scan: false, captureMethods: [], device: { enabled: true, ouraConfigured: true } };
const healthMocks = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("@/lib/health-client", async (load) => ({ ...(await load<typeof import("@/lib/health-client")>()),
  connectOura: healthMocks.connect, disconnectOura: vi.fn(), issueToken: vi.fn(), revokeToken: vi.fn() }));
const { default: HealthSourcesSheet } = await import("@/components/HealthSourcesSheet");
const { HealthRequestError } = await import("@/lib/health-client");
const expectCalm = (text: string, exact = false) => { if (exact) expect(text).toBe(CALM_429); expect(text).not.toMatch(LEAK_PATTERN); };
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); healthMocks.connect.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.jadasNative; unbindAccount(); });
it("formats retry durations and parses Retry-After headers and embedded seconds", () => {
  for (const [s, expected] of [[0, "a moment"], [5, "a moment"], [60, "a moment"], [89, "a moment"], [null, "a moment"],
    [undefined, "a moment"], [90, "about 2 minutes"], [600, "about 10 minutes"], [2837, "about 47 minutes"],
    [3600, "about 1 hour"], [7200, "about 2 hours"], [86400, "about 1 day"], [172800, "about 2 days"]] as const) {
    expect(formatRetryDuration(s)).toBe(expected);
  }
  expect([parseRetryAfterHeader("2837"), parseRetryAfterHeader(""),
    parseRetryAfterHeader(new Date(1_700_001_800_000).toUTCString(), 1_700_000_000_000),
    extractRetrySeconds({ message: "Too many requests. Try again in 2837 s." }),
    extractRetrySeconds({ message: "Busy right now. Try again in 5 s." }),
    extractRetrySeconds({ retryAfterSeconds: 120, message: "Try again in 2837 s." })])
    .toEqual([2837, null, 1800, 2837, 5, 120]);
});
it("rewrites 429 rate_limited, preserves clean messages, and sanitizes internal errors", () => {
  expectCalm(sanitizeUserErrorMessage("Server answered 429 rate_limited: Too many requests. Try again in 2837 s.",
    { subject: "Apple Health" }), true);
  expectCalm(formatUserError({ status: 429, code: "rate_limited",
    message: "Too many requests. Try again in 2837 s.", subject: "Apple Health" }), true);
  const withdrawn = "This recipe was withdrawn. Choose another for a new plan.";
  expect([isCleanUserMessage("Health ingest is off."),
    formatUserError({ status: 503, code: "unavailable", message: "Health ingest is off." }),
    formatUserError({ status: 410, message: withdrawn })]).toEqual([true, "Health ingest is off.", withdrawn]);
  for (const input of [
    { status: 503, code: "nous_unconfirmed",
      message: "Your conditions and notes cannot reach JADOS until the provider's retention terms are recorded." },
    { status: 409, code: "stale_preview", message: "stale_preview" },
    { status: 503, code: "social_unavailable", message: "social_unavailable" },
    { status: 503, code: "rate_limit_unavailable", message: "Busy right now. Try again in 5 s." },
    { status: 429, code: "spend_cap", message: "daily AI spend cap reached for today. Try again tomorrow." },
    { status: 500, code: "internal", message: "Supabase Postgres error 500" },
    { status: 502, code: "http_error", message: "OpenRouter 502" },
    { status: 504, code: "timeout", message: "Gateway timeout 504" },
  ]) { const r = formatUserError(input); expect(r.length).toBeGreaterThan(10); expectCalm(r); }
});
it("maps browser network errors and stack traces cleanly via formatUnknownError", () => {
  for (const err of [new TypeError("Failed to fetch"), new TypeError("Load failed"),
    Object.assign(new Error("NetworkError when attempting to fetch resource."), { name: "NetworkError" })]) {
    expect(formatUnknownError(err)).toMatch(/Check your internet connection/i);
  }
  expect(formatUnknownError(Object.assign(new Error("signal timed out"), { name: "TimeoutError" }))).toMatch(/took too long/i);
  expect(formatUnknownError(new DeadlineExceeded("prefs", 6000), { fallback: "Could not save." })).toMatch(/took too long/i);
  expect(formatUnknownError(new Error("TypeError: Cannot read properties of undefined\n    at foo.ts:10:2"),
    { fallback: "Could not save." })).toBe("Could not save.");
});
it("NativeAppleHealthCard and HealthSourcesSheet rewrite 429/503 without leaking status codes", async () => {
  window.jadasNative = { isNativeIOS: true, getHealthStatus: vi.fn() };
  render(createElement(NativeAppleHealthCard));
  await act(async () => { window.dispatchEvent(new CustomEvent("jadas:health-status", { detail: {
    authorized: true, syncing: false, status: "Server answered 429 rate_limited: Too many requests. Try again in 2837 s." } })); });
  expectCalm(screen.getByText(/Apple Health synced several times recently/i).textContent ?? "", true); cleanup();
  healthMocks.connect
    .mockRejectedValueOnce(new HealthRequestError(429, "rate_limited", "Too many requests. Try again in 2837 s.", 2837))
    .mockRejectedValueOnce(new HealthRequestError(503, "rate_limit_unavailable", null));
  render(createElement(CapabilitiesProvider, { value: WITH_OURA } as never, createElement(MotionConfig, { reducedMotion: "always" },
    createElement(HealthSourcesSheet, { onClose: () => {}, onChanged: () => {}, sources: [] }))));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Connect Oura" })); });
  expectCalm(screen.getByRole("alert").textContent ?? "", true);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Connect Oura" })); });
  expectCalm(screen.getByRole("alert").textContent ?? "");
});
it("shopping, recipe search, and media upload clients omit raw HTTP status numbers", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    JSON.stringify({ error: "rate_limited", message: "Too many requests. Try again in 2837 s." }),
    { status: 429, headers: { "content-type": "application/json", "retry-after": "2837" } })));
  const errOf = (p: Promise<unknown>) =>
    p.then(() => { throw new Error("Expected rejection"); }, (e) => (e instanceof Error ? e.message : `${e}`));
  for (const msg of [await errOf(listShoppingPeriods()),
    await errOf(searchCatalogRecipes({ query: "chicken" }, new AbortController().signal))]) {
    expect(msg).toContain("about 47 minutes"); expectCalm(msg);
  }
  expectCalm(await errOf(uploadMediaToSignedUrl("https://storage.example/upload", new Blob(["img"]), "image/jpeg",
    vi.fn(async () => new Response("", { status: 503 })) as unknown as typeof fetch)));
});
