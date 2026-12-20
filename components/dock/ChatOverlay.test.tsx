// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TabBar from "@/components/TabBar";
import { clearCoachDockText, queueCoachDockText } from "@/components/coach/use-dock-submit";
import { askInPage } from "@/components/dock/ask-in-page";
import { CHAT_HISTORY_KEY } from "@/components/dock/chat-history";
import type { SpeechHandlers } from "@/lib/coach/speech-api";
vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true, startListening: (_h: SpeechHandlers) => ({ stop: vi.fn(), abort: vi.fn() }),
}));
const nav = vi.hoisted(() => ({ path: "/foods", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => nav }));
vi.mock("@/components/CapabilitiesProvider", () => ({
  useCapabilities: () => ({ coach: true, scan: true, captureMethods: ["photo"] }),
}));
vi.mock("@/components/coach/CoachConversation", () => ({
  default: ({ scope, renderHeader }: { scope: unknown; renderHeader: (c: object) => React.ReactNode }) => (
    <div data-testid="conversation" data-scope={JSON.stringify(scope)}>
      {renderHeader({ thinking: false, count: 0, openConversations: () => {} })}
      <a href="/foods?search=rice">Search all foods</a><a href="/shop">Shop link</a>
    </div>
  ),
}));
const app = (page: React.ReactNode = "Page") => <><main data-testid="page">{page}</main><TabBar /></>;
const btn = (n: string) => screen.getByRole("button", { name: n });
const box = () => screen.getByRole<HTMLTextAreaElement>("searchbox", { name: "Ask JADOS" });
const dlg = () => screen.getByRole("dialog", { name: "Chat with JADOS" });
const scope = () => JSON.parse(screen.getByTestId("conversation").getAttribute("data-scope")!);
const pageInert = () => screen.getByTestId("page").closest("[inert]");
const closes = () => screen.getAllByRole("button", { name: "Close chat" });
const openField = () => fireEvent.click(btn("Ask JADOS"));
const write = (value: string) => fireEvent.change(box(), { target: { value } });
const send = () => fireEvent.keyDown(box(), { key: "Enter" });
const openMenu = () => { openField(); fireEvent.click(btn("Attach")); fireEvent.click(btn("Open chat")); return dlg(); };
const esc = () => fireEvent.keyDown(document.body, { key: "Escape" });
const closed = async () => waitFor(() => expect(screen.queryByRole("dialog", { name: "Chat with JADOS" })).toBeNull(), { timeout: 3000 });
const setLoc = (href: string) => { nav.path = href.split("?")[0]; window.history.replaceState(null, "", href); };
const go = (view: ReturnType<typeof render>, href: string) => { setLoc(href); view.rerender(app()); };
const draftOnToday = () => {
  setLoc("/?d=2026-10-02"); const v = render(app()); openField(); write("What could I have instead"); return v;
};
const TODAY = { kind: "page", page: "today", date: "2026-10-02" };
beforeEach(() => setLoc("/foods"));
afterEach(() => {
  cleanup(); nav.path = "/foods"; nav.push.mockReset(); nav.replace.mockReset();
  document.body.style.overflow = ""; clearCoachDockText(); vi.restoreAllMocks();
});
describe("the chat overlay", () => {
  it("opens inert/scroll-locked without routing and scopes Foods/Today/full-chat", () => {
    render(app("Foods")); const overlay = openMenu();
    expect(nav.push).not.toHaveBeenCalled(); expect(pageInert()).not.toBeNull();
    expect([overlay.closest("[inert]"), screen.getByRole("navigation", { name: "Primary" }).closest("[inert]")]).toEqual([null, null]);
    expect([document.body.style.overflow, document.body.style.position]).toEqual(["hidden", ""]);
    expect(typeof (window.history.state as Record<string, unknown>)[CHAT_HISTORY_KEY]).toBe("number");
    expect([scope(), Boolean(screen.getByText("On Foods"))]).toEqual([{ kind: "page", page: "foods" }, true]);
    cleanup(); setLoc("/?d=2026-10-02"); render(app()); openMenu();
    expect(scope()).toEqual(TODAY); fireEvent.click(btn("Open full chat"));
    expect(nav.replace).toHaveBeenCalledWith("/coach");
  }, 20_000);
  it("closes for same-page links without history.back, stays for other/new-tab links", async () => {
    render(app()); openMenu();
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
    ["Escape", esc], ["close button", () => fireEvent.click(closes().at(-1)!)],
    ["scrim", () => fireEvent.click(closes()[0])], ["Back", () => window.history.back()],
  ])("closes on %s and restores page", async (_label, dismiss) => {
    render(app()); openMenu(); dismiss(); await closed();
    expect([pageInert(), document.body.style.overflow]).toEqual([null, ""]); expect(nav.push).not.toHaveBeenCalled();
  });
});
describe("an unsent question keeps its subject", () => {
  it.each([
    ["moved to /foods", "/foods", () => { openField(); write("What could I have instead tonight?"); send(); }],
    ["changed Today date", "/?d=2026-10-05", send], ["opened via Chat tile", "/foods", openMenu],
  ])("keeps origin subject when %s", (_label, dest, action) => {
    const view = draftOnToday(); go(view, dest); action();
    expect([scope(), Boolean(screen.getByText("On Today"))]).toEqual([TODAY, true]);
  });
  it("keeps active chat subject, resets after clear/send, and isolates card questions", async () => {
    const v1 = draftOnToday(); write("First question"); send(); write("And then");
    go(v1, "/foods"); openField(); send(); expect(scope()).toEqual(TODAY); cleanup(); clearCoachDockText();
    const v2 = draftOnToday(); go(v2, "/foods"); openField(); write(""); write("Is rice on my list?"); send();
    expect(scope()).toEqual({ kind: "page", page: "foods" }); esc(); await closed(); clearCoachDockText();
    go(v2, "/settings"); openField(); write("Change my goal"); send();
    expect(scope()).toEqual({ kind: "page", page: "settings" }); cleanup(); clearCoachDockText();
    const v3 = draftOnToday(); go(v3, "/foods");
    act(() => { queueCoachDockText("Compare these meals"); askInPage(); });
    expect(scope()).toEqual({ kind: "page", page: "foods" }); esc(); await closed(); clearCoachDockText();
    openField(); expect(box().value).toBe("What could I have instead"); send(); expect(scope()).toEqual(TODAY);
  });
});
describe("closing the chat restores focus", () => {
  const card = <button type="button" onClick={() => { queueCoachDockText("Compare these"); askInPage(); }}>Send to Dash</button>;
  const watchFocus = () => {
    const calls: { target: HTMLElement; inert: boolean; preventScroll: boolean }[] = [];
    const real = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options) {
      calls.push({ target: this, inert: this.closest("[inert]") !== null, preventScroll: options?.preventScroll === true });
      real.call(this, options);
    });
    return calls;
  };
  const openCard = () => {
    const view = render(app(card)); const opener = btn("Send to Dash");
    opener.focus(); fireEvent.click(opener); opener.blur(); dlg(); return { view, opener };
  };
  it.each([
    ["Escape", async () => { const c = openCard(); const calls = watchFocus(); esc(); await closed(); return { c, calls }; }],
    ["Close button", async () => {
      const c = openCard(); const close = closes().at(-1)!;
      close.focus(); fireEvent.click(close); await closed(); return { c, calls: null };
    }],
  ])("restores opener via %s", async (_label, run) => {
    const { c, calls } = await run(); expect(document.activeElement).toBe(c.opener);
    if (calls) expect(calls).toEqual([{ target: c.opener, inert: false, preventScroll: true }]);
  });
  it("falls back to Ask JADOS when field folded or opener unmounts, skips on route change", async () => {
    render(app()); openField(); box().focus(); write("Is rice on my list?"); send(); esc(); await closed();
    expect(document.activeElement).toBe(btn("Ask JADOS")); cleanup();
    const gone = openCard(); gone.view.rerender(app("Nothing here")); esc(); await closed();
    expect(document.activeElement).toBe(btn("Ask JADOS")); cleanup();
    const routed = openCard(); const calls = watchFocus();
    nav.path = "/settings"; routed.view.rerender(app(card)); await closed(); expect(calls).toEqual([]);
  });
});
