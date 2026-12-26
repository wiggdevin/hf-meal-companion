// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Sheet from "@/components/Sheet";
import TabBar from "@/components/TabBar";
import { clearCoachDockText, deliverDockText, queueCoachDockText } from "@/components/coach/use-dock-submit";
import { CHAT_HISTORY_KEY } from "@/components/dock/chat-history";
import { openCoach, type OpenCoach } from "@/components/dock/open-coach";
import { TABS } from "@/components/dock/TabCapsule";
import { attachedSource, clearUnsent } from "@/components/dock/unsent";
import { askSource } from "@/lib/coach/source";
import type { SpeechHandlers } from "@/lib/coach/speech-api";
vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true, startListening: (_h: SpeechHandlers) => ({ stop: vi.fn(), abort: vi.fn() }),
}));
const nav = vi.hoisted(() => ({ path: "/foods", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => nav }));
vi.mock("@/components/CapabilitiesProvider", () => ({
  useCapabilities: () => ({ coach: true, scan: true, captureMethods: ["photo"] }),
}));
const heard = vi.hoisted(() => [] as string[]);
vi.mock("@/components/coach/CoachConversation", async () => {
  const { useCoachDockSubmit } = await import("@/components/coach/use-dock-submit");
  const { default: CoachHeader } = await import("@/components/coach/CoachHeader");
  const { useState } = await import("react");
  return { default: function Conversation({ scope, onClose }: { scope: Parameters<typeof CoachHeader>[0]["scope"]; onClose: () => void }) {
    useCoachDockSubmit((text) => { heard.push(text); });
    const [picking, setPicking] = useState(false);
    return <div data-testid="conversation" data-scope={JSON.stringify(scope)}>
      <CoachHeader scope={scope} thinking={false} onClose={onClose} />
      <a href="/foods?search=rice">Search all foods</a><a href="/shop">Shop link</a>
      <button type="button" onClick={() => setPicking(true)}>Pick a chat</button>
      {picking && <Sheet title="Chats" onClose={() => setPicking(false)}>All of them</Sheet>}</div>;
  } };
});
const app = (page: React.ReactNode = "Page") => <><main data-testid="page">{page}</main><TabBar /></>;
const btn = (n: string) => screen.getByRole("button", { name: n });
const box = () => screen.getByRole<HTMLTextAreaElement>("searchbox", { name: "Ask JADOS" });
const dlg = () => screen.getByRole("dialog", { name: "Chat with JADOS" });
const open = () => { fireEvent.click(btn("Ask JADOS")); return dlg(); };
const scope = () => JSON.parse(screen.getByTestId("conversation").getAttribute("data-scope")!);
const pageInert = () => screen.getByTestId("page").closest("[inert]");
const write = (value: string) => fireEvent.change(box(), { target: { value } });
const send = () => fireEvent.keyDown(box(), { key: "Enter" });
const esc = () => fireEvent.keyDown(document.body, { key: "Escape" });
const closed = () => waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat with JADOS" })).toBeNull());
const setLoc = (href: string) => { nav.path = href.split("?")[0]; window.history.replaceState(null, "", href); };
const go = (view: ReturnType<typeof render>, href: string) => { setLoc(href); view.rerender(app()); };
const FOODS = { kind: "page", page: "foods" }, TODAY = { kind: "page", page: "today", date: "2026-10-02" };
beforeEach(() => setLoc("/foods"));
afterEach(() => {
  cleanup(); nav.path = "/foods"; nav.push.mockReset(); nav.replace.mockReset(); heard.length = 0;
  document.body.style.overflow = ""; clearCoachDockText(); clearUnsent(); vi.restoreAllMocks();
});
describe("Dash over a page", () => {
  it("fills the screen without a route change, with the page inert and still under it", () => {
    render(app("Foods")); const whole = open();
    expect(whole.className).toContain("fixed inset-0"); expect(whole.getAttribute("aria-modal")).toBe("true");
    expect([nav.push.mock.calls.length, nav.replace.mock.calls.length]).toEqual([0, 0]);
    expect(pageInert()).not.toBeNull(); expect(document.querySelector("nav.morphing-dock")!.closest("[inert]")).not.toBeNull();
    expect(document.body.style.overflow).toBe("hidden");
    expect(typeof (window.history.state as Record<string, unknown>)[CHAT_HISTORY_KEY]).toBe("number");
    expect([scope(), Boolean(screen.getByText("On Foods")), Boolean(box())]).toEqual([FOODS, true, true]);
    expect(document.activeElement).toBe(whole);
    cleanup(); setLoc("/?d=2026-10-02"); render(app()); open(); expect(scope()).toEqual(TODAY);
  });
  it("says the name of the tab on the shop page", () => {
    setLoc("/shop"); render(app()); open();
    expect([scope(), Boolean(screen.getByText("On Shop"))]).toEqual([FOODS, true]);
  });
  it("closes for same-page links without history.back, stays for other/new-tab links", async () => {
    render(app()); open();
    for (const [name, init] of [["Shop link", {}], ["Search all foods", { metaKey: true }]] as const) {
      const link = screen.getByRole("link", { name }); link.addEventListener("click", (e) => e.preventDefault());
      fireEvent.click(link, init); expect(dlg()).toBeTruthy();
    }
    const back = vi.spyOn(window.history, "back");
    const same = screen.getByRole("link", { name: "Search all foods" });
    same.addEventListener("click", (e) => e.preventDefault()); fireEvent.click(same); await closed();
    expect(pageInert()).toBeNull(); expect(back).not.toHaveBeenCalled();
  });
  it.each([
    ["Escape", esc], ["Escape in the box", () => fireEvent.keyDown(box(), { key: "Escape" })],
    ["the close button", () => fireEvent.click(btn("Close chat"))], ["Back", () => window.history.back()],
  ])("closes on %s and gives the page back", async (_label, dismiss) => {
    render(app()); open(); dismiss(); await closed();
    expect([pageInert(), document.body.style.overflow]).toEqual([null, ""]); expect(nav.push).not.toHaveBeenCalled();
  });
  it("closes when the route changes under it", async () => {
    const view = render(app()); open(); go(view, "/shop"); await closed(); expect(pageInert()).toBeNull();
    go(view, "/foods"); expect(screen.queryByRole("dialog")).toBeNull(); // Coming back does not open it again.
  });
  it("hears nothing once it is closing, because the next Dash may already be there", async () => {
    const view = render(app()); open(); go(view, "/shop"); expect(screen.getByTestId("conversation")).toBeTruthy();
    act(() => { deliverDockText("Hello"); }); expect(heard).toEqual([]); await closed();
  });
  it("lets Back close the page inside it first, and then itself", async () => {
    render(app()); open(); fireEvent.click(btn("Pick a chat")); const chats = () => screen.queryByRole("dialog", { name: "Chats" });
    expect(chats()).not.toBeNull(); act(() => window.history.back());
    await waitFor(() => expect(chats()).toBeNull()); expect(dlg()).toBeTruthy();
    act(() => window.history.back()); await closed();
  });
  it("does not send the dock away for its own box, so that the button is there to take the focus back", () => {
    render(app()); open(); fireEvent.focusIn(box()); act(() => box().focus()); expect(document.body.dataset.typing).toBeUndefined();
  });
  it("is not drawn over `/coach`, which is Dash itself", () => {
    setLoc("/coach"); render(app()); expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    expect(openCoach({ prompt: "Hi", send: true })).toBe(false); expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("leaves four destinations and one Dash button in the dock, and no box to type in", () => {
    render(app()); for (const { label } of TABS) expect(screen.getByRole("link", { name: label })).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull(); expect(document.querySelectorAll("nav.morphing-dock button")).toHaveLength(1);
  });
});
describe("opening Dash with a question", () => {
  const ask = (detail?: OpenCoach) => { let done = false; act(() => { done = openCoach(detail); }); expect(done).toBe(true); };
  it("sends it at once, or leaves it in the box to change first", async () => {
    render(app()); ask({ prompt: "Compare these meals", send: true });
    await waitFor(() => expect(heard).toEqual(["Compare these meals"])); expect(box().value).toBe(""); esc(); await closed();
    ask({ prompt: "Swap this for" }); expect(box().value).toBe("Swap this for"); expect(heard).toHaveLength(1);
  });
  it("is about the page on screen, or the page that the caller names", async () => {
    render(app()); ask(); expect(scope()).toEqual(FOODS); esc(); await closed();
    ask({ prompt: "Read my week", page: "body" }); expect(scope()).toEqual({ kind: "page", page: "body" });
  });
  it("keeps what it was opened from only as long as there are words about it", async () => {
    const bowl = askSource("Rice bowl", "Rice · 180 g", "basket"); render(app());
    act(() => { openCoach({ source: bowl }); }); expect([attachedSource(), box().value]).toEqual([bowl, ""]);
    esc(); await closed(); await waitFor(() => expect(attachedSource()).toBeNull());
    act(() => { openCoach({ source: bowl }); }); write("Is it enough?"); esc(); await closed();
    open(); expect([attachedSource(), box().value]).toEqual([bowl, "Is it enough?"]); esc(); await closed();
    act(() => { openCoach(); }); expect([attachedSource(), box().value]).toEqual([null, "Is it enough?"]);
  });
  it("lets go of what it was opened from on the way to a page without a dock", () => {
    const view = render(app()); act(() => { openCoach({ source: askSource("Rice bowl", "Rice · 180 g", "basket") }); });
    view.unmount(); expect(attachedSource()).toBeNull();
  });
  it("asks about something else from the chat itself, and closing still goes back to what opened it", async () => {
    render(app(<button type="button" onClick={() => openCoach()}>Opener</button>));
    btn("Opener").focus(); fireEvent.click(btn("Opener")); btn("Pick a chat").focus();
    const bowl = askSource("Rice bowl", "Rice · 180 g", "basket"); act(() => { openCoach({ source: bowl }); });
    expect([Boolean(dlg()), attachedSource()]).toEqual([true, bowl]); esc(); await closed(); expect(document.activeElement).toBe(btn("Opener"));
  });
  it("goes nowhere without a dock, so that the caller can go to /coach", () => { expect(openCoach()).toBe(false); });
});
describe("an unsent question keeps its words and its subject", () => {
  const writtenOnToday = async () => {
    setLoc("/?d=2026-10-02"); const view = render(app()); open(); write("What could I have instead"); esc(); await closed(); return view;
  };
  it.each([["another page", "/foods"], ["another day", "/?d=2026-10-05"]])("on %s", async (_label, dest) => {
    const view = await writtenOnToday(); go(view, dest); open();
    expect([box().value, scope(), Boolean(screen.getByText("On Today"))]).toEqual(["What could I have instead", TODAY, true]);
  });
  it("and lets go of the subject once it is sent or taken out", async () => {
    const v1 = await writtenOnToday(); open(); send(); expect(heard).toEqual(["What could I have instead"]); esc(); await closed();
    go(v1, "/foods"); open(); expect([box().value, scope()]).toEqual(["", FOODS]); cleanup();
    const v2 = await writtenOnToday(); open(); write(""); esc(); await closed();
    go(v2, "/foods"); open(); expect(scope()).toEqual(FOODS);
  });
  it("while a question from a card is about the card's own page", async () => {
    const view = await writtenOnToday(); go(view, "/foods");
    act(() => { openCoach({ prompt: "Compare these", send: true }); }); expect(scope()).toEqual(FOODS); esc(); await closed();
    open(); expect([box().value, scope()]).toEqual(["What could I have instead", TODAY]);
  });
  it("and so is one that a card has put in line before it opens Dash", async () => {
    const view = await writtenOnToday(); go(view, "/foods");
    act(() => { queueCoachDockText("Swap this"); openCoach(); }); expect([scope(), heard]).toEqual([FOODS, ["Swap this"]]);
    write("New words"); esc(); await closed(); open(); expect([box().value, scope()]).toEqual(["New words", FOODS]);
  });
});
describe("closing Dash puts focus back", () => {
  const card = <button type="button" onClick={() => openCoach({ prompt: "Compare these", send: true })}>Send to Dash</button>;
  const openCard = () => {
    const view = render(app(card)); const opener = btn("Send to Dash");
    opener.focus(); fireEvent.click(opener); dlg(); return { view, opener };
  };
  it.each([["Escape", esc], ["the close button", () => { btn("Close chat").focus(); fireEvent.click(btn("Close chat")); }]])(
    "on what opened it, after %s", async (_label, dismiss) => {
      const { opener } = openCard(); dismiss(); await closed(); expect(document.activeElement).toBe(opener);
    });
  it("on the Dash button when the opener is gone, and nowhere after a route change", async () => {
    const gone = openCard(); gone.view.rerender(app("Nothing here")); esc(); await closed();
    expect(document.activeElement).toBe(btn("Ask JADOS")); cleanup();
    const routed = openCard(); nav.path = "/settings"; routed.view.rerender(app(card)); await closed();
    expect(document.activeElement).not.toBe(routed.opener);
  });
});
