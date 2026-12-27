// @vitest-environment jsdom
// "Undo change" on the coach's program card, through the real conversation, builder and program storage.
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import CoachConversation from "@/components/coach/CoachConversation";
import { deliverDockText } from "@/components/coach/use-dock-submit"; // As the message box does: words wait for a Dash that is not listening yet.
import ProgramBuilder from "@/components/training/ProgramBuilder";
import type { ProgramUndo } from "@/components/training/ui";
import { clearBuilderSession } from "@/lib/coach/program-intent";
import { accountKey, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { undoProgramCommit } from "@/lib/training/program-client";
import { SCHEDULE_KEY } from "@/lib/training/schedule";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHAT = "11111111-1111-4111-8111-111111111111", SECOND = "22222222-2222-4222-8222-222222222222", PARTLY = "Schedule and program restored, but one replaced routine could not be reverted.";
const OLD_WEEK = JSON.stringify({ start: "2026-12-01", count: 2, name: "My old week" });
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), replace: vi.fn() }), usePathname: () => "/coach" }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: {
  getSession: async () => ({ data: { session: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } } } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) } }) }));

vi.mock("@/lib/training/program-client", async (load) => {
  const real = await load<typeof import("@/lib/training/program-client")>();
  return { ...real, undoProgramCommit: vi.fn(real.undoProgramCommit) };
});

type Saved = { id: string; rev: number; name: string; exercises: string[] };
let h: AccountHandle, routines: Saved[], saves: "ok" | "conflict" | "hold", letGo: (() => void) | null;
let answers: "ok" | "hold" | "fail", letAnswer: (() => void) | null;
beforeEach(() => {
  unbindAccount(); localStorage.clear(); clearBuilderSession(); h = bindAccount(USER_A);
  routines = []; saves = "ok"; letGo = null; answers = "ok"; letAnswer = null; let chats: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input), createdAt = "2026-12-20T12:00:00.000Z";
    if (url === "/api/coach") {
      const { messageId, text } = JSON.parse(String(init?.body)) as { messageId: string; text: string };
      if (answers === "hold") await new Promise<void>((go) => { letAnswer = go; });
      if (answers === "fail") throw new TypeError("Failed to fetch");
      const id = text === "The second chat" ? SECOND : CHAT; chats = [...new Set([...chats, id])];
      return Response.json({ threadId: id, suggestions: [], draft: null, actions: [], composed: null, messages: [
        { id: messageId, role: "user", content: text, seq: 1, createdAt },
        { id: "answer", role: "assistant", content: "An answer.", seq: 2, createdAt }] });
    }
    if (url.startsWith(`/api/coach/threads/${CHAT}`)) return Response.json({ messages: [], actions: [] });
    if (url.startsWith("/api/coach/threads")) return Response.json(chats
      .map((id) => ({ id, title: "A chat", kind: "chat", lastMessageAt: createdAt, unread: false })));
    if (url !== "/api/training/routines") return Response.json({}, { status: 404 });
    if (!init?.method || init.method === "GET") return Response.json({ routines });
    if (saves === "hold") await new Promise<void>((go) => { letGo = go; });
    if (saves === "conflict") return Response.json({ error: "conflict" }, { status: 409 });
    const { baseRev, ...rest } = JSON.parse(String(init.body)) as Omit<Saved, "rev"> & { baseRev: number };
    const routine = { ...rest, rev: baseRev + 1 };
    routines = [...routines.filter((r) => r.id !== routine.id), routine];
    return Response.json({ routine });
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
configure({ asyncUtilTimeout: 5000 }); // A busy machine needs more than the one second of the default.

const tap = (name: string | RegExp) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
const week = () => ({ schedule: readAccountItem(h, SCHEDULE_KEY), program: readAccountItem(h, PROGRAM_DOC_KEY) });
// Only the card: the page of the builder, which has the same mark, can still be on its way out.
const card = () => document.querySelector<HTMLElement>("section[data-program-builder-slot]");
const closeCard = () => fireEvent.click(within(card()!).getByRole("button", { name: "Close" }));
const review = () => {
  tap(/Get stronger/); tap("Continue"); tap(/Some experience/); tap("Continue"); tap("Review plan");
};
const held = () => waitFor(() => expect(letGo).not.toBeNull());
const release = () => act(async () => { saves = "ok"; letGo?.(); });
const openCoach = () =>
  render(<CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] } as never}>
    <CoachConversation scope={{ kind: "global" }} onClose={() => {}} />
  </CapabilitiesProvider>);
