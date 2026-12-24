// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import { mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

type FakeStream = { live: boolean; ended?: () => void; getTracks: () => { stop: () => void }[] };
let recorders: FakeRecorder[];
let prompts: { grant: () => Promise<FakeStream>; refuse: () => Promise<void> }[];

/** Like the browser's: when every track of its stream ends, it fires onstop by itself. */
class FakeRecorder {
  mimeType = "video/webm"; state = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null;
  constructor(stream: FakeStream) { recorders.push(this); stream.ended = () => { if (this.state === "recording") this.stop(); }; }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(["clip"], { type: "video/webm" }) }); this.onstop?.(); });
  }
}

beforeEach(() => {
  recorders = []; prompts = [];
  mockSocialFetch();
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:preview") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
    getUserMedia: () => new Promise((resolve, reject) => {
      prompts.push({
        grant: async () => {
          const stream: FakeStream = { live: true, getTracks: () => [{ stop: () => { stream.live = false; stream.ended?.(); } }] };
          await act(async () => { resolve(stream); await Promise.resolve(); });
          return stream;
        },
        refuse: () => act(async () => { reject(new Error("NotAllowedError")); await Promise.resolve(); }),
      });
    }),
  } });
});

const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const openCamera = () => {
  const view = render(<PostComposerSheet onClose={vi.fn()} onPublished={vi.fn()} />);
  tap("Record selfie video");
  return view;
};

describe("the post composer's camera", () => {
  it("stays off when the sheet is closed before the camera opens", async () => {
    const view = openCamera();
    tap("Start recording");
    view.unmount();
    expect((await prompts[0].grant()).live).toBe(false);
    expect(recorders).toHaveLength(0);
  });

  it("stays off, and shows no camera error, after a switch to Upload file", async () => {
    openCamera();
    tap("Start recording");
    tap("Upload file");
    expect((await prompts[0].grant()).live).toBe(false);
    expect(recorders).toHaveLength(0);

    tap("Record selfie video");
    tap("Start recording");
    tap("Upload file");
    await prompts[1].refuse();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps one stream when Start is tapped twice, and Stop turns it off", async () => {
    openCamera();
    tap("Start recording");
    tap("Start recording");
    const streams = [await prompts[0].grant(), await prompts[1].grant()];
    expect(streams.map((s) => s.live)).toEqual([false, true]);
    tap("Stop");
    await settle();
    expect(streams.map((s) => s.live)).toEqual([false, false]);
    expect(screen.getByRole("button", { name: "Remove media" })).toBeTruthy();
  });

  it("keeps the finished clip when Stop is tapped twice", async () => {
    openCamera();
    tap("Start recording");
    const stream = await prompts[0].grant();
    tap("Stop");
    tap("Stop");
    await settle();
    expect(stream.live).toBe(false);
    expect(screen.getByRole("button", { name: "Remove media" })).toBeTruthy();
  });

  it("keeps the chosen photo when a recording is abandoned", async () => {
    render(<PostComposerSheet onClose={vi.fn()} onPublished={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Choose image or video"), {
      target: { files: [new File(["photo"], "bowl.jpg", { type: "image/jpeg" })] },
    });
    tap("Record selfie video");
    tap("Start recording");
    const stream = await prompts[0].grant();
    tap("Upload file");
    await settle();
    expect(stream.live).toBe(false);
    expect(screen.getByAltText("Selected media preview")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Photo" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("goes on recording when earlier media is removed", async () => {
    openCamera();
    tap("Start recording");
    await prompts[0].grant();
    tap("Stop");
    await settle();
    tap("Start recording");
    const second = await prompts[1].grant();
    tap("Remove media");
    await settle();
    expect(second.live).toBe(true);
    tap("Stop");
    await settle();
    expect(screen.getByRole("button", { name: "Remove media" })).toBeTruthy();
  });
});
