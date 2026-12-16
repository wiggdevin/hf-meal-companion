// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionConfig } from "motion/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import {
  extractRetrySeconds,
  formatRetryDuration,
  formatUnknownError,
  formatUserError,
  isCleanUserMessage,
  parseRetryAfterHeader,
  sanitizeUserErrorMessage,
} from "@/lib/errors/user-message";
import NativeAppleHealthCard from "@/components/body/NativeAppleHealthCard";
import { listShoppingPeriods } from "@/lib/shopping-client";
import { searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import { uploadMediaToSignedUrl } from "@/components/social/media-upload";

const LEAK_PATTERN =
  /\b(?:401|403|408|409|413|429|500|502|503|504|rate_limited|nous_unconfirmed|stale_preview|social_unavailable|rate_limit_unavailable|http_\d+|mcp_http|supabase|openrouter|postgres|vercel|failed to fetch|networkerror|server answered)\b|\b\d+\s*s\b/i;

const healthMocks = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("@/lib/health-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/health-client")>()),
  connectOura: healthMocks.connect,
  disconnectOura: vi.fn(),
  issueToken: vi.fn(),
  revokeToken: vi.fn(),
}));

const { default: HealthSourcesSheet } = await import("@/components/HealthSourcesSheet");
const { HealthRequestError } = await import("@/lib/health-client");

beforeEach(() => {
  unbindAccount();
  bindAccount(TEST_USER);
  healthMocks.connect.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.jadasNative;
  unbindAccount();
});

describe("formatRetryDuration", () => {
  it("formats short waits under 90 seconds as a moment", () => {
    expect(formatRetryDuration(0)).toBe("a moment");
    expect(formatRetryDuration(5)).toBe("a moment");
    expect(formatRetryDuration(60)).toBe("a moment");
    expect(formatRetryDuration(89)).toBe("a moment");
    expect(formatRetryDuration(null)).toBe("a moment");
    expect(formatRetryDuration(undefined)).toBe("a moment");
  });

  it("formats minute-scale waits including the observed 2837 s iPhone rate limit", () => {
    expect(formatRetryDuration(90)).toBe("about 2 minutes");
    expect(formatRetryDuration(600)).toBe("about 10 minutes");
    expect(formatRetryDuration(2837)).toBe("about 47 minutes");
  });

  it("formats hour- and day-scale waits cleanly with singular and plural units", () => {
    expect(formatRetryDuration(3600)).toBe("about 1 hour");
    expect(formatRetryDuration(7200)).toBe("about 2 hours");
    expect(formatRetryDuration(86400)).toBe("about 1 day");
    expect(formatRetryDuration(172800)).toBe("about 2 days");
  });
});

describe("parseRetryAfterHeader & extractRetrySeconds", () => {
  it("parses numeric Retry-After headers and HTTP-date headers", () => {
    expect(parseRetryAfterHeader("2837")).toBe(2837);
    const future = new Date(1_700_000_000_000 + 1800_000).toUTCString();
    expect(parseRetryAfterHeader(future, 1_700_000_000_000)).toBe(1800);
    expect(parseRetryAfterHeader("")).toBeNull();
  });

  it("extracts seconds embedded in server messages when header is absent", () => {
    expect(extractRetrySeconds({ message: "Too many requests. Try again in 2837 s." })).toBe(2837);
    expect(extractRetrySeconds({ message: "Busy right now. Try again in 5 s." })).toBe(5);
    expect(extractRetrySeconds({ retryAfterSeconds: 120, message: "Try again in 2837 s." })).toBe(120);
  });
});

