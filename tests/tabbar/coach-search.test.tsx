// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TabBar, { isTypingField, tabBarLayout } from "@/components/TabBar";
import { BUBBLE, COMPACT_SPLIT, SPLIT } from "@/components/dock/dock-motion";
import { TABS, tabSlots } from "@/components/dock/TabCapsule";
import { clearCoachDockText, COACH_DOCK_SUBMIT_EVENT, useCoachDockSubmit } from "@/components/coach/use-dock-submit";
import { useDockIntents, type DockIntent } from "@/components/coach/attachments/dock-handoff";
import { useBroadcastDockComposerState, type DockComposerState } from "@/components/coach/use-dock-composer-state";
import { COMPOSER_OFFLINE_COPY } from "@/lib/coach/chat-state";
import { PERMISSION_COPY } from "@/lib/coach/dictation";
import type { SpeechHandlers } from "@/lib/coach/speech-api";
import { announceSettingsChanged } from "@/lib/settings-events";
import { loadStore, saveStore } from "@/lib/store";

const defaultCaps = () => ({ coach: true, scan: true, captureMethods: ["photo"] as string[] });
const state = vi.hoisted(() => ({
  path: "/coach", push: vi.fn(), replace: vi.fn(), handlers: [] as SpeechHandlers[],
  caps: { coach: true, scan: true, captureMethods: ["photo"] as string[] }, weightUnit: null as "lb" | "kg" | null,
}));
vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true,
  startListening: (h: SpeechHandlers) => { state.handlers.push(h); return { stop: vi.fn(), abort: vi.fn() }; },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => state.path, useRouter: () => ({ push: state.push, replace: state.replace }),
}));
vi.mock("@/components/dock/ChatOverlay", () => ({
  default: ({ scope }: { scope: unknown }) =>
    <div role="dialog" aria-label="Chat with JADOS" data-scope={JSON.stringify(scope)} />,
}));
vi.mock("@/components/CapabilitiesProvider", () => ({ useCapabilities: () => state.caps }));
vi.mock("@/lib/store", async (orig) => {
  const actual = await orig<typeof import("@/lib/store")>();
  return { ...actual, loadStore: () => {
    const s = actual.loadStore();
    return state.weightUnit ? { ...s, settings: { ...s.settings, weightUnit: state.weightUnit } } : s;
  } };
});

const has = (name: string | RegExp) => Boolean(btn(name));
const dlg = () => screen.getByRole("dialog", { name: "Chat with JADOS" });
const qDlg = () => screen.queryByRole("dialog", { name: "Chat with JADOS" });
const expanded = () => btn("Attach").getAttribute("aria-expanded");
const pickPhoto = (container: HTMLElement, name: string) => {
  const file = new File(["x"], name, { type: "image/jpeg" });
  fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"][capture]')!, { target: { files: [file] } });
  return file;
};
const Broadcaster = ({ s }: { s: DockComposerState }) => (useBroadcastDockComposerState(s), null);
const broadcast = (s: DockComposerState) => render(<Broadcaster s={s} />);
const field = () => screen.getByRole("searchbox", { name: "Ask JADOS" }) as HTMLTextAreaElement;
const form = () => field().closest("form")!;
const btn = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const qBtn = (name: string | RegExp) => screen.queryByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(btn(name));
const typeAsk = (value: string) => fireEvent.change(field(), { target: { value } });
const openTray = () => (click("Attach"), within(screen.getByRole("group", { name: "Add to your question" })));
const openWeigh = () => { click("Attach"); click("Weigh in"); };
const trayLabels = (t: ReturnType<typeof within>) => t.getAllByRole("button").map((b: HTMLElement) => b.getAttribute("aria-label"));
const weightBox = () => screen.getByRole("textbox", { name: /Weight in/ }) as HTMLInputElement;
const qWeight = () => screen.queryByRole("textbox", { name: /Weight in/ });
const mount = (path = "/coach") => { state.path = path; return render(<TabBar />); };
const mountOpen = (path = "/") => { const u = mount(path); click("Ask JADOS"); return u; };
const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
const UNAVAIL = "JADOS is unavailable right now. Try again in a minute.";

