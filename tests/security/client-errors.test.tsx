// @vitest-environment jsdom
/** Audit 2026-10-08 §5 / W053: allowlisted client crash reporter and app/global error recovery boundaries. */
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { CLIENT_ERROR_CODES, CLIENT_ERROR_NAMES, CLIENT_ERROR_ROUTES, classifyError, cleanReport, routePattern } from "@/lib/client-errors";
import { buildReport, installClientErrorHandlers, MAX_REPORTS_PER_LOAD, reportClientError, resetClientErrorReporterForTests }
  from "@/lib/client-error-reporter";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import AppError from "@/app/error";
import GlobalError from "@/app/global-error";

vi.mock("@/app/globals.css", () => ({}));
let send: ReturnType<typeof vi.fn>;
const bodies = (): Record<string, unknown>[] => send.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)));
const crash = () => Object.assign(new Error("secret detail sasha@example.com"),
  { digest: "d1", stack: "Error: secret\n    at Component (app/page.tsx:1:1)" });

beforeEach(() => {
  resetClientErrorReporterForTests();
  send = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", send);
  window.history.replaceState(null, "", "/foods?q=sasha@example.com#top");
});
afterEach(() => { cleanup(); resetClientErrorReporterForTests(); vi.unstubAllGlobals(); unbindAccount(); });

