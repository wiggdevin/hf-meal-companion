// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TabBar from "@/components/TabBar";
import { clearCoachDockText, queueCoachDockText } from "@/components/coach/use-dock-submit";
import { askInPage } from "@/components/dock/ask-in-page";
import { CHAT_HISTORY_KEY } from "@/components/dock/chat-history";
import type { SpeechHandlers } from "@/lib/coach/speech-api";

/**
 * U22 (2026-10-04): the dock's ask opens the chat over the page. The page keeps its state, is inert
 * and does not scroll while the card is up; Escape, the scrim, the close button and Back dismiss it;
 * every turn carries the page's scope. The conversation itself is a stand-in (it reaches the network).
 */

vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true,
  startListening: (_handlers: SpeechHandlers) => ({ stop: vi.fn(), abort: vi.fn() }),
}));
const nav = vi.hoisted(() => ({ path: "/foods", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
}));
vi.mock("@/components/CapabilitiesProvider", () => ({
  useCapabilities: () => ({ coach: true, scan: true, captureMethods: ["photo"] }),
}));
vi.mock("@/components/coach/CoachConversation", () => ({
  default: ({ scope, renderHeader }: { scope: unknown; renderHeader: (c: object) => React.ReactNode }) =>
    <div data-testid="conversation" data-scope={JSON.stringify(scope)}>
      {renderHeader({ thinking: false, count: 0, openConversations: () => {} })}
      <a href="/foods?search=rice">Search all foods</a>
      <a href="/shop">Shop link</a>
    </div>,
}));

beforeEach(() => { window.history.replaceState(null, "", "/foods"); });
afterEach(() => {
  cleanup();
  nav.path = "/foods";
  nav.push.mockReset();
  nav.replace.mockReset();
  document.body.style.overflow = "";
  clearCoachDockText();
});

/** Closed for the user: hidden from assistive tech at once (its exit may still be playing). */
async function closed() {
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat with JADOS" })).toBeNull(), { timeout: 3000 });
}

function openChat() {
  render(<><main data-testid="page">Foods</main><TabBar /></>);
  fireEvent.click(screen.getByRole("button", { name: "Ask JADOS" }));
  fireEvent.click(screen.getByRole("button", { name: "Attach" }));
  fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
  return screen.getByRole("dialog", { name: "Chat with JADOS" });
}