/** Opens the coach and builds a two-day program, up to its last button. */
async function buildProgram() {
  writeAccountItem(h, SCHEDULE_KEY, OLD_WEEK); openCoach();
  await screen.findAllByRole("button", { name: /Build a training program/ });
  tap(/Build a training program/); await screen.findByText("What are you into?", {}, { timeout: 8_000 }); review();
}
async function addProgram() {
  await buildProgram(); tap("Add to my week");
  await screen.findByRole("region", { name: "Training program added" });
  expect(week().schedule).not.toBe(OLD_WEEK); expect(week().program).not.toBeNull();
}

/** Adds the program over a routine of the same id that the person had changed. */
async function replaceRoutine() {
  await addProgram(); tap("Undo change"); await screen.findByText("Change undone");
  routines = routines.map((r, i) => (i === 0 ? { ...r, name: "My own day", exercises: ["Squat", "Push-up"] } : r));
  tap("Build again"); await screen.findByText("What are you into?", {}, { timeout: 8_000 }); review(); tap("Add to my week");
  await screen.findByRole("region", { name: "Training program added" });
  expect(routines.map((r) => r.name)).not.toContain("My own day");
}
/** Sends the first message, which saves the new chat. */
async function saveChat(text = "Plan dinner") {
  await act(async () => { deliverDockText(text); });
  await screen.findByText("An answer.");
}
/** The card is in the saved chat only: a new chat starts without one. */
async function newChatIsEmpty() {
  // The button is on for a moment before the saved chat starts to load, and off until it is there.
  await waitFor(() => { tap("New thread"); expect(card()).toBeNull(); });
  await screen.findAllByRole("button", { name: /Find a dinner under/ }); expect(card()).toBeNull();
}

