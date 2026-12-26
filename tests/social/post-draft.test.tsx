// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PostDraft from "@/components/social/PostDraft";
import type { PostDraftBlockV1 } from "@/lib/coach/blocks/post-draft";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { makeMe, makePost, mockSocialFetch, setupSocialUi, UI_USER_1, UI_USER_2, type FetchHandlers } from "./_ui-harness";

const media = vi.hoisted(() => ({ thumbnail: vi.fn(), resize: vi.fn() }));
vi.mock("@/lib/media/thumbnail-client", async (original) => ({ ...(await original<object>()), entryThumbnailUrl: media.thumbnail,
  useEntryThumbnail: (id: string) => `https://storage.test/${id}.jpg` }));
vi.mock("@/lib/media/resize", () => ({ resizeImage: media.resize }));
setupSocialUi();
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:photo"); URL.revokeObjectURL = vi.fn();
  media.thumbnail.mockReset().mockImplementation(async (id: string) => `https://storage.test/${id}.jpg`);
  media.resize.mockReset().mockImplementation(async () => new Blob(["small"], { type: "image/jpeg" }));
});

const photo = (n: number, title: string) => ({ entryId: `3f1b1a2c-0000-4000-8000-00000000000${n}`, date: "2026-09-18", at: `12:0${n}`, title });
const block = (over: Partial<PostDraftBlockV1> = {}): PostDraftBlockV1 =>
  ({ kind: "post_draft", v: 1, id: "card-1", caption: "Friday lunch.", photos: [photo(1, "Chicken breast"), photo(2, "White rice")], ...over });
type Sent = { kind: string; caption: string; tribe: string; mediaPath?: string; mimeType?: string; requestId: string };
/** Answers "publish" from a list, one for each time it is sent; after that every post is saved. */
function server(answers: (() => Response | Promise<Response>)[] = [], handlers: FetchHandlers = {}) {
  const sent: Sent[] = [];
  const spy = mockSocialFetch({
    uploadUrlPost: () => Response.json({ bucket: "social-media", path: "prof-1/up.jpg", signedUrl: "https://signed.local/up", token: null }),
    postsPost: (body) => {
      sent[sent.length] = body as Sent;
      return answers[sent.length - 1]?.() ?? Response.json({ post: makePost({ id: "post-9", caption: String(body.caption) }) }, { status: 201 });
    }, ...handlers,
  });
  const calls = (part: string, method = "GET") => spy.mock.calls.filter(([url, init]) => String(url).includes(part) && (init?.method ?? "GET") === method);
  return { sent, calls };
}
const refused = (status: number, error: string, message = "") => () => Response.json({ error, message }, { status });
const show = async (b = block()) => { await act(async () => { render(<PostDraft block={b} />); }); };
const tap = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };
const write = (value: string) => fireEvent.change(screen.getByLabelText("Caption"), { target: { value } });

