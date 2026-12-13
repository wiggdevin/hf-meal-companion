// @vitest-environment jsdom
/**
 * JB-020: The Community intro rules line ("18+ only · Food, Fitness & Health · Swimwear OK ·
 * Zero Shaming (4.5+ JADOS Spectrum)") must render in full without single-line truncation so it
 * wraps cleanly at 320 px and 390 px, with no change to the rules wording.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const EXACT_INTRO_LINE =
  "18+ only · Food, Fitness & Health · Swimwear OK · Zero Shaming (4.5+ JADOS Spectrum)";

beforeEach(() => {
  window.localStorage.clear();
  unbindAccount();
  markAccountReady(bindAccount(USER_ID));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/social/profile")) {
      return Response.json({
        adultVerified: false,
        hasProfile: false,
        socialOptedIn: false,
        profile: null,
        badges: [],
      });
    }
    return Response.json({ circles: [], items: [], nextCursor: null });
  }));
});

afterEach(() => {
  cleanup();
  unbindAccount();
  vi.unstubAllGlobals();
});

describe("JB-020: Community intro rules line shows in full on phones", () => {
  it("renders the exact rules wording in a wrapping block with no truncating or nowrap classes", async () => {
    render(<CommunityWorkspace />);

    await screen.findByRole("heading", { name: "Join JADOS Community" });
    const intro = screen.getByText(EXACT_INTRO_LINE);
    expect(intro.textContent?.trim()).toBe(EXACT_INTRO_LINE);

    // Walk up to the enclosing card section: nothing on the line or its card wrappers may clip it
    // to a single line on 320 px / 390 px phones.
    let node: HTMLElement | null = intro;
    while (node && node.tagName !== "MAIN") {
      const classes = node.className.split(/\s+/).filter(Boolean);
      expect(classes).not.toContain("truncate");
      expect(classes).not.toContain("whitespace-nowrap");
      expect(classes).not.toContain("text-ellipsis");
      expect(classes).not.toContain("overflow-hidden");
      expect(classes.some((cls) => cls.startsWith("line-clamp-"))).toBe(false);
      node = node.parentElement;
    }
  });
});
