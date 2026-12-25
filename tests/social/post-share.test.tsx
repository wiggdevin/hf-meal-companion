// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PostDraft from "@/components/social/PostDraft";
import type { PostDraftBlockV1 } from "@/lib/coach/blocks/post-draft";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { makePost, mockSocialFetch, setupSocialUi, UI_USER_2 } from "./_ui-harness";

const media = vi.hoisted(() => ({ thumbnail: vi.fn(), resize: vi.fn() }));
vi.mock("@/lib/media/thumbnail-client", async (original) => ({ ...(await original<object>()), entryThumbnailUrl: media.thumbnail,
  useEntryThumbnail: (id: string) => `https://storage.test/${id}.jpg` }));
vi.mock("@/lib/media/resize", () => ({ resizeImage: media.resize }));
setupSocialUi();

type Shared = { files?: File[]; text?: string };
const share = vi.fn<(data: Shared) => Promise<void>>(), canShare = vi.fn(), writeText = vi.fn();
const give = (over: object) => { for (const [name, value] of Object.entries(over)) Object.defineProperty(navigator, name, { value, configurable: true }); };
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:photo"); URL.revokeObjectURL = vi.fn();
  media.thumbnail.mockReset().mockImplementation(async (id: string) => `https://storage.test/${id}.jpg`);
  media.resize.mockReset().mockImplementation(async () => new Blob(["small"], { type: "image/jpeg" }));
  share.mockReset().mockResolvedValue(); canShare.mockReset().mockReturnValue(true); writeText.mockReset().mockResolvedValue(undefined);
  give({ share, canShare, clipboard: { writeText } });
});
afterEach(() => { give({ share: undefined, canShare: undefined, clipboard: undefined }); });

const photo = (n: number, title: string) => ({ entryId: `3f1b1a2c-0000-4000-8000-00000000000${n}`, date: "2026-09-18", at: `12:0${n}`, title });
const block = (over: Partial<PostDraftBlockV1> = {}): PostDraftBlockV1 =>
  ({ kind: "post_draft", v: 1, id: "card-1", caption: "Friday lunch.", photos: [photo(1, "Chicken breast"), photo(2, "White rice")], place: "other", ...over });
const pictures = () => {
  const spy = mockSocialFetch({ postsPost: (body) => Response.json({ post: makePost({ caption: String(body.caption) }) }, { status: 201 }) }), answer = globalThis.fetch;
  vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => String(args[0]).startsWith("https://storage.test/")
    ? { ok: true, blob: async () => new Blob(["meal"], { type: "image/png" }) } : answer(...args));
  return (part: string) => spy.mock.calls.filter(([url]) => String(url).includes(part));
};
const show = async (b = block()) => { await act(async () => { render(<PostDraft block={b} />); }); };
const tap = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };
const failing = (name: string) => Object.assign(new Error("no"), { name });

