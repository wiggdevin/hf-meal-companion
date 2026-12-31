// @vitest-environment jsdom
// A post that was started stays on the phone until it is published, under the account that wrote it.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { readUnfinished } from "@/components/social/unfinished-post";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { listAccountKeys } from "@/lib/device/account-storage";
import { makePost, mockSocialFetch, setupSocialUi, UI_USER_1, UI_USER_2, type FetchHandlers } from "./_ui-harness";

setupSocialUi(UI_USER_1, { ready: true });
beforeEach(() => { URL.createObjectURL = vi.fn(() => "blob:photo"); URL.revokeObjectURL = vi.fn(); });

const composer = () => screen.queryByRole("dialog", { name: "New JADOS post" });
const field = (label: string) => within(composer()!).getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const press = (name: string) => fireEvent.click(within(composer()!).getByRole("button", { name }));
const BACK = "Your unfinished post is back";

async function open() {
  fireEvent.click(await screen.findByRole("button", { name: "Create a post" }));
  await screen.findByRole("dialog", { name: "New JADOS post" });
}
async function close() {
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(document.getElementById("post-caption")).toBeNull());
}
async function start(handlers: FetchHandlers = {}) {
  mockSocialFetch(handlers);
  render(<CommunityWorkspace />);
  await open();
}
function switchTo(user: string) {
  act(() => { unbindAccount(); markAccountReady(bindAccount(user)); });
}

