// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DashComposer from "@/components/coach/DashComposer";
import { useDockIntents, type DockIntent } from "@/components/coach/attachments/dock-handoff";
import { clearDockIntent } from "@/components/coach/attachments/dock-intent";
import { clearCoachDockText, COACH_DOCK_SUBMIT_EVENT, useCoachDockSubmit } from "@/components/coach/use-dock-submit";
import { attachedSource, attachSource, clearUnsent, unsentWords } from "@/components/dock/unsent";
import { useBroadcastDockComposerState, type DockComposerState } from "@/components/coach/use-dock-composer-state";
import { COMPOSER_OFFLINE_COPY } from "@/lib/coach/chat-state";
import { PERMISSION_COPY } from "@/lib/coach/dictation";
import { askSource } from "@/lib/coach/source";
import type { SpeechHandlers } from "@/lib/coach/speech-api";
import { announceSettingsChanged } from "@/lib/settings-events";
import { loadStore, saveStore } from "@/lib/store";

const defaultCaps = () => ({ coach: true, scan: true, captureMethods: ["photo"] as string[] });
const state = vi.hoisted(() => ({
  handlers: [] as SpeechHandlers[], weightUnit: null as "lb" | "kg" | null,
  caps: { coach: true, scan: true, captureMethods: ["photo"] as string[] },
}));
vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true,
  startListening: (h: SpeechHandlers) => { state.handlers.push(h); return { stop: vi.fn(), abort: vi.fn() }; },
}));
vi.mock("@/components/CapabilitiesProvider", () => ({ useCapabilities: () => state.caps }));
vi.mock("@/lib/store", async (orig) => {
  const actual = await orig<typeof import("@/lib/store")>();
  return { ...actual, loadStore: () => {
    const s = actual.loadStore();
    return state.weightUnit ? { ...s, settings: { ...s.settings, weightUnit: state.weightUnit } } : s;
  } };
});

const field = () => screen.getByRole("searchbox", { name: "Ask JADOS" }) as HTMLTextAreaElement;
const form = () => field().closest("form")!;
const btn = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const qBtn = (name: string | RegExp) => screen.queryByRole("button", { name });
const has = (name: string | RegExp) => Boolean(btn(name));
const click = (name: string | RegExp) => fireEvent.click(btn(name));
const write = (value: string) => fireEvent.change(field(), { target: { value } });
const expanded = () => btn(/^(Attach|Hide attach options)$/).getAttribute("aria-expanded");
const openTray = () => (click("Attach"), within(screen.getByRole("group", { name: "Add to your question" })));
const openWeigh = () => { click("Attach"); click("Weigh in"); };
const trayLabels = (t: ReturnType<typeof within>) => t.getAllByRole("button").map((b: HTMLElement) => b.getAttribute("aria-label"));
const weightBox = () => screen.getByRole("textbox", { name: /Weight in/ }) as HTMLInputElement;
const qWeight = () => screen.queryByRole("textbox", { name: /Weight in/ });
const pickPhoto = (container: HTMLElement, name: string) => {
  const file = new File(["x"], name, { type: "image/jpeg" });
  fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"][capture]')!, { target: { files: [file] } });
  return file;
};
const Broadcaster = ({ s }: { s: DockComposerState }) => (useBroadcastDockComposerState(s), null);
const broadcast = (s: DockComposerState) => render(<Broadcaster s={s} />);
const FOODS = { kind: "page", page: "foods" } as const, WHOLE = { kind: "global" } as const;
const mount = () => render(<DashComposer scope={FOODS} />);
function listen<T>(type: string, take: (detail: T) => void): () => void {
  const receive = (e: Event) => { const d = (e as CustomEvent<T & { received?: boolean }>).detail; d.received = true; take(d); };
  window.addEventListener(type, receive);
  return () => window.removeEventListener(type, receive);
}