describe("the post on the card", () => {
  it("publishes the words and the photo they see, only on their tap", async () => {
    const { sent, calls } = server(); await show();
    expect(screen.getByText(/Everyone in Community sees it, from @me_jadas/)).toBeTruthy(); expect(sent).toHaveLength(0); expect(calls("upload-url", "POST")).toHaveLength(0);
    await tap("White rice, Fri, Sep 18, 12:02"); expect(screen.getByRole("button", { name: "White rice, Fri, Sep 18, 12:02" }).getAttribute("aria-pressed")).toBe("true");
    write("  Friday lunch, with rice. "); await tap("Publish"); await screen.findByText("Published in Community");
    expect(media.thumbnail).toHaveBeenCalledWith(photo(2, "").entryId); expect(calls("signed.local", "PUT")).toHaveLength(1);
    expect(sent).toEqual([{ kind: "photo", caption: "Friday lunch, with rice.", tribe: "sweet", mediaPath: "prof-1/up.jpg", mimeType: "image/jpeg", requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull(); expect(screen.getByRole("link", { name: "Open Community" }).getAttribute("href")).toBe("/community");
  });
  it("takes a photo of their phone, made small first, or no photo", async () => {
    const { sent, calls } = server(); await show();
    const file = new File(["big"], "beach.jpg", { type: "image/jpeg" });
    await act(async () => { fireEvent.change(screen.getByLabelText("Photo from my phone"), { target: { files: [file] } }); });
    expect(screen.getByRole("img", { name: "The photo from your phone" }).getAttribute("src")).toBe("blob:photo");
    await tap("Publish"); await screen.findByText("Published in Community");
    expect(media.resize).toHaveBeenCalledWith(file); expect(calls("signed.local", "PUT")[0][1]!.body).toBe(await media.resize.mock.results[0].value); expect(sent[0]).toMatchObject({ kind: "photo", mediaPath: "prof-1/up.jpg" });
    cleanup(); await show(block({ id: "card-2" })); await tap("No photo"); expect(screen.queryByRole("img")).toBeNull();
    await tap("Publish"); await screen.findByText("Published in Community"); expect(sent[1]).toMatchObject({ kind: "tip", caption: "Friday lunch." }); expect(sent[1].mediaPath).toBeUndefined();
  });
  it("says that the days they named have no photo", async () => {
    server(); await show(block({ photos: [], noPhoto: true })); expect(screen.getByText("No meal was logged with a photo on those days.")).toBeTruthy(); cleanup(); await show(block({ photos: [] })); expect(screen.queryByText(/No meal was logged/)).toBeNull();
  });
  it("cannot publish without words", async () => {
    server(); await show(); write("   "); expect(screen.getByRole<HTMLButtonElement>("button", { name: "Publish" }).disabled).toBe(true);
  });
});

describe("a post that does not go through", () => {
  it("says so, keeps the words, and asks for the same post again: one card makes one post", async () => {
    const { sent } = server([() => { throw new TypeError("Failed to fetch"); }, () => Response.json({ post: makePost({ caption: "Friday lunch.", kind: "photo", mediaUrl: "https://storage.test/public.jpg" }) }, { status: 201 })]);
    await show(); await tap("Publish"); expect((await screen.findByRole("alert")).textContent).toContain("Check your connection"); write("Friday lunch, again"); await tap("No photo"); await tap("Publish"); await screen.findByText("Published in Community");
    expect(sent.map((s) => s.caption)).toEqual(["Friday lunch.", "Friday lunch, again"]); expect(sent[1].requestId).toBe(sent[0].requestId);
    // What the server published the first time, not what they changed later.
    expect(screen.getByText("Friday lunch.")).toBeTruthy(); expect(screen.getByRole("img", { name: "The published photo" }).getAttribute("src")).toBe("https://storage.test/public.jpg");
    cleanup(); await show(block({ id: "card-2" })); await tap("Publish"); await screen.findByText("Published in Community"); expect(sent[2].requestId).not.toBe(sent[0].requestId);
  });
  it("sends it once when they tap twice", async () => {
    let answer!: (r: Response) => void; const { sent } = server([() => new Promise((ok) => { answer = ok; })]); await show();
    const button = screen.getByRole("button", { name: "Publish" }); await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    await waitFor(() => expect(sent).toHaveLength(1)); await act(async () => { answer(Response.json({ post: makePost() }, { status: 201 })); });
    await screen.findByText("Published in Community"); expect(sent).toHaveLength(1);
  });
  it("says why it was refused, or why there is no picture", async () => {
    const { sent } = server([refused(422, "jadas_quality_gate", "Show the food in the picture.")]); await show(); await tap("Publish"); expect((await screen.findByRole("alert")).textContent).toContain("Show the food in the picture.");
    media.thumbnail.mockResolvedValueOnce(null); await tap("Publish"); expect((await screen.findByRole("alert")).textContent).toContain("That photo could not be loaded.");
    media.resize.mockRejectedValueOnce(new Error("decode")); await act(async () => { fireEvent.change(screen.getByLabelText("Photo from my phone"), { target: { files: [new File(["x"], "x.heic")] } }); });
    expect(screen.queryByRole("alert")).toBeNull(); await tap("Publish"); expect((await screen.findByRole("alert")).textContent).toContain("Choose a JPEG, PNG or WebP photo."); expect(sent).toHaveLength(1);
  });
});

describe("who can publish", () => {
  it("sends people who did not join to Community first", async () => {
    for (const me of [makeMe({ adultVerified: false }), makeMe({ socialOptedIn: false }), makeMe({ profile: null })]) {
      server([], { profileGet: () => Response.json(me) }); await show(); expect(screen.getByText(/Community is for adults who joined it/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Publish" })).toBeNull(); expect(screen.getByRole("link", { name: "Open Community" })).toBeTruthy(); cleanup();
    }
  });
  it("asks again on the tap when it could not ask before, and hears when they left since", async () => {
    let answers = [refused(503, "down")(), Response.json(makeMe({ socialOptedIn: false }))];
    const { sent } = server([refused(403, "social_opt_in_required")], { profileGet: () => answers.shift()! }); await show();
    await tap("Publish"); await screen.findByText(/Community is for adults who joined it/); expect(screen.queryByRole("alert")).toBeNull(); expect(sent).toHaveLength(0);
    cleanup(); answers = [Response.json(makeMe())]; await show(); await tap("Publish"); await screen.findByText(/Community is for adults who joined it/); expect(sent).toHaveLength(1);
  });
});

describe("after it is published", () => {
  it("still says so when the chat is opened again, can take it down, and stays down", async () => {
    const down = vi.fn(() => Response.json({ ok: true, id: "post-9", status: "removed" })), { sent, calls } = server([], { postDelete: down });
    await show(); await tap("Publish"); await screen.findByText("Published in Community"); cleanup(); await show();
    expect(screen.getByText("Published in Community")).toBeTruthy(); expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    await tap("Take it down"); expect(down).not.toHaveBeenCalled(); expect(screen.getByText(/Everyone stops seeing it/)).toBeTruthy(); await tap("Keep it"); await tap("Take it down"); expect(down).not.toHaveBeenCalled();
    await tap("Take it down"); await screen.findByText("You took this post down"); expect(calls("/api/social/posts/post-9", "DELETE")).toHaveLength(1);
    cleanup(); await show(); expect(screen.getByText("You took this post down")).toBeTruthy(); expect(screen.queryAllByRole("button")).toHaveLength(0); expect(sent).toHaveLength(1);
  });
  it("shows it as taken down when that happened on another phone", async () => {
    server([refused(409, "post_removed", "That post was taken down.")]); await show(); await tap("Publish"); await screen.findByText("You took this post down");
  });
  it("keeps it published when it could not be taken down", async () => {
    server([], { postDelete: refused(503, "down") }); await show(); await tap("Publish"); await screen.findByText("Published in Community");
    await tap("Take it down"); await tap("Take it down"); await screen.findByRole("alert"); expect(screen.getByText("Published in Community")).toBeTruthy();
  });
  it("remembers the newest fifty", async () => {
    server(); for (let i = 0; i < 51; i += 1) { await show(block({ id: `card-${i}`, photos: [] })); await tap("Publish"); await screen.findByText("Published in Community"); cleanup(); }
    await show(block({ id: "card-0" })); expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy(); cleanup();
    await show(block({ id: "card-1" })); expect(screen.getByText("Published in Community")).toBeTruthy();
  });
});

describe("two people on one phone", () => {
  it("never sends the post of one under the name of the other", async () => {
    for (const hold of ["photo", "upload"] as const) {
      let go!: () => void; const held = new Promise<void>((ok) => { go = ok; }), { sent, calls } = server(), answer = globalThis.fetch;
      vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => { if (hold === "upload" && String(args[0]).includes("signed.local")) await held; return answer(...args); });
      if (hold === "photo") media.thumbnail.mockImplementationOnce(async () => { await held; return "https://storage.test/a.jpg"; });
      media.thumbnail.mockClear(); await show(block({ id: hold })); await tap("Publish");
      await waitFor(() => expect(hold === "photo" ? media.thumbnail.mock.calls : calls("upload-url", "POST")).not.toHaveLength(0)); unbindAccount(); bindAccount(UI_USER_2); await act(async () => { go(); }); await screen.findByRole("alert");
      expect(sent).toHaveLength(0); expect(calls("upload-url", "POST")).toHaveLength(hold === "photo" ? 0 : 1); cleanup(); unbindAccount(); bindAccount(UI_USER_1);
    }
    const { sent } = server(); await show(block({ id: "open", photos: [] })); unbindAccount(); bindAccount(UI_USER_2); await tap("Publish"); await screen.findByRole("alert"); expect(sent).toHaveLength(0);
  });
  it("shows each of them their own", async () => {
    server(); await show(); await tap("Publish"); await screen.findByText("Published in Community"); cleanup();
    unbindAccount(); bindAccount(UI_USER_2); await show(); expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy(); cleanup();
    unbindAccount(); bindAccount(UI_USER_1); await show(); expect(screen.getByText("Published in Community")).toBeTruthy();
  });
});
