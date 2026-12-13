// @vitest-environment jsdom
/**
 * A signed-out deep link keeps its fragment through sign-in (gate 02 review, finding 1). The server
 * redirect never sees a fragment, but the browser carries it onto `/sign-in?next=…#shopping`, so the
 * sign-in screen folds it back into the return path before it is validated and sent.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signInWithOtp = vi.hoisted(() => vi.fn(async (_args: { next: string }) => ({ error: null })));
vi.mock("@/lib/sign-in-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/sign-in-client")>(),
  signInAuth: () => ({ signInWithOtp }),
}));

import SignInPage from "@/app/sign-in/page";
import { signedOutHref } from "@/components/AuthGate";

const signIn = (next: string, fragment = "") => `/sign-in?next=${encodeURIComponent(next)}${fragment}`;

async function sentNext(address: string): Promise<string> {
  window.history.replaceState(null, "", address);
  render(<SignInPage />);
  const email = screen.getByRole("textbox");
  fireEvent.change(email, { target: { value: "tester@example.com" } });
  fireEvent.submit(email.closest("form")!);
  await waitFor(() => expect(signInWithOtp).toHaveBeenCalledTimes(1));
  return signInWithOtp.mock.calls[0][0].next;
}

beforeEach(() => signInWithOtp.mockClear());
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

describe("the fragment of a signed-out deep link", () => {
  it.each([
    ["/foods?from=plan", "#shopping", "/foods?from=plan#shopping"],
    ["/foods", "#recipes", "/foods#recipes"],
    ["/settings", "#goals", "/settings#goals"],
  ])("returns %s%s", async (next, fragment, want) => {
    expect(await sentNext(signIn(next, fragment))).toBe(want);
  });

  it("keeps a fragment the return path already names", async () => {
    expect(await sentNext(signIn("/foods#recipes", "#shopping"))).toBe("/foods#recipes");
  });

  it.each([
    ["an access token", "/foods", "#access_token=abc&type=bearer", "/foods"],
    ["a provider error", "/foods", "#error=access_denied", "/foods"],
    ["a fragment that is not an anchor", "/foods", "#//evil.example", "/foods"],
    ["another host", "//evil.example", "#shopping", "/"],
    ["an absolute address", "https://evil.example", "#shopping", "/"],
  ])("never carries %s", async (_name, next, fragment, want) => {
    const sent = await sentNext(signIn(next, fragment));
    expect(new URL(sent, window.location.origin).origin).toBe(window.location.origin);
    expect(sent.split("#")[0]).toBe(want);
    if (want !== "/") expect(sent).toBe(want);
  });

  it("is in the signed-out card's own link too", () => {
    expect(signedOutHref("/foods", "?from=plan", "#shopping")).toBe(signIn("/foods?from=plan#shopping"));
    expect(signedOutHref("/settings", "", "#goals")).toBe(signIn("/settings#goals"));
    expect(signedOutHref("/foods", "", "#access_token=abc")).toBe(signIn("/foods"));
  });
});