afterEach(() => {
  cleanup(); clearCoachDockText(); clearUnsent(); clearDockIntent(); state.handlers.length = 0; state.caps = defaultCaps();
  state.weightUnit = null; vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("the box to ask Dash in", () => {
  it("has no thinking copy, and no picture outside a button", () => {
    broadcast({ disabled: true, scanDisabled: false, offline: false, thinking: true }); mount();
    expect([screen.queryByText(/is thinking/), field().placeholder, has("Attach")]).toEqual([null, "Ask JADOS", true]);
    for (const svg of Array.from(form().querySelectorAll("svg"))) expect(svg.closest("button")).not.toBeNull();
  });

  it("keeps Record+Send at the end of the words, Send alone when the caret moves, and Clear after blur", async () => {
    mount(); expect([has("Record message"), qBtn("Send message")]).toEqual([true, null]);
    write("Is rice okay tonight?");
    expect([has("Record message"), has("Send message"), qBtn("Clear text")]).toEqual([true, true, null]);
    click("Send message"); expect(field().value).toBe("");
    write("Add oats"); field().setSelectionRange(0, 0); fireEvent.select(field());
    expect([qBtn("Record message"), has("Send")]).toEqual([null, true]);
    await waitFor(() => expect(qBtn("Send message")).toBeNull());
    fireEvent.blur(field()); click("Clear text");
    expect([field().value, has("Record message")]).toEqual(["", true]);
    await waitFor(() => expect(qBtn("Clear text")).toBeNull());
  });

  it("closes the tray or the weigh-in on Escape from wherever the focus is, leaves the next one to Dash, and keeps the words", async () => {
    // `fireEvent` answers false when the box has taken the key for itself.
    const taken = (at: Element) => !fireEvent.keyDown(at, { key: "Escape" });
    mount(); write("keep me"); openTray(); expect([taken(field()), expanded()]).toEqual([true, "false"]);
    openTray(); const plus = btn("Hide attach options"); expect([taken(plus), expanded(), document.activeElement === plus]).toEqual([true, "false", true]);
    openWeigh(); fireEvent.change(weightBox(), { target: { value: "18" } });
    expect(taken(weightBox())).toBe(true); await waitFor(() => expect(qWeight()).toBeNull());
    expect([taken(field()), field().value]).toEqual([false, "keep me"]);
    openWeigh(); expect(weightBox().value).toBe("18");
  });

  it("gives back words that waited for the conversation and could not be sent", () => {
    mount(); write("Compare this with my last chat"); fireEvent.submit(form()); expect(field().value).toBe("");
    const Coach = () => (useCoachDockSubmit(() => false, true), null);
    render(<Coach />); expect(field().value).toBe("Compare this with my last chat");
  });

  it("keeps unsent words from one Dash to the next, with the page they were last written on", () => {
    const first = mount(); write("Is rice"); first.unmount();
    const coach = render(<DashComposer scope={WHOLE} />);
    expect([field().value, unsentWords()]).toEqual(["Is rice", { words: "Is rice", about: FOODS }]);
    write("Is rice okay?"); coach.unmount(); expect(unsentWords()).toEqual({ words: "Is rice okay?", about: WHOLE });
  });

  it("takes what Dash was opened from along with one question, when both fit in a message", () => {
    const sent: string[] = [], stop = listen<{ text: string }>(COACH_DOCK_SUBMIT_EVENT, (d) => { sent.push(d.text); });
    attachSource(askSource("Rice bowl", "Rice · 180 g", "basket")); mount();
    expect(field().placeholder).toBe("Ask about this");
    write("x".repeat(1980)); fireEvent.submit(form());
    expect([sent, screen.getByRole("status").textContent, attachedSource()?.title]).toEqual([[], "Shorten your question, or remove what it is about.", "Rice bowl"]);
    write("Is it enough for two?"); expect(screen.queryByRole("status")).toBeNull(); fireEvent.submit(form());
    write("And for three?"); fireEvent.submit(form()); stop();
    expect([sent, attachedSource(), field().value]).toEqual([["Is it enough for two?\n\nSource · Rice bowl\nRice · 180 g", "And for three?"], null, ""]);
  });

  it("says when dictated words are too long to send, also when they are about nothing in particular", () => {
    const send = vi.fn(), stop = listen(COACH_DOCK_SUBMIT_EVENT, send); mount(); write("x".repeat(2001)); fireEvent.submit(form()); stop();
    expect([send.mock.calls.length, screen.getByRole("status").textContent]).toEqual([0, "Shorten your question."]);
    write("x".repeat(2000)); expect(screen.queryByRole("status")).toBeNull();
  });

  it("dictates into the box, locks it read-only, shows the permission notice, and restores Record on refocus", () => {
    mount(); expect(field().readOnly).toBe(false); click("Record message"); expect(field().readOnly).toBe(true);
    const listening = form().querySelector('[data-expression="listen"]');
    expect([Boolean(listening), listening?.closest("button"), has("Attach")]).toEqual([true, null, true]);
    act(() => state.handlers[0].onSegment({ text: "add avocado", final: true }));
    expect(field().value).toBe("add avocado");
    click("Stop recording"); act(() => state.handlers[0].onEnd());
    expect([field().readOnly, has("Send"), qBtn("Record message")]).toEqual([false, true, null]);
    fireEvent.focus(field()); expect([has("Record message"), has("Send message")]).toEqual([true, true]);
    click("Record message"); act(() => state.handlers.at(-1)!.onError("not-allowed"));
    expect(screen.getByRole("status").textContent).toBe(PERMISSION_COPY);
  });

  it("hands a photo and typed words to the conversation, and follows the weight unit", () => {
    let intent: unknown = null; let received = "";
    const stopA = listen<DockIntent>("coach:dock-attach", (d) => { intent = { kind: d.kind, file: d.file }; });
    const stopS = listen<{ text: string }>(COACH_DOCK_SUBMIT_EVENT, (d) => { received = d.text; });
    const { container } = mount(); const tray = openTray();
    expect([expanded(), trayLabels(tray)]).toEqual(["true", ["Take a photo", "Upload a photo", "Weigh in"]]);
    click("Take a photo"); const photo = pickPhoto(container, "label.jpg");
    expect([intent, expanded()]).toEqual([{ kind: "photo", file: photo }, "false"]);
    write("Swap bread for a tortilla"); fireEvent.submit(form());
    expect([received, field().value]).toEqual(["Swap bread for a tortilla", ""]);
    received = ""; openWeigh();
    expect([weightBox().getAttribute("aria-label"), qBtn(/Send weigh-in/), received]).toEqual(["Weight in lb", null, ""]);
    const s = loadStore(); saveStore({ ...s, settings: { ...s.settings, weightUnit: "kg" } }, { silent: true });
    act(() => announceSettingsChanged()); expect(weightBox().getAttribute("aria-label")).toBe("Weight in kg");
    saveStore({ ...s, settings: { ...s.settings, weightUnit: "lb" } }, { silent: true }); stopA(); stopS();
  });

  it("keeps what is sent before the conversation is there, and hands it over once", () => {
    const { container, unmount } = mount(); write("What goes with salmon?"); fireEvent.submit(form());
    openTray(); const photo = pickPhoto(container, "plate.jpg"); unmount();
    const words: string[] = [], photos: DockIntent[] = [];
    const Coach = ({ ready }: { ready: boolean }) => (
      useCoachDockSubmit((t) => { words.push(t); }, ready), useDockIntents((i) => { photos.push(i); }, ready), null);
    const c = render(<Coach ready={false} />); expect([words, photos]).toEqual([[], []]);
    c.rerender(<Coach ready />); c.rerender(<Coach ready />);
    expect([words, photos]).toEqual([["What goes with salmon?"], [{ kind: "photo", file: photo }]]);
  });

  it.each([false, true])("carries pending/success send feedback onto CoachMic (submitted=%s)", (submitted) => {
    mount(); write("Swap bread for a tortilla");
    if (submitted) { fireEvent.submit(form()); expect(field().value).toBe(""); }
    const control = form().querySelector("[data-composer-main]") as HTMLButtonElement;
    const b = broadcast({ disabled: false, scanDisabled: false, offline: false,
      sendFeedbackState: "pending", sendFeedbackClassName: "feedback-control" });
    expect([control.getAttribute("aria-label"), control.disabled]).toEqual(["Sending message", true]);
    if (submitted) expect(control.getAttribute("data-feedback-state")).toBe("pending");
    else expect(control.className).toContain("feedback-control");
    act(() => b.rerender(<Broadcaster s={{ disabled: false, scanDisabled: false, offline: false,
      sendFeedbackState: "success", sendFeedbackClassName: "feedback-control" }} />));
    expect(btn("Message sent")).toBe(control);
  });

  it.each([[false, "Other?", "Other?"], [true, "Salmon?", ""]])("accept=%s controls draft clear", (acc, typed, after) => {
    mount(); render((() => { const C = () => (useCoachDockSubmit(() => acc, true), null); return <C />; })());
    write(typed); fireEvent.submit(form()); expect(field().value).toBe(after);
  });

  it("disables the box and the tray offline, and recovers online", () => {
    mount(); const b = broadcast({ disabled: true, scanDisabled: false, offline: true });
    expect([field().disabled, field().placeholder]).toEqual([true, COMPOSER_OFFLINE_COPY]);
    openTray(); expect([btn("Take a photo").disabled, btn("Weigh in").disabled]).toEqual([true, true]);
    act(() => b.rerender(<Broadcaster s={{ disabled: false, scanDisabled: false, offline: false }} />));
    expect([field().disabled, field().placeholder]).toEqual([false, "Ask JADOS"]);
  });

  it("with the coach off keeps the words, says so, and offers only the weigh-in", () => {
    state.caps = { coach: false, scan: false, captureMethods: ["photo"] };
    const sent: string[] = [], stop = listen<{ text: string }>(COACH_DOCK_SUBMIT_EVENT, (d) => { sent.push(d.text); });
    mount(); write("what should I eat for dinner"); fireEvent.keyDown(field(), { key: "Enter" });
    expect([field().value, sent, screen.getByRole("status").textContent])
      .toEqual(["what should I eat for dinner", [], "JADOS is unavailable right now. Try again in a minute."]);
    expect(trayLabels(openTray())).toEqual(["Weigh in"]); stop();
  });

  it("offers photos only where they are on, stacks its tiles, and asks for the camera behind the phone", () => {
    state.caps = { coach: true, scan: true, captureMethods: [] }; mount(); expect(trayLabels(openTray())).toEqual(["Weigh in"]);
    cleanup(); state.caps = defaultCaps(); mount(); const tray = openTray();
    expect([trayLabels(tray), document.querySelector<HTMLInputElement>('input[type="file"][capture]')?.getAttribute("capture")])
      .toEqual([["Take a photo", "Upload a photo", "Weigh in"], "environment"]);
    for (const tile of tray.getAllByRole("button")) expect(tile.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex-col", "min-h-14"]));
  });

  it("re-reads the weight unit and keeps a typed weight across close and reopen", async () => {
    state.weightUnit = "lb"; mount(); openWeigh(); expect(weightBox().getAttribute("aria-label")).toBe("Weight in lb");
    fireEvent.change(weightBox(), { target: { value: "181.4" } }); click("Close weigh-in");
    expect(document.activeElement).toBe(btn("Attach")); await waitFor(() => expect(qWeight()).toBeNull());
    openWeigh(); expect(weightBox().value).toBe("181.4");
    state.weightUnit = "kg"; act(() => announceSettingsChanged());
    expect([weightBox().getAttribute("aria-label"), weightBox().value]).toEqual(["Weight in kg", ""]);
  });
});