function listen<T>(type: string, take: (detail: T) => void): () => void {
  const receive = (e: Event) => { const d = (e as CustomEvent<T & { received?: boolean }>).detail; d.received = true; take(d); };
  window.addEventListener(type, receive);
  return () => window.removeEventListener(type, receive);
}
const sent: string[] = [];
const onSubmit = (e: Event) => { sent.push((e as CustomEvent<{ text: string }>).detail.text); };

afterEach(() => {
  cleanup(); clearCoachDockText(); sent.length = 0; window.removeEventListener(COACH_DOCK_SUBMIT_EVENT, onSubmit);
  delete document.body.dataset.typing; state.handlers.length = 0; state.path = "/coach"; state.caps = defaultCaps();
  state.weightUnit = null; state.push.mockReset(); state.replace.mockReset(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("the JADOS bubble on /coach", () => {
  it("hides thinking copy and spark logo, starts stretched with capsule folded", () => {
    broadcast({ disabled: true, scanDisabled: false, offline: false, thinking: true }); mount();
    expect([document.querySelector("[data-dock-thinking]"), screen.queryByText(/is thinking/), field().placeholder,
      form().hasAttribute("inert"), has("Attach"), has("Show all tabs")]).toEqual([null, null, "Ask JADOS", false, true, true]);
    for (const svg of Array.from(form().querySelectorAll("svg"))) expect(svg.closest("button")).not.toBeNull();
  });

  it("keeps Record+Send at draft end, collapses when caret moves, clears after blur, and clears on Escape", async () => {
    mount(); expect([has("Record message"), qBtn("Send message")]).toEqual([true, null]);
    typeAsk("Is rice okay tonight?");
    expect([has("Record message"), has("Send message"), qBtn("Clear text")]).toEqual([true, true, null]);
    click("Send message"); expect(field().value).toBe("");
    typeAsk("Add oats"); field().setSelectionRange(0, 0); fireEvent.select(field());
    expect([qBtn("Record message"), has("Send")]).toEqual([null, true]);
    await waitFor(() => expect(qBtn("Send message")).toBeNull());
    fireEvent.blur(field()); click("Clear text");
    expect([field().value, has("Record message")]).toEqual(["", true]);
    await waitFor(() => expect(qBtn("Clear text")).toBeNull());
    typeAsk("liquid glass"); fireEvent.keyDown(field(), { key: "Escape" }); expect(field().value).toBe("");
  });

  it("dictates into field, locks read-only, shows permission notice, and restores Record on refocus", () => {
    mount(); expect(field().readOnly).toBe(false); click("Record message"); expect(field().readOnly).toBe(true);
    const listening = document.querySelector('[data-dock-assistant] [data-expression="listen"]');
    expect([Boolean(listening), listening?.closest("button"), has("Attach")]).toEqual([true, null, true]);
    act(() => state.handlers[0].onSegment({ text: "add avocado", final: true }));
    expect(field().value).toBe("add avocado");
    click("Stop recording"); act(() => state.handlers[0].onEnd());
    expect([field().readOnly, has("Send"), qBtn("Record message")]).toEqual([false, true, null]);
    fireEvent.focus(field()); expect([has("Record message"), has("Send message")]).toEqual([true, true]);
    click("Record message"); act(() => state.handlers.at(-1)!.onError("not-allowed"));
    expect(screen.getByRole("status").textContent).toBe(PERMISSION_COPY);
  });

  it("opens attach tray, hands camera photo to coach, routes Chat/draft, and handles weigh-in unit events", () => {
    let intent: unknown = null; let received = "";
    const stopA = listen<DockIntent>("coach:dock-attach", (d) => { intent = { kind: d.kind, file: d.file }; });
    const stopS = listen<{ text: string }>("coach:dock-submit", (d) => { received = d.text; });
    const { container } = mount(); const tray = openTray();
    expect([btn("Hide attach options").getAttribute("aria-expanded"), trayLabels(tray)])
      .toEqual(["true", ["Take a photo", "Upload a photo", "Weigh in", "Open chat"]]);
    click("Take a photo"); const photo = pickPhoto(container, "label.jpg");
    expect([intent, expanded()]).toEqual([{ kind: "photo", file: photo }, "false"]);
    openTray(); click("Open chat"); expect([expanded(), document.activeElement]).toEqual(["false", field()]);
    typeAsk("Swap bread for a tortilla"); openTray(); click("Open chat");
    expect([received, field().value]).toEqual(["Swap bread for a tortilla", ""]);
    received = ""; typeAsk("Swap bread for a tortilla"); fireEvent.submit(form());
    expect([received, field().value]).toEqual(["Swap bread for a tortilla", ""]);
    received = ""; openWeigh();
    expect([weightBox().getAttribute("aria-label"), qBtn(/Send weigh-in/), received]).toEqual(["Weight in lb", null, ""]);
    const s = loadStore(); saveStore({ ...s, settings: { ...s.settings, weightUnit: "kg" } }, { silent: true });
    act(() => announceSettingsChanged()); expect(weightBox().getAttribute("aria-label")).toBe("Weight in kg");
    saveStore({ ...s, settings: { ...s.settings, weightUnit: "lb" } }, { silent: true });
    expect(state.push).not.toHaveBeenCalled(); stopA(); stopS();
  });

  it.each([false, true])("carries pending/success send feedback onto CoachMic (submitted=%s)", (submitted) => {
    mount(); typeAsk("Swap bread for a tortilla");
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
    typeAsk(typed); fireEvent.submit(form()); expect(field().value).toBe(after);
  });

  it("disables field/tray offline, recovers online, and unfolds capsule on Show all tabs", () => {
    mount(); const b = broadcast({ disabled: true, scanDisabled: false, offline: true });
    expect([field().disabled, field().placeholder]).toEqual([true, COMPOSER_OFFLINE_COPY]);
    openTray();
    expect([btn("Take a photo").disabled, btn("Weigh in").disabled, btn("Open chat").disabled]).toEqual([true, true, false]);
    act(() => b.rerender(<Broadcaster s={{ disabled: false, scanDisabled: false, offline: false }} />));
    expect([field().disabled, field().placeholder]).toEqual([false, "Ask JADOS"]);
    click("Show all tabs"); expect([form().hasAttribute("inert"), has("Ask JADOS")]).toEqual([true, true]);
    for (const label of ["Shop", "Train", "Community"]) expect(screen.getByRole("link", { name: label })).toBeTruthy();
  });
});

describe("the JADOS bubble away from /coach and coach-off", () => {
  it("rests as a bubble, expands/focuses on tap, ignores disabled broadcast, and handles Escape layers", () => {
    mount("/"); expect([form().hasAttribute("inert"), Boolean(screen.getByRole("link", { name: "Train" }))]).toEqual([true, true]);
    click("Ask JADOS");
    expect([form().hasAttribute("inert"), document.activeElement, has("Show all tabs")]).toEqual([false, field(), true]);
    fireEvent.keyDown(field(), { key: "Escape" }); expect(form().hasAttribute("inert")).toBe(true);
    cleanup(); mountOpen("/foods"); broadcast({ disabled: true, scanDisabled: true, offline: true });
    expect([field().disabled, field().placeholder]).toEqual([false, "Ask JADOS"]);
    typeAsk("keep me"); openTray(); fireEvent.keyDown(field(), { key: "Escape" });
    expect([expanded(), field().value]).toEqual(["false", "keep me"]);
  });

  it.each([false, true])("hands a typed draft to the page-scoped chat overlay (viaTray=%s)", (viaTray) => {
    const { unmount } = mountOpen("/foods"); typeAsk("What goes with salmon?");
    if (viaTray) { openTray(); click("Open chat"); } else fireEvent.submit(form());
    expect(state.push).not.toHaveBeenCalled();
    if (!viaTray) expect(JSON.parse(dlg().getAttribute("data-scope")!)).toEqual({ kind: "page", page: "foods" });
    else expect(dlg()).toBeTruthy();
    unmount(); const got: string[] = [];
    const Coach = ({ ready }: { ready: boolean }) => (useCoachDockSubmit((t) => { got.push(t); }, ready), null);
    const c = render(<Coach ready={false} />); expect(got).toEqual([]);
    c.rerender(<Coach ready />); expect(got).toEqual(["What goes with salmon?"]);
    c.rerender(<Coach ready />); expect(got).toHaveLength(1);
  });

  it("keeps a meal photo in the overlay and opens chat from the attach tray", () => {
    const { container, unmount } = mountOpen("/"); openTray(); click("Take a photo");
    const photo = pickPhoto(container, "plate.jpg");
    expect([state.push.mock.calls.length, Boolean(dlg())]).toEqual([0, true]);
    unmount(); const got: DockIntent[] = [];
    render((() => { const C = () => (useDockIntents((i) => { got.push(i); }, true), null); return <C />; })());
    expect(got).toEqual([{ kind: "photo", file: photo }]);
    cleanup(); mountOpen("/foods"); openTray(); click("Open chat");
    expect([state.push.mock.calls.length, Boolean(dlg()), expanded()]).toEqual([0, true, "false"]);
  });

  it("drops a photo that never reached a chat when that chat closes", async () => {
    const { container, unmount } = mountOpen("/"); openTray(); click("Take a photo"); pickPhoto(container, "dinner.jpg");
    expect(dlg()).toBeTruthy(); fireEvent.keyDown(field(), { key: "Escape" }); await waitFor(() => expect(qDlg()).toBeNull());
    unmount(); const got: DockIntent[] = [];
    render((() => { const C = () => (useDockIntents((i) => { got.push(i); }, true), null); return <C />; })());
    expect(got).toEqual([]);
  });

  it.each([["/coach", "how much protein is left today?"], ["/", "what should I eat for dinner"]])(
    "with coach off on %s, keeps draft and shows unavailable", (path, text) => {
      state.caps = { coach: false, scan: false, captureMethods: ["photo"] };
      window.addEventListener(COACH_DOCK_SUBMIT_EVENT, onSubmit);
      if (path === "/coach") mount(path); else mountOpen(path);
      typeAsk(text); fireEvent.keyDown(field(), { key: "Enter" });
      expect([field().value, sent, screen.getByRole("status").textContent]).toEqual([text, [], UNAVAIL]);
      if (path !== "/coach") expect(qDlg()).toBeNull();
    },
  );

  it("with coach off offers only Weigh in, gates photo tiles, omits Scan, and stacks tiles", () => {
    state.caps = { coach: false, scan: false, captureMethods: ["photo"] }; mountOpen("/");
    expect([trayLabels(openTray()), qDlg()]).toEqual([["Weigh in"], null]);
    cleanup(); state.caps = { coach: true, scan: true, captureMethods: [] }; mount();
    expect(trayLabels(openTray())).toEqual(["Weigh in", "Open chat"]);
    cleanup(); state.caps = defaultCaps(); mount(); const tray = openTray();
    expect([trayLabels(tray), tray.queryByRole("button", { name: "Scan" }),
      document.querySelector<HTMLInputElement>('input[type="file"][capture]')?.getAttribute("capture")])
      .toEqual([["Take a photo", "Upload a photo", "Weigh in", "Open chat"], null, "environment"]);
    for (const tile of tray.getAllByRole("button")) expect(tile.className.split(/\s+/)).toContain("flex-col");
  });

  it("re-reads weightUnit, keeps typed weight across close/reopen, and resets after fold", async () => {
    state.weightUnit = "lb"; mount(); openWeigh(); expect(weightBox().getAttribute("aria-label")).toBe("Weight in lb");
    fireEvent.change(weightBox(), { target: { value: "181.4" } }); click("Close weigh-in");
    expect(document.activeElement).toBe(btn("Attach")); await waitFor(() => expect(qWeight()).toBeNull());
    state.weightUnit = "kg"; openWeigh();
    expect([weightBox().getAttribute("aria-label"), weightBox().value]).toEqual(["Weight in kg", "181.4"]);
    fireEvent.keyDown(field(), { key: "Escape" }); await waitFor(() => expect(qWeight()).toBeNull());
    cleanup(); mountOpen("/"); openWeigh(); expect(qWeight()).toBeTruthy();
    click("Show all tabs"); expect(form().hasAttribute("inert")).toBe(true);
    await waitFor(() => expect(qWeight()).toBeNull()); click("Ask JADOS");
    await waitFor(() => expect(qWeight()).toBeNull()); expect(expanded()).toBe("false");
  });
});

const LABEL_PX: Record<string, Record<string, number>> = {
  "Schibsted Grotesk": { Today: 35.16, Shop: 29.5, Train: 29.18, Community: 66.33 },
  "Space Grotesk": { Today: 35.1, Shop: 29.76, Train: 28.19, Community: 66.25 },
  Inter: { Today: 35.53, Shop: 29.95, Train: 29.27, Community: 67.14 },
};

describe("tab label widths and typing step-aside", () => {
  function dockAt(viewport: number) {
    const row = Math.min(viewport - 32, 416);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: row, height: 64 } as DOMRect);
    mount("/community");
    const capsule = row - (tabBarLayout(viewport, TABS.length).compact ? COMPACT_SPLIT : SPLIT) - BUBBLE;
    return { capsule, tabs: TABS.map((t) => {
      const link = screen.getByRole("link", { name: t.label });
      const target = Number.parseFloat(link.parentElement!.style.width);
      return { label: t.label, target, text: target - (link.className.split(" ").includes("px-1") ? 8 : 0) };
    }) };
  }

  it.each([320, 344, 359, 360, 375, 390, 430, 768])("shows all four names at %i px on >=44 px targets", (vp) => {
    const { capsule, tabs } = dockAt(vp);
    for (const { label, target, text } of tabs) {
      expect(target, label).toBeGreaterThanOrEqual(44);
      for (const [face, widths] of Object.entries(LABEL_PX)) expect(text, `${label} in ${face}`).toBeGreaterThan(widths[label] + 1);
    }
    expect(tabs.reduce((sum, t) => sum + t.target, 0)).toBeLessThanOrEqual(capsule - 12 + 0.01);
  });

  it("reflows slots on resize, marks current tab, keeps equal shares, and compacts below 360 px", () => {
    const observers = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private notify: () => void) {}
      observe() { observers.add(this.notify); }
      disconnect() { observers.delete(this.notify); }
      unobserve() {}
    });
    let row = 416;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width: row, height: 64 } as DOMRect));
    mount("/community");
    const capsule = document.querySelector<HTMLElement>("[data-dock-capsule]")!;
    const chat = document.querySelector<HTMLElement>("[data-dock-assistant]")!;
    for (const vp of [320, 390, 360, 359, 320]) {
      row = vp - 32;
      act(() => observers.forEach((n) => n()));
      expect([capsule.style.flexGrow, chat.style.flexGrow, chat.style.flexBasis]).toEqual(["1", "0", "64px"]);
      let right = 0;
      for (const { label } of TABS) {
        const slot = screen.getByRole("link", { name: label }).parentElement!;
        const [x, w] = [Number.parseFloat(slot.style.left), Number.parseFloat(slot.style.width)];
        expect(x + 0.01).toBeGreaterThanOrEqual(right);
        expect(w).toBeGreaterThanOrEqual(44);
        right = x + w;
      }
      expect(right).toBeCloseTo(row - BUBBLE - (vp < 360 ? COMPACT_SPLIT : SPLIT) - 6);
    }
    expect(TABS.map((t) => t.label)).toEqual(["Today", "Shop", "Train", "Community"]);
    expect(screen.getAllByRole("link", { current: "page" }).map((l) => l.textContent)).toEqual(["Community"]);
    expect(new Set(tabSlots(400, [80, 80, undefined, undefined]).map((s) => s.w)).size).toBe(1);
    expect(tabSlots(6 * 2 + 44 * 3 + 50, [undefined, undefined, undefined, 80], 0).map((s) => s.w)).toEqual([44, 44, 44, 50]);
    expect([tabBarLayout(320, 4).compact, tabBarLayout(390, 4).compact]).toEqual([true, false]);
  });

  it("steps aside for page fields (waiting for mouseUp), ignores its own ask field, and checks input types", async () => {
    state.path = "/";
    render(<><input aria-label="Weight" /><button type="button">Complete set 2</button><TabBar /></>);
    const button = btn("Complete set 2");
    act(() => screen.getByLabelText("Weight").focus());
    expect(document.body.dataset.typing).toBe("field");
    await act(async () => {
      fireEvent.pointerDown(button); fireEvent.pointerUp(button); fireEvent.mouseDown(button);
      button.focus(); await frame(); await frame();
    });
    expect(document.body.dataset.typing).toBe("field");
    await act(async () => { fireEvent.mouseUp(button); await frame(); });
    expect(document.body.dataset.typing).toBeUndefined();
    act(() => screen.getByRole("searchbox", { name: /^Ask / }).focus());
    expect(document.body.dataset.typing).toBeUndefined();
    const box = document.createElement("input"); box.type = "checkbox";
    expect([isTypingField(document.createElement("input")), isTypingField(box),
      isTypingField(document.createElement("textarea")), isTypingField(document.createElement("button"))])
      .toEqual([true, false, true, false]);
  });
});
