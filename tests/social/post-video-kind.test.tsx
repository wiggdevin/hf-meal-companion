// @vitest-environment jsdom
// An older tip, recipe or routine can have a video. The card plays it, and does not show it as a picture.
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PostMediaCard from "@/components/social/PostMediaCard";
import { makePost, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const noop = () => {};

describe("a tip with a video", () => {
  it("plays it", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const post = makePost({ kind: "tip", mediaIsVideo: true, mediaUrl: "https://media.example.test/clip.mp4" });
    const { container } = render(<PostMediaCard post={post} active viewerProfileId="prof-1" onLike={noop} onSaveRecipe={noop}
      onToggleFollow={noop} onBlock={noop} onReport={noop} onWithdraw={noop} />);
    expect((await screen.findByLabelText("Video post by @peer_chef")).getAttribute("src")).toBe(post.mediaUrl);
    expect(container.querySelector("img.media-card-bg")).toBeNull();
  });
});