describe("formatUserError & sanitizeUserErrorMessage", () => {
  it("rewrites the live iPhone 429 rate_limited defect into calm Apple Health copy", () => {
    const liveDefect = "Server answered 429 rate_limited: Too many requests. Try again in 2837 s.";
    const formatted = sanitizeUserErrorMessage(liveDefect, { subject: "Apple Health" });
    expect(formatted).toBe("Apple Health synced several times recently — try again in about 47 minutes.");
    expect(formatted).not.toMatch(LEAK_PATTERN);
  });

  it("rewrites structured 429 rate_limited errors using Retry-After seconds", () => {
    const copy = formatUserError({
      status: 429,
      code: "rate_limited",
      message: "Too many requests. Try again in 2837 s.",
      subject: "Apple Health",
    });
    expect(copy).toBe("Apple Health synced several times recently — try again in about 47 minutes.");
    expect(copy).not.toMatch(LEAK_PATTERN);
  });

  it("maps internal snake_case error codes without leaking identifiers or provider names", () => {
    const cases = [
      { status: 503, code: "nous_unconfirmed", message: "Your conditions and notes cannot reach JADOS until the provider's retention terms are recorded." },
      { status: 409, code: "stale_preview", message: "stale_preview" },
      { status: 503, code: "social_unavailable", message: "social_unavailable" },
      { status: 503, code: "rate_limit_unavailable", message: "Busy right now. Try again in 5 s." },
      { status: 429, code: "spend_cap", message: "daily AI spend cap reached for today. Try again tomorrow." },
      { status: 500, code: "internal", message: "Supabase Postgres error 500" },
      { status: 502, code: "http_error", message: "OpenRouter 502" },
      { status: 504, code: "timeout", message: "Gateway timeout 504" },
    ];
    for (const c of cases) {
      const result = formatUserError(c);
      expect(result.length).toBeGreaterThan(10);
      expect(result).not.toMatch(LEAK_PATTERN);
    }
  });

  it("preserves already-clean user-facing server messages", () => {
    expect(isCleanUserMessage("Health ingest is off.")).toBe(true);
    expect(formatUserError({ status: 503, code: "unavailable", message: "Health ingest is off." }))
      .toBe("Health ingest is off.");
    expect(formatUserError({ status: 410, message: "This recipe was withdrawn. Choose another for a new plan." }))
      .toBe("This recipe was withdrawn. Choose another for a new plan.");
  });

  it("maps browser network errors and stack traces cleanly via formatUnknownError", () => {
    expect(formatUnknownError(new TypeError("Failed to fetch"))).toMatch(/Check your internet connection/i);
    expect(formatUnknownError(new TypeError("Load failed"))).toMatch(/Check your internet connection/i);
    const networkErr = new Error("NetworkError when attempting to fetch resource.");
    networkErr.name = "NetworkError";
    expect(formatUnknownError(networkErr)).toMatch(/Check your internet connection/i);
    const timeoutErr = new Error("signal timed out");
    timeoutErr.name = "TimeoutError";
    expect(formatUnknownError(timeoutErr)).toMatch(/took too long/i);

    const stackErr = new Error("TypeError: Cannot read properties of undefined\n    at foo.ts:10:2");
    expect(formatUnknownError(stackErr, { fallback: "Could not save." })).toBe("Could not save.");
  });
});

describe("web UI surfaces never leak raw HTTP status codes or rate_limited seconds", () => {
  it("NativeAppleHealthCard rewrites a legacy native 429 status into calm JADOS copy", async () => {
    window.jadasNative = { isNativeIOS: true, getHealthStatus: vi.fn() };
    render(createElement(NativeAppleHealthCard));
    await act(async () => {
      window.dispatchEvent(new CustomEvent("jadas:health-status", {
        detail: {
          authorized: true,
          syncing: false,
          status: "Server answered 429 rate_limited: Too many requests. Try again in 2837 s.",
        },
      }));
    });
    const text = screen.getByText(/Apple Health synced several times recently/i).textContent ?? "";
    expect(text).toBe("Apple Health synced several times recently — try again in about 47 minutes.");
    expect(text).not.toMatch(LEAK_PATTERN);
  });

  it("HealthSourcesSheet rewrites 429 rate_limited and 503 responses without leaking status codes", async () => {
    healthMocks.connect.mockRejectedValueOnce(
      new HealthRequestError(429, "rate_limited", "Too many requests. Try again in 2837 s.", 2837),
    );
    render(
      createElement(
        MotionConfig,
        { reducedMotion: "always" },
        createElement(HealthSourcesSheet, { onClose: () => {}, onChanged: () => {}, sources: [] }),
      ),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect Oura" }));
    });
    const alert = screen.getByRole("alert").textContent ?? "";
    expect(alert).toBe("Apple Health synced several times recently — try again in about 47 minutes.");
    expect(alert).not.toMatch(LEAK_PATTERN);

    healthMocks.connect.mockRejectedValueOnce(new HealthRequestError(503, "rate_limit_unavailable", null));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect Oura" }));
    });
    const secondAlert = screen.getByRole("alert").textContent ?? "";
    expect(secondAlert).not.toMatch(LEAK_PATTERN);
  });

  it("shopping, recipe search, and media upload clients omit raw HTTP status numbers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ error: "rate_limited", message: "Too many requests. Try again in 2837 s." }),
      { status: 429, headers: { "content-type": "application/json", "retry-after": "2837" } },
    )));

    const rejectedMessage = async (promise: Promise<unknown>): Promise<string> => {
      try {
        await promise;
        throw new Error("Expected promise to reject");
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    };

    const shopMessage = await rejectedMessage(listShoppingPeriods());
    expect(shopMessage).toContain("about 47 minutes");
    expect(shopMessage).not.toMatch(LEAK_PATTERN);

    const recipeMessage = await rejectedMessage(searchCatalogRecipes(
      { query: "chicken" },
      new AbortController().signal,
    ));
    expect(recipeMessage).toContain("about 47 minutes");
    expect(recipeMessage).not.toMatch(LEAK_PATTERN);

    const uploadMessage = await rejectedMessage(uploadMediaToSignedUrl(
      "https://storage.example/upload",
      new Blob(["img"]),
      "image/jpeg",
      vi.fn(async () => new Response("", { status: 503 })) as unknown as typeof fetch,
    ));
    expect(uploadMessage).not.toMatch(LEAK_PATTERN);
  });
});