describe("an unfinished post", () => {
  it("is there again after the sheet was closed, with its type and ingredients", async () => {
    await start();
    expect(within(composer()!).queryByText(BACK)).toBeNull();
    press("Recipe");
    type("Caption", "Rice for four");
    type("Ingredient 1", "Rice");
    type("Grams", "400");
    press("+ Add ingredient");
    type("Ingredient 2", "Beans");
    type("Steps, one per line (optional)", "Rinse\nSimmer");
    await close();
    await open();
    expect(within(composer()!).getByText(BACK)).toBeTruthy();
    expect(within(composer()!).getByRole("button", { name: "Recipe" }).getAttribute("aria-pressed")).toBe("true");
    expect([field("Caption").value, field("Ingredient 1").value, field("Ingredient 2").value, field("Steps, one per line (optional)").value])
      .toEqual(["Rice for four", "Rice", "Beans", "Rinse\nSimmer"]);
    // A new row is another row.
    press("+ Add ingredient");
    type("Ingredient 3", "Lime");
    expect([field("Ingredient 1").value, field("Ingredient 3").value]).toEqual(["Rice", "Lime"]);
  });

  it("says that a photo has to be chosen again", async () => {
    await start();
    type("Caption", "Rice for four");
    fireEvent.change(field("Choose image or video"), { target: { files: [new File(["x"], "rice.jpg", { type: "image/jpeg" })] } });
    await close();
    for (let again = 0; again < 2; again += 1) {
      await open();
      expect(within(composer()!).getByText("Choose the photo or video again. Only the text was kept.")).toBeTruthy();
      await close();
    }
  });

  it("goes with Start over, and when the text is taken out by hand", async () => {
    await start();
    type("Caption", "Rice for four");
    await close();
    await open();
    press("Start over");
    expect([field("Caption").value, field("City (optional)").value]).toEqual(["", "Los Angeles"]);
    expect(within(composer()!).queryByText(BACK)).toBeNull();
    expect(readUnfinished()).toBeNull();
    expect(document.activeElement).toBe(field("Caption"));
    type("Caption", "Beans");
    type("Caption", " ");
    expect(listAccountKeys(UI_USER_1).filter((k) => k.includes("community-post"))).toEqual([]);
  });

  it("is not kept for a sheet that was only opened", async () => {
    await start();
    press("Tip");
    await close();
    expect(readUnfinished()).toBeNull();
  });

  it("is gone once it is published", async () => {
    await start({ postsPost: () => Response.json({ post: makePost({ caption: "Rice for four" }) }, { status: 201 }) });
    press("Tip");
    type("Caption", "Rice for four");
    press("Publish post");
    await waitFor(() => expect(composer()).toBeNull());
    // At once, while the sheet of the published post is still on its way out.
    await open();
    expect(within(composer()!).getByPlaceholderText<HTMLTextAreaElement>(/^Share your meal/).value).toBe("");
    expect(readUnfinished()).toBeNull();
  });

  it("is not offered while it is still being published, and comes back when that fails", async () => {
    let answer = (_: Response) => {};
    await start({ postsPost: () => new Promise<Response>((resolve) => { answer = resolve; }) });
    press("Tip");
    type("Caption", "Rice for four");
    press("Publish post");
    await close();
    await open();
    expect(field("Caption").value).toBe("");
    await close();
    await act(async () => { answer(Response.json({ error: "social_unavailable" }, { status: 503 })); });
    await screen.findByText(/^New post:/);
    await open();
    expect(field("Caption").value).toBe("Rice for four");
  });

  it("keeps a second post that was started while the first one was being published", async () => {
    let answer = (_: Response) => {};
    await start({ postsPost: () => new Promise<Response>((resolve) => { answer = resolve; }) });
    press("Tip");
    type("Caption", "Rice for four");
    press("Publish post");
    await close();
    await open();
    type("Caption", "Beans for two");
    await act(async () => { answer(Response.json({ post: makePost({ caption: "Rice for four" }) }, { status: 201 })); });
    await close();
    await open();
    expect(field("Caption").value).toBe("Beans for two");
  });

  it("brings both posts back, one after the other, when the first one fails after a second one was started", async () => {
    let answer = (_: Response) => {};
    await start({ postsPost: () => new Promise<Response>((resolve) => { answer = resolve; }) });
    press("Tip");
    type("Caption", "Rice for four");
    press("Publish post");
    await close();
    await open();
    type("Caption", "Beans for two");
    await close();
    await act(async () => { answer(Response.json({ error: "social_unavailable" }, { status: 503 })); });
    await open();
    expect(field("Caption").value).toBe("Beans for two");
    type("Caption", "");
    await close();
    await open();
    expect(field("Caption").value).toBe("Rice for four");
  });

  it("is the same post for the server when the app was closed before the answer", async () => {
    const ids: unknown[] = [];
    const postsPost = (body: Record<string, unknown>) => { ids[ids.length] = body.requestId; return new Promise<Response>(() => {}); };
    await start({ postsPost });
    press("Tip");
    type("Caption", "Rice for four");
    press("Publish post");
    await waitFor(() => expect(ids).toHaveLength(1));
    // The app starts again: only what is stored on the phone is left.
    cleanup();
    vi.resetModules();
    const stored = JSON.parse(localStorage.getItem(`smc:u:${UI_USER_1}:community-post`)!) as { id: string }[];
    localStorage.setItem(`smc:u:${UI_USER_1}:community-post`, JSON.stringify([{ ...stored[0], id: "after-restart" }]));
    await start({ postsPost });
    expect(field("Caption").value).toBe("Rice for four");
    press("Publish post");
    await waitFor(() => expect(ids).toHaveLength(2));
    expect(ids[1]).toBe(ids[0]);
    // Another text is another post.
    cleanup();
    localStorage.setItem(`smc:u:${UI_USER_1}:community-post`, JSON.stringify([{ ...stored[0], id: "after-another" }]));
    await start({ postsPost });
    type("Caption", "Rice for five");
    press("Publish post");
    await waitFor(() => expect(ids).toHaveLength(3));
    expect(ids[2]).not.toBe(ids[0]);
  });

  it("opens the recipe part when it holds something", async () => {
    await start();
    press("Tip");
    fireEvent.click(within(composer()!).getByRole("button", { name: /^Add recipe/ }));
    type("Ingredient 1", "Rice");
    await close();
    await open();
    expect(within(composer()!).getByRole("button", { name: /^Add recipe/ }).getAttribute("aria-expanded")).toBe("true");
  });

  it("is never shown to another account on the same phone", async () => {
    await start();
    type("Caption", "Rice for four");
    await close();
    switchTo(UI_USER_2);
    await open();
    expect(field("Caption").value).toBe("");
    type("Caption", "Beans for two");
    await close();
    switchTo(UI_USER_1);
    await open();
    expect(field("Caption").value).toBe("Rice for four");
  });

  it.each(["{", "[]", "null", "[null]", '[{"id":"a","kind":"other","tribe":"sweet","vals":{},"ings":[]}]',
    '[{"id":"a","kind":"tip","tribe":"sweet","vals":{"caption":3},"ings":[]}]', '[{"kind":"tip","tribe":"sweet","vals":{"caption":"No id"},"ings":[]}]',
    '[{"id":"a","kind":"tip","tribe":"sweet","vals":{},"ings":[{"name":"Rice"}]}]',
    '[{"id":"a","kind":"routine","tribe":"sweet","vals":{"caption":"Odd"},"ings":[],"workout":{"name":"Leg day"}}]'])("ignores a stored text that cannot be read: %s", async (raw) => {
    localStorage.setItem(`smc:u:${UI_USER_1}:community-post`, raw);
    await start();
    expect(field("Caption").value).toBe("");
  });
});