describe("client error allowlists, reporter, and recovery boundaries", () => {
  it("classifies errors, maps all app/**/page.tsx routes, and sanitizes reports and digests", () => {
    for (const [name, msg, code] of [
      ["ChunkLoadError", "Loading chunk 12 failed.", "chunk_load"],
      ["TypeError", "Failed to fetch dynamically imported module: /x.js", "chunk_load"],
      ["Error", "Hydration failed because the server rendered HTML didn't match", "hydration"],
      ["TypeError", "Failed to fetch", "network"], ["TypeError", "Load failed", "network"],
      ["QuotaExceededError", "anything", "quota"], ["AbortError", "The user aborted a request.", "abort"],
      ["TypeError", "Cannot read properties of undefined (reading 'kcal')", "undefined_value"],
      ["TypeError", "undefined is not an object (evaluating 'a.b')", "undefined_value"],
      ["TypeError", "x.map is not a function", "not_a_function"], ["ReferenceError", "foo is not defined", "not_defined"],
      ["Error", "Maximum update depth exceeded.", "render_loop"], ["Error", "Bad kcal for sasha@example.com: 1800", "unknown"],
    ] as const) expect(classifyError(name, msg)).toBe(code);
    for (const c of ["chunk_load", "unknown", "non_error"]) expect(CLIENT_ERROR_CODES).toContain(c);
    for (const [loc, exp] of [["https://x.test/foods?tab=eats#h", "/foods"], ["/coach/", "/coach"], ["/", "/"],
      ["/design/well", "/design/:page"], ["/day/2026-10-08", "other"], ["/sasha@example.com", "other"],
      ["/foods/extra", "other"], ["not a url \u0000", "other"]] as const) expect(routePattern(loc)).toBe(exp);

    const appDir = join(process.cwd(), "app"), pages: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (e === "page.tsx") pages.push(`/${relative(appDir, d).split(sep).join("/")}`.replace(/\/$/, ""));
      }
    };
    walk(appDir); expect(pages.length).toBeGreaterThan(5);
    for (const raw of pages) { const p = raw || "/"; expect(routePattern(p), p).toBe(p.startsWith("/design/") ? "/design/:page" : p); }
    expect(CLIENT_ERROR_ROUTES).toContain("/design/:page");

    const at = new Date("2026-10-08T00:00:00Z");
    expect(cleanReport({ name: "sasha@example.com", code: "free text 172 lb", digest: "<script>", build: "a b",
      source: "elsewhere", route: "/day/2026-10-08", at: "never", message: "secret", stack: "secret", userId: "u1" }, at))
      .toEqual({ source: "boundary", name: "Other", code: "unknown", digest: null, route: "other", build: null, at: "2026-10-08T00:00:00.000Z" });
    expect(CLIENT_ERROR_NAMES).toContain("TypeError");
    expect([cleanReport({ digest: "2349871234" }, at).digest, cleanReport({ digest: "2349871234@E394" }, at).digest])
      .toEqual(["2349871234", "2349871234@E394"]);
    for (const d of ["sashaexamplecom", "12ab", "1".repeat(40), "NEXT_REDIRECT;replace;/x"]) {
      expect(cleanReport({ digest: d }, at).digest).toBeNull();
    }
  });

  it("posts credential-free allowlisted reports, dedupes, caps per load, handles errors, and installs handlers once", () => {
    bindAccount("11111111-1111-4111-8111-111111111111");
    expect(reportClientError(Object.assign(new TypeError("Bad kcal for sasha@example.com: 1800 lb"), { digest: "77" }))).toBe(true);
    const [url, init] = send.mock.calls[0] as [string, RequestInit];
    expect([url, init.credentials, new Headers(init.headers).get("x-smc-account")]).toEqual(["/api/client-errors", "omit", null]);
    expect(Object.keys(bodies()[0]).sort()).toEqual(["at", "build", "code", "digest", "name", "route", "source"]);
    expect(bodies()[0]).toMatchObject({ source: "boundary", name: "TypeError", code: "unknown", digest: "77", route: "/foods" });
    for (const leak of ["sasha", "example.com", "1800", "kcal", "11111111", "stack", "?q", "#top"]) expect(String(init.body)).not.toContain(leak);
    reportClientError(new Error("same")); reportClientError(new Error("different text, same code"));
    expect(send).toHaveBeenCalledTimes(2);
    for (const name of ["RangeError", "SyntaxError", "ReferenceError", "URIError", "EvalError", "AbortError"]) {
      reportClientError(Object.assign(new Error("x"), { name }));
    }
    expect(send).toHaveBeenCalledTimes(MAX_REPORTS_PER_LOAD);
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("no network"); }));
    expect(() => reportClientError(new Error("a"))).not.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(() => reportClientError(new TypeError("b"))).not.toThrow();
    const nonErr = buildReport({ secret: "value" }, "unhandled-rejection");
    expect(nonErr).toMatchObject({ name: "Other", code: "non_error" });
    expect(JSON.stringify(nonErr)).not.toContain("value");

    send.mockClear(); resetClientErrorReporterForTests(); vi.stubGlobal("fetch", send);
    installClientErrorHandlers(); installClientErrorHandlers();
    window.dispatchEvent(new ErrorEvent("error"));
    expect(send).not.toHaveBeenCalled();
    window.dispatchEvent(new ErrorEvent("error", { error: new RangeError("loop"), message: "loop" }));
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new TypeError("Failed to fetch") }));
    expect(bodies().map((b) => [b.source, b.name, b.code])).toEqual([
      ["window-error", "RangeError", "unknown"], ["unhandled-rejection", "TypeError", "network"],
    ]);
  });

  it("renders safe app/global error screens, reports once, and prefers retry over reset", () => {
    const retry = vi.fn(), reset = vi.fn();
    render(<AppError error={crash()} retry={retry} reset={reset} />);
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeTruthy();
    for (const leak of ["secret", "d1", "app/page.tsx", "sasha"]) expect(document.body.textContent ?? "").not.toContain(leak);
    expect(screen.getByRole("link", { name: "Go to Today" }).getAttribute("href")).toBe("/");
    expect(send).toHaveBeenCalledTimes(1); expect(bodies()[0].source).toBe("boundary");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect([retry.mock.calls.length, reset.mock.calls.length]).toEqual([1, 0]);
    cleanup(); render(<AppError error={crash()} reset={reset} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
    const markup = renderToStaticMarkup(<GlobalError error={crash()} retry={() => {}} />);
    expect(markup).toMatch(/^<html lang="en">(<head>.*<\/head>)?<body/);
    expect(markup).toContain("Something went wrong"); expect(markup).toContain("Go to Today");
    expect(markup).not.toContain("secret");
  });
});