describe("the chat overlay", () => {
  it("opens over the page without a route change, with the page inert and its scroll held", () => {
    const overlay = openChat();
    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.getByTestId("page").closest("[inert]")).not.toBeNull();
    expect(overlay.closest("[inert]")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Primary" }).closest("[inert]")).toBeNull();
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.body.style.position).toBe("");
    expect(typeof (window.history.state as Record<string, unknown>)[CHAT_HISTORY_KEY]).toBe("number");
  }, 20_000); // the first open pays the overlay's cold import under CI load

  it("carries the page's scope and shows it in the header", () => {
    openChat();
    expect(JSON.parse(screen.getByTestId("conversation").getAttribute("data-scope")!))
      .toEqual({ kind: "page", page: "foods" });
    expect(screen.getByText("On Foods")).toBeTruthy();
  });

  it("names the day Today is showing", () => {
    nav.path = "/";
    window.history.replaceState(null, "", "/?d=2026-10-02");
    openChat();
    expect(JSON.parse(screen.getByTestId("conversation").getAttribute("data-scope")!))
      .toEqual({ kind: "page", page: "today", date: "2026-10-02" });
  });

  // Review 2026-12-13, item 10: "Search all foods" from the chat over Foods changes only the query.
  it("leaves when a link in it opens this same page, so what the link opened can be used", async () => {
    openChat();
    const back = vi.spyOn(window.history, "back");
    const link = screen.getByRole("link", { name: "Search all foods" });
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    await closed();
    expect(screen.getByTestId("page").closest("[inert]")).toBeNull();
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
  });

  it("stays for a link to another page (the route change closes it) and for a new-tab click", () => {
    openChat();
    for (const [name, init] of [["Shop link", {}], ["Search all foods", { metaKey: true }]] as const) {
      const link = screen.getByRole("link", { name });
      link.addEventListener("click", (event) => event.preventDefault());
      fireEvent.click(link, init);
      expect(screen.getByRole("dialog", { name: "Chat with JADOS" })).toBeTruthy();
    }
  });

  it("closes on Escape and gives the page back", async () => {
    openChat();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await closed();
    expect(screen.getByTestId("page").closest("[inert]")).toBeNull();
    expect(document.body.style.overflow).toBe("");
  });

  it("closes from the close button and from the scrim", async () => {
    openChat();
    fireEvent.click(screen.getAllByRole("button", { name: "Close chat" }).at(-1)!);
    await closed();
    cleanup();
    openChat();
    fireEvent.click(screen.getAllByRole("button", { name: "Close chat" })[0]);
    await closed();
  });

  it("closes on Back (popstate) without leaving the page", async () => {
    openChat();
    window.history.back();
    await closed();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("opens the full chat in place of its own history entry", () => {
    openChat();
    fireEvent.click(screen.getByRole("button", { name: "Open full chat" }));
    expect(nav.replace).toHaveBeenCalledWith("/coach");
  });
});

/** The one dock across pages: the layout keeps it mounted while the page under it changes. */
const app = (page: React.ReactNode = "Page") => <><main data-testid="page">{page}</main><TabBar /></>;
const box = () => screen.getByRole<HTMLTextAreaElement>("searchbox", { name: "Ask JADOS" });
const openField = () => fireEvent.click(screen.getByRole("button", { name: "Ask JADOS" }));
const write = (text: string) => fireEvent.change(box(), { target: { value: text } });
const send = () => fireEvent.keyDown(box(), { key: "Enter" });
const scope = () => JSON.parse(screen.getByTestId("conversation").getAttribute("data-scope")!);
/** The page under the dock changes, as a route change does. */
function go(view: ReturnType<typeof render>, href: string) {
  nav.path = href.split("?")[0];
  window.history.replaceState(null, "", href);
  view.rerender(app());
}

describe("an unsent question keeps its subject", () => {
  const TODAY = { kind: "page", page: "today", date: "2026-10-02" };
  function draftOnToday() {
    nav.path = "/";
    window.history.replaceState(null, "", "/?d=2026-10-02");
    const view = render(app());
    openField();
    write("What could I have instead");
    return view;
  }

  it("is about the page and the day it was begun on, wherever it is sent", () => {
    const view = draftOnToday();
    go(view, "/foods");
    openField();
    write("What could I have instead tonight?");
    send();
    expect(scope()).toEqual(TODAY);
    expect(screen.getByText("On Today")).toBeTruthy();
  });

  it("keeps its day when Today moves to another one", () => {
    const view = draftOnToday();
    go(view, "/?d=2026-10-05");
    send();
    expect(scope()).toEqual(TODAY);
  });

  it("keeps its subject when the Chat tile carries it", () => {
    const view = draftOnToday();
    go(view, "/foods");
    openField();
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    fireEvent.click(screen.getByRole("button", { name: "Open chat" }));
    expect(scope()).toEqual(TODAY);
  });

  it("keeps the subject of the chat it was typed into", () => {
    nav.path = "/";
    window.history.replaceState(null, "", "/?d=2026-10-02");
    const view = render(app());
    openField();
    write("First question");
    send();
    write("And then");
    go(view, "/foods");
    openField();
    send();
    expect(scope()).toEqual(TODAY);
  });

  it("belongs to the page on screen once the old words are cleared, or sent", async () => {
    const view = draftOnToday();
    go(view, "/foods");
    openField();
    write("");
    write("Is rice on my list?");
    send();
    expect(scope()).toEqual({ kind: "page", page: "foods" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    await closed();
    clearCoachDockText();
    go(view, "/settings");
    openField();
    write("Change my goal");
    send();
    expect(scope()).toEqual({ kind: "page", page: "settings" });
  });

  it("does not lend its subject to a card's own question", () => {
    const view = draftOnToday();
    go(view, "/foods");
    act(() => { queueCoachDockText("Compare these meals"); askInPage(); });
    expect(scope()).toEqual({ kind: "page", page: "foods" });
  });

  it("and the card's question does not lend its subject to the draft: that one still goes out as begun", async () => {
    const view = draftOnToday();
    go(view, "/foods");
    act(() => { queueCoachDockText("Compare these meals"); askInPage(); });
    expect(scope()).toEqual({ kind: "page", page: "foods" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    await closed();
    clearCoachDockText();
    openField();
    expect(box().value).toBe("What could I have instead");
    send();
    expect(scope()).toEqual(TODAY);
  });
});

describe("closing the chat gives the focus back", () => {
  const card = <button type="button" onClick={() => { queueCoachDockText("Compare these"); askInPage(); }}>Send to Dash</button>;
  /** Each focus() call: where it went, whether it could land there, and its options. */
  function watchFocus() {
    const calls: { target: HTMLElement; inert: boolean; preventScroll: boolean }[] = [];
    const real = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function focus(this: HTMLElement, options) {
      calls.push({ target: this, inert: this.closest("[inert]") !== null, preventScroll: options?.preventScroll === true });
      real.call(this, options);
    });
    return calls;
  }
  function openFromCard() {
    const view = render(app(card));
    const opener = screen.getByRole("button", { name: "Send to Dash" });
    opener.focus();
    fireEvent.click(opener);
    // A browser drops the focus of an element that became inert; jsdom does not.
    opener.blur();
    screen.getByRole("dialog", { name: "Chat with JADOS" });
    return { view, opener };
  }
  afterEach(() => { vi.restoreAllMocks(); });

  it("to the control that opened it, once the page is free again and without a scroll", async () => {
    const { opener } = openFromCard();
    const calls = watchFocus();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await closed();
    expect(document.activeElement).toBe(opener);
    expect(calls).toEqual([{ target: opener, inert: false, preventScroll: true }]);
  });

  it("from the close button, whose own focus leaves with the card", async () => {
    const { opener } = openFromCard();
    const close = screen.getAllByRole("button", { name: "Close chat" }).at(-1)!;
    close.focus();
    fireEvent.click(close);
    await closed();
    expect(document.activeElement).toBe(opener);
  });

  it("to the dock's ask button when the ask field opened it and has folded away", async () => {
    render(app());
    openField();
    box().focus();
    write("Is rice on my list?");
    send();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await closed();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask JADOS" }));
  });

  it("to the dock's ask button when the opener is gone", async () => {
    const { view } = openFromCard();
    view.rerender(app("Nothing here"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    await closed();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask JADOS" }));
  });

  it("but not across a route change: the new page owns its focus", async () => {
    const { view } = openFromCard();
    const calls = watchFocus();
    nav.path = "/settings";
    view.rerender(app(card));
    await closed();
    expect(calls).toEqual([]);
  });
});
