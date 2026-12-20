// @vitest-environment jsdom
/**
 * JB-020: Community intro rules line renders in full without single-line truncation on 320px/390px phones.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeMe, mockSocialFetch, setupSocialUi, UI_USER_1 } from "./_ui-harness";

const EXACT_INTRO_LINE = "18+ only · Food, Fitness & Health · Swimwear OK · Zero Shaming (4.5+ JADOS Spectrum)";

setupSocialUi(UI_USER_1, { ready: true });

describe("JB-020: Community intro rules line shows in full on phones", () => {
  it("renders the exact rules wording in a wrapping block with no truncating or nowrap classes", async () => {
    mockSocialFetch({ profileGet: () => Response.json(makeMe({ adultVerified: false, hasProfile: false, socialOptedIn: false, profile: null, badges: [] })) });
    render(<CommunityWorkspace />);
    await screen.findByRole("heading", { name: "Join JADOS Community" });
    const intro = screen.getByText(EXACT_INTRO_LINE);
    expect(intro.textContent?.trim()).toBe(EXACT_INTRO_LINE);

    for (let node: HTMLElement | null = intro; node && node.tagName !== "MAIN"; node = node.parentElement) {
      const classes = node.className.split(/\s+/).filter(Boolean);
      for (const banned of ["truncate", "whitespace-nowrap", "text-ellipsis", "overflow-hidden"]) {
        expect(classes).not.toContain(banned);
      }
      expect(classes.some((cls) => cls.startsWith("line-clamp-"))).toBe(false);
    }
  });
});