describe("a post for another app", () => {
  it("opens the share menu with the words and the photo they see, and asks nothing of Community", async () => {
    const asked = pictures(); await show(); expect(screen.queryByRole("button", { name: "Publish" })).toBeNull(); expect(share).not.toHaveBeenCalled();
    await tap("White rice, Fri, Sep 18, 12:02"); fireEvent.change(screen.getByLabelText("Caption"), { target: { value: " Friday lunch, with rice. " } }); await tap("Share");
    expect(media.thumbnail).toHaveBeenLastCalledWith(photo(2, "").entryId); const { files, text } = share.mock.calls[0][0]; expect(text).toBe("Friday lunch, with rice.");
    expect(files!.map((f) => [f.name, f.type, f.size])).toEqual([["photo.png", "image/png", 4]]); expect(writeText).toHaveBeenCalledWith("Friday lunch, with rice."); expect(asked("/api/social")).toHaveLength(0);
    expect(screen.queryByText("Published in Community")).toBeNull();
  });
  it("draws a photo of their phone again first, so that only the picture leaves the phone", async () => {
    pictures(); await show(); const file = new File(["big, with a place in it"], "beach.jpg", { type: "image/jpeg" });
    await act(async () => { fireEvent.change(screen.getByLabelText("Photo from my phone"), { target: { files: [file] } }); }); await tap("Share");
    expect(media.resize).toHaveBeenCalledWith(file); expect(share.mock.calls[0][0].files!.map((f) => [f.name, f.size])).toEqual([["photo.jpg", 5]]);
  });
  it("shares only the words without a photo, and cannot share nothing", async () => {
    pictures(); await show(block({ photos: [] })); expect(screen.queryByText(/Some apps take only the photo/)).toBeNull(); fireEvent.change(screen.getByLabelText("Caption"), { target: { value: " Friday. " } }); await tap("Share"); expect(share.mock.calls).toEqual([[{ text: "Friday." }]]);
    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "  " } }); expect(screen.getByRole<HTMLButtonElement>("button", { name: "Share" }).disabled).toBe(true);
  });
  it("says so when the browser shares only words", async () => {
    pictures(); canShare.mockReturnValue(false); await show(); await tap("Share"); expect(share.mock.calls).toEqual([[{ text: "Friday lunch." }]]); expect(screen.getByText("This browser shares only the words, not the photo.")).toBeTruthy();
  });
  it("says nothing when they close the menu, and can be tapped again", async () => {
    pictures(); await show();
    for (const name of ["AbortError", "InvalidStateError"]) { share.mockRejectedValueOnce(failing(name)); await tap("Share"); expect(screen.queryByRole("alert")).toBeNull(); }
    share.mockReturnValueOnce(new Promise(() => undefined)); await tap("Share"); await tap("Share"); expect(share).toHaveBeenCalledTimes(4); expect(media.thumbnail).toHaveBeenCalledTimes(1);
    await tap("White rice, Fri, Sep 18, 12:02"); await tap("Share"); expect(media.thumbnail).toHaveBeenLastCalledWith(photo(2, "").entryId);
  });
  it("opens the menu once for two taps while the photo loads", async () => {
    let go!: (url: string) => void; pictures(); media.thumbnail.mockImplementationOnce(() => new Promise((ok) => { go = ok; })); await show();
    const button = screen.getByRole("button", { name: "Share" }); await act(async () => { fireEvent.click(button); fireEvent.click(button); }); await act(async () => { go("https://storage.test/a.jpg"); }); expect(share).toHaveBeenCalledTimes(1);
  });
  it("asks for a second tap when the photo took too long, and stops there", async () => {
    pictures(); await show(); share.mockRejectedValue(failing("NotAllowedError")); await tap("Share"); expect(screen.getByText("Your photo is ready. Tap Share again.")).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
    await tap("Share"); expect(screen.getByRole("alert").textContent).toContain("Could not open the share menu."); expect(media.thumbnail).toHaveBeenCalledTimes(1);
  });
  it("says why there is no photo, and does not open the menu", async () => {
    pictures(); media.thumbnail.mockResolvedValueOnce(null); await show(); await tap("Share"); expect(screen.getByRole("alert").textContent).toContain("That photo could not be loaded."); expect(share).not.toHaveBeenCalled();
  });
  it("copies the words where there is no share menu", async () => {
    give({ share: undefined }); pictures(); await show(); await tap("Copy the caption"); expect(writeText).toHaveBeenCalledWith("Friday lunch."); expect(screen.getByText("The caption is copied.")).toBeTruthy();
    writeText.mockRejectedValueOnce(new Error("no")); await tap("Copy the caption"); expect(screen.getByRole("alert").textContent).toContain("Could not copy the caption.");
  });
  it("gives nothing away when another person signed in", async () => {
    let go!: (url: string) => void; pictures(); media.thumbnail.mockImplementationOnce(() => new Promise((ok) => { go = ok; })); await show(); await tap("Share");
    unbindAccount(); bindAccount(UI_USER_2); await act(async () => { go("https://storage.test/a.jpg"); }); expect(share).not.toHaveBeenCalled(); writeText.mockClear(); await tap("Share"); expect(share).not.toHaveBeenCalled(); expect(writeText).not.toHaveBeenCalled(); expect(media.thumbnail).toHaveBeenCalledTimes(1);
  });
});

describe("a post for Community", () => {
  it("can go to another app too, before and after it is published, with what was published", async () => {
    pictures(); await show(block({ place: undefined })); await tap("White rice, Fri, Sep 18, 12:02"); await tap("Share in another app"); expect(share).toHaveBeenCalledTimes(1);
    await tap("Publish"); await screen.findByText("Published in Community"); await tap("Share in another app"); expect(share.mock.calls[1][0]).toMatchObject({ text: "Friday lunch." }); expect(share.mock.calls[1][0].files).toHaveLength(1);
    expect(media.thumbnail).toHaveBeenLastCalledWith(photo(2, "").entryId); cleanup(); await show(block({ place: undefined }));
    expect(screen.getByText("Published in Community")).toBeTruthy(); expect(screen.queryByRole("button", { name: "Share in another app" })).toBeNull(); // Which photo they took is not known any more.
  });
});