describe("Undo change on the coach's program card", () => {
  it("brings back the week it says it brings back, and says which routines stay", async () => {
    await addProgram(); screen.getByRole("button", { name: "Undo change" }).focus(); tap("Undo change");
    expect(await screen.findByText("Schedule and program restored. The 2 new routines stay in Routines.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByText("Change undone"));
    expect(week()).toEqual({ schedule: OLD_WEEK, program: null });
  }, 20_000);

  it("leaves a week alone that the person changed in Train afterwards", async () => {
    await addProgram();
    const edited = JSON.stringify({ start: "2026-12-20", count: 4, name: "Edited in Train" });
    writeAccountItem(h, SCHEDULE_KEY, edited);
    const before = week(); screen.getByRole("button", { name: "Undo change" }).focus(); tap("Undo change");
    expect(await screen.findByText("Your training week has changed since, so Undo left it alone.")).toBeTruthy();
    expect(week()).toEqual(before); expect(document.activeElement).toBe(within(card() as HTMLElement).getByText("Added to your week"));
    expect(screen.queryByText("Change undone")).toBeNull(); expect(screen.queryByRole("button", { name: "Undo change" })).toBeNull();
  }, 20_000);

  it("brings back a routine that the program replaced", async () => {
    await replaceRoutine(); tap("Undo change");
    expect(await screen.findByText("Change undone")).toBeTruthy(); expect(week()).toEqual({ schedule: OLD_WEEK, program: null });
    expect(routines.map((r) => r.name)).toContain("My own day");
  }, 20_000);

  it.each(["conflict", "offline"] as const)("says so when the week is back and a replaced routine is not (%s)", async (why) => {
    await replaceRoutine();
    if (why === "conflict") saves = "conflict"; else vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    tap("Undo change");
    expect(await screen.findByText("Change partly undone")).toBeTruthy(); expect(screen.getByText(PARTLY)).toBeTruthy();
    expect(screen.queryByText("Change undone")).toBeNull(); expect(week()).toEqual({ schedule: OLD_WEEK, program: null });
  }, 20_000);

  it("keeps the added card and its button, with the reason, when nothing could be undone, and another tap tries again", async () => {
    await addProgram(); const before = week();
    vi.mocked(undoProgramCommit).mockResolvedValueOnce({ ok: false, message: "This phone could not save your old week." });
    const button = screen.getByRole("button", { name: "Undo change" }); button.focus(); tap("Undo change");
    expect(await screen.findByText("This phone could not save your old week.")).toBeTruthy();
    expect(within(card() as HTMLElement).getByText("Added to your week")).toBeTruthy(); expect(week()).toEqual(before);
    await waitFor(() => expect(document.activeElement).toBe(button)); expect(button.getAttribute("data-status")).toBe("error");
    tap("Undo change"); expect(await screen.findByText("Change undone")).toBeTruthy();
    expect(week()).toEqual({ schedule: OLD_WEEK, program: null });
  }, 20_000);

  it("clears the card when another account signs in, and changes neither week", async () => {
    await addProgram(); const before = week();
    const theirs = JSON.stringify({ start: "2026-12-05", count: 3, name: "Their week" });
    act(() => { unbindAccount(); writeAccountItem(bindAccount(USER_B), SCHEDULE_KEY, theirs); });
    await waitFor(() => expect(card()).toBeNull());
    expect(localStorage.getItem(accountKey({ userId: USER_B, epoch: 0 }, SCHEDULE_KEY))).toBe(theirs); expect(week()).toEqual(before);
  }, 20_000);

  it("says that the week is back when it was the same week, and a routine is not", async () => {
    await addProgram(); routines = routines.map((r) => ({ ...r, name: "My own day" })); closeCard();
    tap(/Build a training program/); await screen.findByText("What are you into?"); review(); tap("Add to my week");
    await screen.findByRole("region", { name: "Training program added" }); saves = "conflict"; tap("Undo change");
    expect(await screen.findByText("Change partly undone")).toBeTruthy(); expect(screen.getByText(PARTLY)).toBeTruthy();
  }, 20_000);

  it("stays closed when the person closes the card while Undo is running", async () => {
    await replaceRoutine(); saves = "hold"; tap("Undo change"); await held(); closeCard(); await release();
    await waitFor(() => expect(routines.map((r) => r.name)).toContain("My own day")); expect(card()).toBeNull();
  }, 20_000);

  it.each([
    ["with the builder open", "Plan dinner", () => {}],
    ["after the builder was closed", "Plan dinner", () => {
      fireEvent.click(within(screen.getByRole("dialog", { name: "Build a program" })).getAllByRole("button", { name: "Close" })[0]); }],
    ["by a message that opens the builder again", "Make a meal plan for dinner", () => {}],
  ])("follows a new chat that is saved while the program is being added, %s", async (_how, text, first) => {
    await buildProgram(); saves = "hold"; tap("Add to my week"); await held(); first(); await saveChat(text); await release();
    expect(await screen.findByRole("region", { name: "Training program added" })).toBeTruthy();
    expect(card()?.getAttribute("data-thread-id")).toBe(CHAT); await newChatIsEmpty();
  }, 20_000);

  it("follows a new chat whose first answer comes after the coach was closed", async () => {
    await buildProgram(); saves = "hold"; tap("Add to my week"); await held(); answers = "hold";
    act(() => { deliverDockText("Plan dinner"); });
    await waitFor(() => expect(letAnswer).not.toBeNull()); cleanup();
    await act(async () => { letAnswer!(); }); await release(); openCoach();
    expect(await screen.findByRole("region", { name: "Training program added" })).toBeTruthy();
    expect(card()?.getAttribute("data-thread-id")).toBe(CHAT); await newChatIsEmpty();
  }, 20_000);

  /** Sends the first message of the new chat. Returns how to let the answer come. */
  async function sendFirst() {
    await act(async () => {}); // The buttons can be on screen before the coach listens for a message.
    answers = "hold"; letAnswer = null;
    act(() => { deliverDockText("Plan dinner"); });
    await waitFor(() => expect(letAnswer).not.toBeNull()); const go = letAnswer!;
    return (how: "ok" | "fail") => act(async () => { answers = how; go(); await new Promise((done) => setTimeout(done, 0)); });
  }
  const closeBeforeAnswer = async () => { const answer = await sendFirst(); cleanup(); return answer; };

  it("stays with its own new chat when an earlier new chat is answered later", async () => {
    openCoach(); await screen.findAllByRole("button", { name: /Build a training program/ });
    const answer = await closeBeforeAnswer(); await addProgram(); await answer("ok");
    expect(card()?.getAttribute("data-thread-id")).toBe("new"); expect(card()?.getAttribute("data-program-builder-slot")).toBe("done");
    await saveChat("The second chat");
    expect(card()?.getAttribute("data-thread-id")).toBe(SECOND); await newChatIsEmpty();
  }, 20_000);

  it("is not in the next new chat while its own chat waits for the first answer, and comes back when that fails", async () => {
    await addProgram(); const answer = await closeBeforeAnswer();
    openCoach(); await screen.findAllByRole("button", { name: /Build a training program/ }); expect(card()).toBeNull();
    await answer("fail");
    expect(await screen.findByRole("region", { name: "Training program added" })).toBeTruthy();
    tap("Undo change"); expect(await screen.findByText("Change undone")).toBeTruthy();
  }, 20_000);

  it("stays when an earlier new chat with a card of its own gets no answer", async () => {
    await buildProgram(); const answer = await closeBeforeAnswer();
    await addProgram(); await answer("fail");
    expect(screen.getByRole("region", { name: "Training program added" })).toBeTruthy();
  }, 20_000);

  it("stays when it came back to the next new chat, and that one closes before its own answer", async () => {
    await addProgram(); const first = await closeBeforeAnswer();
    openCoach(); await screen.findAllByRole("button", { name: /Build a training program/ });
    const second = await sendFirst(); await first("fail"); cleanup(); await second("fail");
    openCoach();
    expect(await screen.findByRole("region", { name: "Training program added" })).toBeTruthy();
  }, 20_000);

  it("says that the week is back when the person changes it while the routines are saved", async () => {
    await replaceRoutine(); saves = "hold"; tap("Undo change"); await held();
    const edited = JSON.stringify({ start: "2026-12-20", count: 4, name: "Edited in Train" }); writeAccountItem(h, SCHEDULE_KEY, edited);
    await act(async () => { saves = "conflict"; letGo?.(); });
    expect(await screen.findByText("Change partly undone")).toBeTruthy(); expect(week().schedule).toBe(edited);
  }, 20_000);

  it("follows a new chat that is saved while Undo is running", async () => {
    await replaceRoutine(); saves = "hold"; tap("Undo change");
    await held(); await saveChat(); await release();
    expect(await screen.findByText("Change undone")).toBeTruthy();
    expect(card()?.getAttribute("data-thread-id")).toBe(CHAT); await newChatIsEmpty();
  }, 20_000);
});

describe("Undo from the program builder itself", () => {
  /** The builder on its own, with the Undo that it hands to the coach's card. */
  async function commitOnce() {
    let undo: ProgramUndo | undefined;
    render(<ProgramBuilder variant="page" h={h} onDone={(saved) => { undo = saved; }} />);
    review(); tap("Add to my week"); await screen.findByRole("button", { name: "Undo change" });
    return () => undo!();
  }

  it("stays on the result when nothing could be undone, and another tap tries again", async () => {
    await commitOnce();
    vi.mocked(undoProgramCommit).mockResolvedValueOnce({ ok: false, message: "This phone could not save your old week." });
    tap("Undo change"); expect(await screen.findByText("This phone could not save your old week.")).toBeTruthy();
    tap("Undo change"); expect(await screen.findByText(/^Schedule and program restored\. The 3 new/)).toBeTruthy();
    expect(screen.getByText("Review with Dash")).toBeTruthy(); expect(week().program).toBeNull();
  });

  it("says that a routine may be missing when the account goes away halfway, and touches no other account", async () => {
    await commitOnce(); cleanup();
    routines = routines.map((r, i) => (i === 0 ? { ...r, name: "My own day" } : r)); removeAccountItem(h, PROGRAM_DOC_KEY);
    const undo = await commitOnce(); saves = "hold"; const answer = undo();
    await held(); expect(week().program).toBeNull();
    const other = bindAccount(USER_B), sent = vi.mocked(fetch).mock.calls.length; await release();
    expect(await answer).toEqual({ undid: "part", message: "You signed out before Undo finished, so a routine it replaced may not be back." });
    expect(vi.mocked(fetch).mock.calls).toHaveLength(sent);
    expect([SCHEDULE_KEY, PROGRAM_DOC_KEY].map((key) => localStorage.getItem(accountKey(other, key)))).toEqual([null, null]);
    expect(await undo()).toMatchObject({ undid: "part" });
  });

  it("undoes only its own commit when the same program is added again", async () => {
    writeAccountItem(h, SCHEDULE_KEY, OLD_WEEK);
    const first = await commitOnce(), once = week(); cleanup(); await new Promise((go) => setTimeout(go, 5));
    const second = await commitOnce(), twice = week();
    expect(await first()).toEqual({ undid: "none", message: "Your training week has changed since, so Undo left it alone." }); expect(week()).toEqual(twice);
    expect(await second()).toMatchObject({ undid: "all" }); expect(week()).toEqual(once);
    expect(await first()).toMatchObject({ undid: "all" }); expect(week()).toEqual({ schedule: OLD_WEEK, program: null });
  });

  it("does not say that the week is back when the phone could not store it, and tries again", async () => {
    writeAccountItem(h, SCHEDULE_KEY, OLD_WEEK);
    const undo = await commitOnce(), before = week();
    vi.mocked(undoProgramCommit).mockResolvedValueOnce({ ok: true, message: "Schedule and program restored." });
    expect(await undo()).toEqual({ undid: "none", message: "Nothing was undone: this phone could not store your earlier week.", again: true });
    expect(week()).toEqual(before);
    expect(await undo()).toMatchObject({ undid: "all" }); expect(week()).toEqual({ schedule: OLD_WEEK, program: null });
  });

  it("does nothing for an account that has signed out", async () => {
    const undo = await commitOnce(), before = week(); unbindAccount(); bindAccount(USER_B);
    expect(await undo()).toEqual({ undid: "none", message: "Signed out — nothing was changed." }); expect(week()).toEqual(before);
  });
});
