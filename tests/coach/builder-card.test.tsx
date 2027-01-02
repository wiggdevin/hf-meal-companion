// @vitest-environment jsdom
// Which chat the program builder card belongs to, through the real conversation and builder.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import CoachConversation from "@/components/coach/CoachConversation";
import { attachSource, clearUnsent } from "@/components/dock/unsent";
import { clearBuilderSession, openProgramBuilder, readBuilderSession } from "@/lib/coach/program-intent";
import { askSource } from "@/lib/coach/source";
import { bindAccount, unbindAccount } from "@/lib/device/account";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", CHAT = "11111111-1111-4111-8111-111111111111", SLOW = { timeout: 8_000 };
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), replace: vi.fn() }), usePathname: () => "/coach" }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: {
  getSession: async () => ({ data: { session: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } } } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) } }) }));

/** Lets a held answer through. Answers are held only while `hold` is set. */
let hold = false, answer = () => {};
beforeEach(() => {
  unbindAccount(); localStorage.clear(); clearBuilderSession(); bindAccount(USER); hold = false;
  let saved = false, seq = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input), createdAt = "2026-12-20T12:00:00.000Z";
    if (url === "/api/coach" && init?.method === "POST") {
      const { messageId, text } = JSON.parse(String(init.body)) as { messageId: string; text: string };
      if (hold) await new Promise<void>((go) => { answer = go; });
      saved = true;
      return Response.json({ threadId: CHAT, suggestions: [], draft: null, actions: [], composed: null, messages: [
        { id: messageId, role: "user", content: text, seq: ++seq, createdAt },
        { id: `answer-${seq}`, role: "assistant", content: `Answer to ${text}`, seq: ++seq, createdAt }] });
    }
    if (url.startsWith("/api/coach/threads")) return Response.json(saved
      ? [{ id: CHAT, title: "First", kind: "chat", lastMessageAt: createdAt, unread: false }] : []);
    return Response.json({}, { status: 404 });
  });
});
afterEach(() => { cleanup(); clearUnsent(); vi.restoreAllMocks(); });

const card = () => document.querySelector("[data-program-builder-slot]");
const tap = (name: string | RegExp) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
const close = async () => {
  fireEvent.click(within(screen.getByRole("dialog", { name: "Build a program" })).getAllByRole("button", { name: "Close" })[0]); await waitFor(() => expect(card()).toBeNull());
};
/** Opens the builder in a new chat, answers its first question, then sends the message that saves the chat. */
async function builderInSavedChat() {
  render(<CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] } as never}>
    <CoachConversation scope={{ kind: "global" }} onClose={() => {}} />
  </CapabilitiesProvider>);
  await screen.findAllByRole("button", { name: /Build a training program/ });
  tap(/Build a training program/); await screen.findByText("What are you into?", {}, SLOW);
  tap("Continue"); expect(screen.getByText("Where are you at?")).toBeTruthy();
  tap(/Find a dinner under/); await waitFor(() => expect(card()?.getAttribute("data-thread-id")).toBe(CHAT));
}

describe("the program builder card and its chat", () => {
  it("moves to the saved chat with its answers, and a closed one does not open in the next new chat", async () => {
    await builderInSavedChat(); expect(screen.getByText("Where are you at?")).toBeTruthy();
    await close();
    await waitFor(() => expect((screen.getByRole("button", { name: "New thread" }) as HTMLButtonElement).disabled).toBe(false));
    tap("New thread"); await screen.findAllByRole("button", { name: /Find a dinner under/ }); expect(card()).toBeNull();
  }, 20_000);

  it("starts again when it is opened while the last one is still on its way out", async () => {
    await builderInSavedChat(); act(() => { fireEvent.click(within(screen.getByRole("dialog", { name: "Build a program" })).getAllByRole("button", { name: "Close" })[0]); });
    act(() => openProgramBuilder()); await screen.findByText("What are you into?", {}, SLOW);
    await waitFor(() => expect(screen.queryByText("Where are you at?")).toBeNull());
  }, 20_000);

  it("knows the workout it was opened from, and not one that an earlier question was about", async () => {
    const about = () => document.querySelector("[data-coach-source-chip]")?.textContent, hills = askSource("Hill repeats", "Six climbs", "plan");
    render(<CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] } as never}>
      <CoachConversation scope={{ kind: "global" }} onClose={() => {}} />
    </CapabilitiesProvider>);
    await screen.findAllByRole("button", { name: /Build a training program/ }); act(() => attachSource(hills)); expect(about()).toContain("Hill repeats");
    tap(/Build a program from this/); await waitFor(() => expect(card()).toBeTruthy()); expect(readBuilderSession(null).source).toEqual({ title: "Hill repeats" });
    await close(); expect(about()).toContain("Hill repeats"); tap(/Fit it into my week/); await waitFor(() => expect(about()).toBeUndefined());
    await screen.findByText(/^Answer to Adapt this workout/);
    act(() => { window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text: "Make me a training program" } })); });
    await waitFor(() => expect(card()).toBeTruthy()); expect(readBuilderSession(CHAT).source).toBeUndefined();
  }, 20_000);

  it("stays closed when an answer arrives that was asked for while it was open", async () => {
    await builderInSavedChat(); hold = true;
    window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text: "How much rice?" } }));
    await waitFor(() => expect(screen.getByText("How much rice?")).toBeTruthy());
    await close(); await act(async () => { answer(); });
    await screen.findByText("Answer to How much rice?"); expect(card()).toBeNull();
  }, 20_000);
});

it("carries a spoken goal and schedule into a preview without treating it as an attached source",async()=>{
  render(<CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] } as never}>
    <CoachConversation scope={{ kind:"global" }} onClose={()=>{}} />
  </CapabilitiesProvider>);
  await screen.findAllByRole("button",{name:/Build a training program/});
  const text="I want to build strength 3 times a week, Mon Wed Fri, 30 minutes at home with dumbbells";
  act(()=>{window.dispatchEvent(new CustomEvent("coach:dock-submit",{detail:{text}}));});
  await screen.findByText("25 min per session",{},SLOW);
  expect(readBuilderSession(null).source).toBeUndefined();
  await close();
  expect(readBuilderSession(null).initialText).toBeUndefined();
},20_000);
