// @vitest-environment jsdom
/** The messages sheet shows the thread of the person it is writing to, and no other. */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import CommentsSheet from "@/components/social/CommentsSheet";
import MessagesSheet from "@/components/social/MessagesSheet";
import { makeAuthor, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const ana = makeAuthor({ publicProfileId: "prof-ana", handle: "ana" });
const ben = makeAuthor({ publicProfileId: "prof-ben", handle: "ben" });
const thread = (id: string, peer: typeof ana) => ({ conversationId: id, peer, lastMessage: null, updatedAt: "2026-12-12T10:00:00.000Z" });
const note = (id: string, body: string) => ({ id: `m-${id}`, conversationId: id, senderProfileId: "prof-x", senderHandle: "x",
  senderDisplayName: "X", body, sharedPostId: null, createdAt: "2026-12-12T10:00:00.000Z" });

const mock = (conversations: ReturnType<typeof thread>[], failing?: string) => mockSocialFetch({
  messagesGet: (url) => {
    const id = new URL(url, "http://x").searchParams.get("conversationId");
    if (!id) return Response.json({ conversations });
    if (id === failing) return Response.json({ error: "social_unavailable" }, { status: 503 });
    return Response.json({ conversationId: id, messages: [note(id, `Secret of ${id}`)] });
  },
});

it("shows no other person's thread when sharing with someone new", async () => {
  const spy = mock([thread("c-ana", ana)]);
  render(<MessagesSheet initialRecipient={ben} onClose={() => {}} />);
  await waitFor(() => expect(screen.getByText(/No messages yet/)).toBeTruthy());
  expect(screen.queryByText("Secret of c-ana")).toBeNull();
  // Reading a thread marks it as read, so it is not asked for at all.
  expect(spy.mock.calls.some(([u]) => String(u).includes("c-ana"))).toBe(false);
});

it("opens the thread with the person being shared with", async () => {
  mock([thread("c-ana", ana), thread("c-ben", ben)]);
  render(<MessagesSheet initialRecipient={ben} onClose={() => {}} />);
  await waitFor(() => expect(screen.getByText("Secret of c-ben")).toBeTruthy());
  expect(screen.getByRole("button", { name: "@ben" }).getAttribute("aria-pressed")).toBe("true");
});

it("opens no thread for a post that has no recipient yet, and sends it only to who is named", async () => {
  const sent: unknown[] = [];
  const spy = mockSocialFetch({
    messagesGet: (url) => {
      const id = new URL(url, "http://x").searchParams.get("conversationId");
      return Response.json(id ? { conversationId: id, messages: [note(id, `Secret of ${id}`)] } : { conversations: [thread("c-ana", ana)] });
    },
    messagesPost: (body) => { sent.push(body); return Response.json({ message: note("c-ben", "Look") }); },
  });
  render(<MessagesSheet initialSharedPost={makePost()} initialRecipient={null} onClose={() => {}} />);
  await waitFor(() => expect(screen.getByRole("button", { name: "@ana" })).toBeTruthy());
  expect(spy.mock.calls.some(([u]) => String(u).includes("c-ana"))).toBe(false);
  expect(screen.getByText(/Sharing post by/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Recipient @handle"), { target: { value: "@ben" } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send message" })); });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ recipientHandle: "ben" });
  expect((sent[0] as { conversationId?: string }).conversationId).toBeUndefined();
});

it("does not leave one thread under another that could not be loaded", async () => {
  mock([thread("c-ana", ana), thread("c-ben", ben)], "c-ben");
  render(<MessagesSheet onClose={() => {}} />);
  await waitFor(() => expect(screen.getByText("Secret of c-ana")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "@ben" }));
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  expect(screen.queryByText("Secret of c-ana")).toBeNull();
});

it.each([
  ["comment", () => <CommentsSheet post={makePost()} onClose={() => {}} onCommentAdded={() => {}} />,
    "Add a supportive comment", "Post comment"],
  ["message", () => <MessagesSheet initialRecipient={ben} onClose={() => {}} />, "Message", "Send message"],
])("keeps what was typed while a %s was on its way", async (_, sheet, label, send) => {
  let answer: (r: Response) => void = () => {};
  const held = () => new Promise<Response>((resolve) => { answer = resolve; });
  mockSocialFetch({ commentsPost: held, messagesPost: held });
  render(sheet());
  const box = screen.getByLabelText(label) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: "First" } });
  fireEvent.click(screen.getByRole("button", { name: send }));
  fireEvent.change(box, { target: { value: "Second thought" } });
  await act(async () => { answer(Response.json({ comment: { id: "c1", body: "First", author: ben },
    message: note("c-ben", "First") })); });
  expect(box.value).toBe("Second thought");
});

it("keeps the thread it is sending to until the answer is in", async () => {
  let answer: (r: Response) => void = () => {};
  mockSocialFetch({
    messagesGet: (url) => {
      const id = new URL(url, "http://x").searchParams.get("conversationId");
      return Response.json(id ? { conversationId: id, messages: [note(id, `Secret of ${id}`)] } : { conversations: [thread("c-ana", ana), thread("c-ben", ben)] });
    },
    messagesPost: () => new Promise<Response>((resolve) => { answer = resolve; }),
  });
  render(<MessagesSheet onClose={() => {}} />);
  await waitFor(() => expect(screen.getByText("Secret of c-ana")).toBeTruthy());
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi Ana" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  const toBen = screen.getByRole("button", { name: "@ben" }) as HTMLButtonElement;
  expect(toBen.disabled).toBe(true);
  await act(async () => { answer(Response.json({ message: note("c-ana", "Hi Ana") })); });
  expect(toBen.disabled).toBe(false);
});
