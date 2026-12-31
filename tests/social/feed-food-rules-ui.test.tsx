// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Discover from "@/components/jados/Discover";
import PostMediaCard from "@/components/social/PostMediaCard";
import { DISCOVER_ALL } from "@/lib/social/discover";
import type { MealRuleCheck } from "@/lib/social/types";
import { makePost, setupSocialUi } from "./_ui-harness";

setupSocialUi();
const BREAKS: MealRuleCheck = { level: "breaks", text: "Breaks your food rules: Peanut butter (has peanut)." };
const card = (ruleCheck?: MealRuleCheck) => render(<PostMediaCard post={makePost({ kind: "recipe", ruleCheck })} active={false} viewerProfileId="prof-1"
  onLike={vi.fn()} onSaveRecipe={vi.fn()} onToggleFollow={vi.fn()} onBlock={vi.fn()} onReport={vi.fn()} onWithdraw={vi.fn()} />);

describe("the food rule mark on a meal", () => {
  it("shows a broken rule on the picture and says which food breaks it", () => {
    card(BREAKS);
    expect(screen.getByText("Breaks your food rules")).toBeTruthy();
    expect(screen.getByText(BREAKS.text)).toBeTruthy();
  });
  it("puts only the sentence under a meal that fits or is not verified, and nothing without a mark", () => {
    const { container, unmount } = card({ level: "open", text: "Not verified for your food rules: Satay sauce." });
    expect(screen.getByText("Not verified for your food rules: Satay sauce.")).toBeTruthy();
    expect(screen.queryByText("Breaks your food rules")).toBeNull();
    unmount();
    card();
    expect(container.textContent).not.toMatch(/food rules/);
    expect(screen.queryByText(/food rules/)).toBeNull();
  });
  it("marks the tile in Discover, also in its name", () => {
    render(<Discover posts={[makePost({ id: "a", caption: "Satay", ruleCheck: BREAKS }), makePost({ id: "b", caption: "Greens" })]} query={DISCOVER_ALL} onQuery={() => {}} />);
    expect(screen.getByRole("button", { name: /^Satay.*breaks your food rules$/ }).textContent).toContain("Breaks your rules");
    expect(screen.getByRole("button", { name: /^Greens/ }).textContent).not.toContain("Breaks");
  });
});
