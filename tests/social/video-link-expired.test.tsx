// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FeedVideoPlayer from "@/components/social/FeedVideoPlayer";
import { makePost, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const link = (n: number) => `https://media.example.test/clip.mp4?token=${n}`;
const post = makePost({ id: "clip", kind: "video", mimeType: "video/mp4", mediaUrl: link(1) });
const video = () => screen.getByLabelText<HTMLVideoElement>("Video post by @peer_chef");
const LOST = "This video could not load.";

/** Each request for the author's posts signs a new link, as the server does. */
function serverSigns(answer: (n: number) => Response = (n) => Response.json({ items: [makePost({ id: "other" }), { ...post, mediaUrl: link(n) }] })) {
  let n = 1;
  const spy = vi.fn(async (_input: RequestInfo | URL) => answer(++n));
  vi.stubGlobal("fetch", spy);
  return spy;
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue(undefined);
});

describe("a video whose link has expired", () => {
  it("gets a new link by itself, each time a link has expired", async () => {
    const spy = serverSigns(), clock = vi.spyOn(Date, "now").mockReturnValue(10_000_000);
    render(<FeedVideoPlayer post={post} active />);
    fireEvent.error(video());
    await waitFor(() => expect(video().getAttribute("src")).toBe(link(2)));
    expect(String(spy.mock.calls[0][0])).toBe("/api/social/posts?authorHandle=peer_chef&kind=video&limit=50");
    expect(screen.queryByText(LOST)).toBeNull();

    fireEvent.loadedData(video());
    clock.mockReturnValue(10_000_000 + 5 * 60_000);
    fireEvent.error(video());
    await waitFor(() => expect(video().getAttribute("src")).toBe(link(3)));
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("stops after one new link for a damaged file that starts and then fails", async () => {
    const spy = serverSigns();
    render(<FeedVideoPlayer post={post} active />);
    fireEvent.error(video());
    await waitFor(() => expect(video().getAttribute("src")).toBe(link(2)));
    fireEvent.loadedData(video());
    fireEvent.error(video());
    expect((await screen.findByRole("status")).textContent).toBe(LOST);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("keeps a video paused that the person paused while the new link was on its way", async () => {
    serverSigns();
    render(<FeedVideoPlayer post={post} active />);
    fireEvent.error(video());
    fireEvent.click(screen.getByRole("button", { name: "Pause video" }));
    const play = vi.mocked(HTMLMediaElement.prototype.play), pause = vi.mocked(HTMLMediaElement.prototype.pause);
    play.mockClear();
    pause.mockClear();
    await waitFor(() => expect(video().getAttribute("src")).toBe(link(2)));
    await waitFor(() => expect(pause).toHaveBeenCalled());
    expect(play).not.toHaveBeenCalled();
  });

  it("asks only once for a video that this phone cannot play, says so, and tries again on a tap", async () => {
    const spy = serverSigns();
    render(<FeedVideoPlayer post={post} active />);
    fireEvent.error(video());
    await waitFor(() => expect(video().getAttribute("src")).toBe(link(2)));
    fireEvent.error(video());
    expect((await screen.findByRole("status")).textContent).toBe(LOST);
    expect(spy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(video().getAttribute("src")).toBe(link(3)));
    fireEvent.loadedData(video());
    expect(screen.queryByText(LOST)).toBeNull();
    expect(screen.getByRole("button", { name: "Pause video" })).toBeTruthy();
  });

  it.each([
    ["the server does not answer", () => Response.json({ error: "social_unavailable" }, { status: 503 })],
    ["the post is gone", () => Response.json({ items: [] })],
  ])("says so when %s", async (_why, answer) => {
    serverSigns(answer);
    render(<FeedVideoPlayer post={post} active />);
    fireEvent.error(video());
    expect((await screen.findByRole("status")).textContent).toBe(LOST);
  });

  it("uses the link of a feed that was loaded again, not the older one it asked for", async () => {
    serverSigns();
    const { rerender } = render(<FeedVideoPlayer post={post} active />);
    fireEvent.error(video());
    await waitFor(() => expect(video().getAttribute("src")).toBe(link(2)));
    rerender(<FeedVideoPlayer post={{ ...post, mediaUrl: link(9) }} active />);
    expect(video().getAttribute("src")).toBe(link(9));
  });
});
