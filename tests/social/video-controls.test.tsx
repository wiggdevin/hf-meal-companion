// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import PostMediaCard from "@/components/social/PostMediaCard";
import { makePost } from "./_ui-harness";

const noop = () => {};
const post = makePost({ kind: "video", mimeType: "video/mp4", mediaUrl: "https://media.example.test/clip.mp4", durationSec: 20 });

describe("Video post controls", () => {
  // The card loads the player on first use, which can take longer than a findBy waits.
  beforeAll(async () => { await import("@/components/social/FeedVideoPlayer"); });
  afterEach(cleanup);
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue(undefined);
  });

  const card = (active: boolean) => (
    <PostMediaCard post={post} active={active} viewerProfileId="prof-1" onLike={noop} onSaveRecipe={noop} onToggleFollow={noop}
      onBlock={noop} onReport={noop} onWithdraw={noop} />
  );

  it("keeps the controls out of the background layer, where the caption and the action rail cover them", async () => {
    const { container } = render(card(true));
    const unmute = await screen.findByRole("button", { name: "Unmute video" });
    const background = container.querySelector(".post-video-bg");
    expect(background?.querySelector("video")).not.toBeNull();
    for (const control of [unmute, screen.getByRole("button", { name: "Pause video" }), screen.getByLabelText("Scrub story")]) {
      expect(background?.contains(control)).toBe(false);
      expect(control.closest(".media-card > .media-card-layer")).not.toBeNull();
    }

    fireEvent.click(unmute);
    expect(await screen.findByRole("button", { name: "Mute video" })).toBeTruthy();
    expect(container.querySelector("video")?.muted).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Pause video" }));
    expect(await screen.findByRole("button", { name: "Play video" })).toBeTruthy();
  });

  it("keeps the space of the controls when the post is not the active one, in a card that can grow to hold them", async () => {
    const { container, rerender } = render(card(false));
    const controls = (await screen.findByLabelText("Scrub story")).closest(".post-video-transport");
    expect(controls?.classList.contains("invisible")).toBe(true);
    // A small phone needs more height than 4:5. A card that is a scroll container cannot grow and cuts the controls off.
    expect(container.querySelector(".post-media-card")?.classList.contains("overflow-clip!")).toBe(true);
    rerender(card(true));
    expect(container.querySelector(".post-video-transport")).toBe(controls);
    expect(controls?.classList.contains("invisible")).toBe(false);
  });

  it("puts the clock back to the start when a paused video is loaded again", async () => {
    const { container, rerender } = render(card(true));
    await screen.findByLabelText("Scrub story");
    const seek = (seconds: number) => {
      const video = container.querySelector("video")!;
      Object.defineProperty(video, "currentTime", { configurable: true, value: seconds });
      fireEvent.timeUpdate(video);
    };
    seek(10.6);
    expect(container.querySelector("time")?.textContent).toBe("0:10");
    rerender(card(false));
    rerender(card(true));
    fireEvent.durationChange(container.querySelector("video")!);
    expect(container.querySelector("time")?.textContent).toBe("0:00");
  });
});
