// @vitest-environment jsdom
/** The reviewer's screen for messages from Settings, and the line in Settings that leads there. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SupportRow from "@/components/settings/SupportRow";
import SupportInbox from "@/components/support/SupportInbox";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { SupportMessage } from "@/lib/support/types";
import { TEST_USER } from "@/tests/helpers/account";

const uuid = (n: number) => `${String(n).repeat(8)}-4444-4444-8444-121212121212`;
const message = (n: number, over: Partial<SupportMessage> = {}): SupportMessage => ({ id: uuid(n), text: `Message ${n}`, at: "2027-03-01T10:00:00Z",
  kind: "unknown", urgent: false, screen: null, caseRef: null, closed: null, ...over });
let open: SupportMessage[], closed: SupportMessage[], asked: string[], sent: unknown[], refuse: number, late: Promise<void> | undefined;

beforeEach(() => {
  open = [message(1, { kind: "restricted", urgent: true }), message(2, { kind: "billing", screen: "/foods", caseRef: "case_2" })];
  closed = [message(3, { closed: { at: "2027-03-01T12:00:00Z", by: "email" } })]; asked = []; sent = []; refuse = 0; late = undefined;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "https://app.test"), show = url.searchParams.get("show");
    if (refuse) return Response.json({ error: refuse === 404 ? "not_found" : "support_unavailable", message: "The messages could not be reached. Try again." }, { status: refuse });
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { id: string; closed: boolean };
      sent = [...sent, body];
      const it = [...open, ...closed].find((m) => m.id === body.id)!;
      open = open.filter((m) => m !== it); closed = closed.filter((m) => m !== it);
      if (body.closed) closed = [{ ...it, closed: { at: "2027-03-02T09:00:00Z", by: "you" } }, ...closed]; else open = [...open, { ...it, closed: null }];
      return Response.json({ ok: true });
    }
    asked = [...asked, show ?? ""];
    if (show === "count") return Response.json({ open: open.length });
    const all = show === "closed" ? closed : open, items = all.slice(0, Number(url.searchParams.get("take")));
    await late;
    return Response.json({ items, total: all.length });
  }));
  unbindAccount(); markAccountReady(bindAccount(TEST_USER));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const cards = () => screen.queryAllByRole("article");

describe("the messages screen", () => {
  it("shows the words, the kind, the date and what is urgent, and no way to answer", async () => {
    render(<SupportInbox />);
    const [first, second] = await screen.findAllByRole("article");
    expect(within(first!).getByRole("heading", { name: "Sensitive" })).toBeTruthy();
    expect(within(first!).getByText("Look at this first")).toBeTruthy(); expect(within(first!).getByText("Message 1")).toBeTruthy();
    expect(within(second!).getByRole("heading", { name: "Payment" })).toBeTruthy(); expect(within(second!).getByText(/2027/)).toBeTruthy();
    expect(within(second!).getByText("Sent from /foods")).toBeTruthy(); expect(within(second!).getByText("Case: case_2")).toBeTruthy();
    expect(within(second!).queryByText("Look at this first")).toBeNull();
    expect([screen.queryByRole("textbox"), screen.getAllByRole("button").map((b) => b.textContent)]).toEqual([null, ["Done", "Done"]]);
  });

  it("marks one as done without reading the others again, and takes it back with Undo", async () => {
    render(<SupportInbox />);
    fireEvent.click(within((await screen.findAllByRole("article"))[1]!).getByRole("button", { name: "Done" }));
    const said = await screen.findByText("Marked as done.");
    await waitFor(() => expect(document.activeElement?.contains(said)).toBe(true));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect([asked, sent]).toEqual([["open"], [{ id: uuid(2), closed: true }]]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("It is open again.")).toBeTruthy();
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(sent[1]).toEqual({ id: uuid(2), closed: false });
  });

  it("says who closed a message, and opens it again from there", async () => {
    closed = [message(4, { urgent: true, closed: { at: "2027-03-02T09:00:00Z", by: "you" } }), message(5, { closed: { at: "2027-03-02T08:00:00Z", by: "reviewer" } }), ...closed];
    render(<SupportInbox />);
    await screen.findAllByRole("article");
    fireEvent.click(screen.getByRole("tab", { name: "Done" }));
    const mine = (await screen.findByText(/^Done by you · /)).closest("article")!;
    expect(within(mine).queryByText("Look at this first")).toBeNull();
    expect(screen.getByText(/^Done by another reviewer · /)).toBeTruthy(); expect(screen.getByText(/^Answered by email · /)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Open again" })[0]!);
    expect(await screen.findByText("It is open again.")).toBeTruthy(); expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(sent).toEqual([{ id: uuid(4), closed: false }]);
  });

  it("keeps the message and says so when it could not be closed, and asks again on a tap", async () => {
    render(<SupportInbox />);
    await screen.findAllByRole("article");
    refuse = 503;
    fireEvent.click(screen.getAllByRole("button", { name: "Done" })[0]!);
    const alert = await screen.findByRole("alert");
    expect(cards()).toHaveLength(2);
    expect(document.activeElement?.contains(alert) && document.activeElement !== document.body, "a long list hides it otherwise").toBe(true);
    refuse = 0; open = [];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No open messages")).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
  });

  it("moves nothing while a longer list is on its way, so that no closed message comes back with it", async () => {
    open = Array.from({ length: 40 }, (_, i) => message(i + 100));
    const { promise, resolve } = Promise.withResolvers<void>(), done = () => screen.getAllByRole<HTMLButtonElement>("button", { name: "Done" })[0]!;
    render(<SupportInbox />);
    expect(await screen.findAllByRole("article")).toHaveLength(30);
    late = promise;
    fireEvent.click(screen.getByRole("button", { name: "Show more of 40" }));
    fireEvent.click(done());
    expect([done().disabled, sent]).toEqual([true, []]);
    await act(async () => resolve());
    await waitFor(() => expect(cards()).toHaveLength(40));
    fireEvent.click(done());
    expect(await screen.findByText("Marked as done.")).toBeTruthy();
    await waitFor(() => expect(cards()).toHaveLength(39));
    expect(cards()[0]!.textContent).toContain("Message 101");
  });

  it("drops the words when the account goes", async () => {
    render(<SupportInbox />);
    await screen.findAllByRole("article");
    act(() => { unbindAccount(); });
    await waitFor(() => expect(cards()).toHaveLength(0));
  });
});

describe("the line in Settings", () => {
  it("leads to the messages and says how many are open", async () => {
    render(<SupportRow />);
    const link = await screen.findByRole("link", { name: /Messages from people/ });
    expect([link.getAttribute("href"), link.textContent, asked]).toEqual(["/support/review", "Messages from people2 open", ["count"]]);
  });

  it("is not there for an account that the server does not answer", async () => {
    refuse = 404;
    const { container } = render(<SupportRow />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {});
    expect(container.innerHTML).toBe("");
  });
});
