// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import { makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();
beforeEach(() => { URL.createObjectURL = vi.fn(() => "blob:photo"); URL.revokeObjectURL = vi.fn(); });

const photo = (name: string) => new File(["picture"], name, { type: "image/jpeg", lastModified: 1_766_000_000_000 });
const caption = (value: string) => fireEvent.change(screen.getByLabelText("Caption"), { target: { value } });
const choose = (file: File) => fireEvent.change(screen.getByLabelText("Choose image or video"), { target: { files: [file] } });
const publish = () => fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

/** Answers "publish" from a list, one answer for each time it is sent. Uploads work, each under a new name, as on the server. */
function server(answers: (() => Response)[]) {
  const sent: { requestId: string; mediaPath: string | null }[] = [];
  let uploads = 0;
  const fetchSpy = mockSocialFetch({
    uploadUrlPost: () => Response.json({ bucket: "social-media", path: `prof-1/${(uploads += 1)}.jpg`, signedUrl: "https://signed.local/up", token: null }),
    postsPost: (body) => { sent[sent.length] = body as (typeof sent)[number]; return answers[sent.length - 1](); },
  });
  return { sent, fetchSpy };
}
const lost = () => { throw new TypeError("Failed to fetch"); };
const saved = () => Response.json({ post: makePost() }, { status: 201 });
const removed = () => Response.json({ error: "post_removed", message: "That post was taken down. Publish again to post it anew." }, { status: 409 });
const open = () => { const done = vi.fn(); render(<PostComposerSheet onClose={() => {}} onPublished={done} />); return done; };

describe("Publish after an answer that was lost", () => {
  it("sends the same id for the same draft and photo, though the photo is uploaded again", async () => {
    const { sent } = server([lost, saved]), done = open();
    choose(photo("bowl.jpg")); caption("Rice bowl"); publish();
    await screen.findByRole("alert");
    publish();
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(sent).toHaveLength(2);
    expect(sent[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[1].requestId).toBe(sent[0].requestId);
    expect(sent.map((s) => s.mediaPath)).toEqual(["prof-1/1.jpg", "prof-1/2.jpg"]);
  });

  it("sends a new id once the words or the photo changed, and for the same draft after it was saved", async () => {
    const { sent } = server([lost, lost, lost, saved, saved]), done = open();
    const again = async () => {
      const n = sent.length;
      publish();
      await waitFor(() => expect(sent).toHaveLength(n + 1));
      await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Publish post" }).disabled).toBe(false));
    };
    choose(photo("bowl.jpg")); caption("Lunch"); await again();
    caption("Lunch today"); await again();
    choose(photo("plate.jpg")); await again();
    await again(); await again();
    expect(done).toHaveBeenCalledTimes(2);
    const ids = sent.map((s) => s.requestId);
    expect(ids[3]).toBe(ids[2]);
    expect(new Set(ids).size).toBe(4);
  });

  it("posts anew after the person took the first one down", async () => {
    const { sent } = server([lost, removed, saved]), done = open();
    caption("Cook on Sunday"); fireEvent.click(screen.getByRole("button", { name: "Tip" }));
    publish(); await screen.findByRole("alert");
    publish(); await screen.findByText("That post was taken down. Publish again to post it anew.");
    publish(); await waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(sent[1].requestId).toBe(sent[0].requestId);
    expect(sent[2].requestId).not.toBe(sent[0].requestId);
  });
});
