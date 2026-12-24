// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import PostMediaCard from "@/components/social/PostMediaCard";
import type { SocialPostView } from "@/lib/social/types";
import { makePost } from "./_ui-harness";

const noop = () => {};
const card = (over: Partial<SocialPostView>) => render(
  <PostMediaCard post={makePost(over)} active viewerProfileId="prof-1" onLike={noop} onSaveRecipe={noop} onToggleFollow={noop}
    onBlock={noop} onReport={noop} onWithdraw={noop} />,
);
// jsdom has no layout, so these read the class that clamps the text to two lines.
const clamped = (text: string) => screen.getByText(text).matches(".post-editorial-title:not(.line-clamp-none\\!), .post-editorial-caption-clamped");

afterEach(cleanup);

describe("Long captions in the feed", () => {
  const tip = `${"Cook the rice on Sunday and freeze it flat. ".repeat(8)}The sauce has sesame in it.`;

  it("opens the whole caption of a post without a recipe title, and closes it again", () => {
    card({ caption: tip });
    expect(clamped(tip)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "more" }));
    expect(clamped(tip)).toBe(false);
    // The card grows past 4:5 only while it is not a scroll container; with "hidden" the text is cut again.
    expect(screen.getByText(tip).closest(".post-media-card")?.classList.contains("overflow-clip!")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "less" }));
    expect(clamped(tip)).toBe(true);
  });

  it("offers more for a caption that needs more than two title lines, and never cuts one without it", () => {
    const { unmount } = card({ caption: "Five lunches from one tray of chicken, rice and green beans" });
    expect(screen.getByRole("button", { name: "more" })).toBeTruthy();
    unmount();

    card({ caption: "Easy Sunday prep" });
    expect(screen.queryByRole("button", { name: "more" })).toBeNull();
    expect(clamped("Easy Sunday prep")).toBe(false);
  });

  it("keeps the recipe title when the caption below it is opened", () => {
    card({ kind: "recipe", caption: tip, recipePayload: { title: "Rice bowl", ingredients: [{ name: "Rice", grams: 100 }] } });
    fireEvent.click(screen.getByRole("button", { name: "more" }));
    expect(screen.getByRole("heading", { name: "Rice bowl" })).toBeTruthy();
    expect(clamped(tip)).toBe(false);
  });
});
