// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const composer = () => screen.queryByRole("dialog", { name: "New JADOS post" });
const caption = () => within(composer()!).getByLabelText<HTMLTextAreaElement>("Caption");
const refused = () => Response.json({ error: "social_unavailable", message: "Community is not available right now." }, { status: 503 });

async function openComposer() {
  fireEvent.click(screen.getByRole("button", { name: "Create a post" }));
  await screen.findByRole("dialog", { name: "New JADOS post" });
}

/** Publishes a tip and closes the sheet while the server is still busy. Returns the server's late answer. */
async function publishAndClose({ gone = true } = {}) {
  let answer = (_: Response) => {};
  mockSocialFetch({ postsPost: () => new Promise<Response>((resolve) => { answer = resolve; }) });
  render(<CommunityWorkspace />);
  await screen.findByText("No posts in this view yet");
  await openComposer();
  fireEvent.click(within(composer()!).getByRole("button", { name: "Tip" }));
  fireEvent.change(caption(), { target: { value: "Batch cook on Sunday" } });
  fireEvent.click(within(composer()!).getByRole("button", { name: "Publish post" }));
  fireEvent.keyDown(document, { key: "Escape" });
  // Gone from the page, not only on its way out: opened again before that, it is the same sheet with the same draft.
  if (gone) await waitFor(() => expect(document.getElementById("post-caption")).toBeNull());
  return (response: Response) => act(async () => { answer(response); });
}

describe("a post that is still being published when the composer is closed", () => {
  it("says so when it fails", async () => {
    const answer = await publishAndClose();
    expect(screen.queryByRole("alert")).toBeNull();
    await answer(refused());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("New post: Community is not available right now.");
    // The person may be far down the feed by then.
    expect(alert.className).toContain("sticky");
  });

  it("says so on the page while the sheet is still on its way out", async () => {
    const answer = await publishAndClose({ gone: false });
    await answer(refused());
    expect((await screen.findByText(/^New post:/)).closest("[role=dialog]")).toBeNull();
  });

  it("says nothing to the next account on this phone", async () => {
    const answer = await publishAndClose();
    act(() => { unbindAccount(); markAccountReady(bindAccount("00000000-0000-4000-8000-0000000000b2")); });
    await answer(refused());
    await screen.findByText("No posts in this view yet");
    expect(screen.queryByText(/^New post:/)).toBeNull();
  });

  it("does not close a second post that is being written when it succeeds", async () => {
    const answer = await publishAndClose();
    await openComposer();
    fireEvent.change(caption(), { target: { value: "A second post" } });
    await answer(Response.json({ post: makePost({ id: "late", caption: "Batch cook on Sunday" }) }, { status: 201 }));
    await screen.findByText("Batch cook on Sunday");
    expect(caption().value).toBe("A second post");
  });

  it("does not put its failure into the second post", async () => {
    const answer = await publishAndClose();
    await openComposer();
    await answer(refused());
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
    expect(within(composer()!).queryByRole("alert")).toBeNull();
  });
});

it("an open composer keeps its own error and its draft", async () => {
  mockSocialFetch({ postsPost: refused });
  render(<CommunityWorkspace />);
  await screen.findByText("No posts in this view yet");
  await openComposer();
  fireEvent.change(caption(), { target: { value: "Batch cook on Sunday" } });
  fireEvent.click(within(composer()!).getByRole("button", { name: "Publish post" }));
  expect((await within(composer()!).findByRole("alert")).textContent).toContain("Community is not available right now.");
  expect(caption().value).toBe("Batch cook on Sunday");
  expect(screen.getAllByRole("alert")).toHaveLength(1);
});
