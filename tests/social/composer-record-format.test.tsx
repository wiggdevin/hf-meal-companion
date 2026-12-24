// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import { makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

// jsdom cannot decode a video, so the frames for the review are left out.
vi.mock("@/components/social/social-client", async (original) => ({
  ...await original<typeof import("@/components/social/social-client")>(), extractVideoFrames: async () => [],
}));

setupSocialUi();

const H264 = "video/mp4;codecs=avc1.42E01E,mp4a.40.2";
const VP8 = "video/webm;codecs=vp8,opus";
const MATROSKA = "video/x-matroska;codecs=avc1,opus";

/** A browser that records `byDefault`, or the type it is asked for. */
function stubRecorder(byDefault: string, supported: string[]) {
  vi.stubGlobal("MediaRecorder", class {
    static isTypeSupported = (type: string) => supported.includes(type);
    mimeType: string; state = "inactive";
    ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null;
    constructor(_stream: unknown, options?: { mimeType?: string }) { this.mimeType = options?.mimeType ?? byDefault; }
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["clip"]) }); this.onstop?.(); }
  });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:preview") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }) },
  });
}

describe("a video recorded in the composer", () => {
  it.each([
    ["H.264 in MP4 where the browser can, not its Matroska default", MATROSKA, [MATROSKA, VP8, H264], "video/mp4"],
    ["WebM when H.264 in MP4 is not there", MATROSKA, [MATROSKA, "video/mp4", "video/webm", VP8], "video/webm"],
    ["the browser's own type when it knows none of ours", "video/webm", [], "video/webm"],
  ])("is sent as %s", async (_name, byDefault, supported, sentAs) => {
    stubRecorder(byDefault, supported);
    const uploadUrlPost = vi.fn(() => Response.json({ path: "prof-1/clip", signedUrl: "https://signed.local/clip" }));
    const postsPost = vi.fn(() => Response.json({ post: makePost() }));
    mockSocialFetch({ uploadUrlPost, postsPost });
    const onPublished = vi.fn();
    render(<PostComposerSheet onClose={vi.fn()} onPublished={onPublished} />);

    fireEvent.click(screen.getByRole("button", { name: "Record selfie video" }));
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await screen.findByRole("button", { name: "Remove media" });
    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "Lunch check-in" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(uploadUrlPost).toHaveBeenCalledWith(expect.objectContaining({ mimeType: sentAs }));
    expect(postsPost).toHaveBeenCalledWith(expect.objectContaining({ kind: "video", mimeType: sentAs }));
  });
});
