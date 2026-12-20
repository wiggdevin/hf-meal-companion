// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SpeechHandlers } from "@/lib/coach/speech-api";
import { btn, role } from "@/tests/helpers/coloc/components/_helpers-b";

vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true,
  startListening: (_h: SpeechHandlers) => ({ stop: vi.fn(), abort: vi.fn() }),
}));

type Listener = (event?: unknown) => void;
const target = () => {
  const listeners: Record<string, Set<Listener>> = {};
  return {
    listeners,
    addEventListener: vi.fn((t: string, fn: Listener) => { (listeners[t] ??= new Set()).add(fn); }),
    removeEventListener: vi.fn((t: string, fn: Listener) => { listeners[t]?.delete(fn); }),
    emit: (t: string) => [...(listeners[t] ?? [])].forEach((fn) => fn()),
  };
};
const worker = (state = "installed") => ({ ...target(), state, postMessage: vi.fn() });
type Worker = ReturnType<typeof worker>;
type Reg = ReturnType<typeof target> & { waiting: Worker | null; installing: Worker | null; update: ReturnType<typeof vi.fn> };

let container: ReturnType<typeof target> & { register: ReturnType<typeof vi.fn>; controller: object | null };
let reg: Reg;
function install(waiting: Worker | null = null, controller: object | null = {}) {
  reg = { ...target(), waiting, installing: null, update: vi.fn(async () => undefined) };
  container = { ...target(), controller, register: vi.fn(async () => reg) };
  Object.defineProperty(window.navigator, "serviceWorker", { configurable: true, value: container });
}
const loadRegistrar = async () => { vi.resetModules(); return (await import("./ServiceWorkerRegistrar")).default; };
async function mount(reload = vi.fn()) {
  const Registrar = await loadRegistrar();
  const view = render(<Registrar reload={reload} />);
  await act(async () => {});
  return { ...view, reload, Registrar };
}
const setup = async (waiting: Worker | null = null, controller: object | null = {}) => {
  install(waiting, controller); return { w: waiting, ...(await mount()) };
};
const restart = (waiting: Worker | null = null, controller: object | null = {}) => { cleanup(); return setup(waiting, controller); };
const startInstall = () => { const w = worker("installing"); reg.installing = w; act(() => reg.emit("updatefound")); return w; };
const finish = (w: Worker) => { w.state = "installed"; reg.waiting = w; reg.installing = null; act(() => w.emit("statechange")); };
const notice = () => screen.queryByText("Update available");
const reloadBtn = () => btn("Reload") as HTMLButtonElement;
const ctrl = (n = 1) => act(() => { for (let i = 0; i < n; i++) container.emit("controllerchange"); });
const skip = (w: Worker) => expect(w.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "SKIP_WAITING" });

beforeEach(() => install());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("ServiceWorkerRegistrar update notice", () => {
  it("registers the worker, stays quiet when idle, and persists when a worker waits", async () => {
    await mount();
    expect([container.register.mock.calls[0], notice()]).toEqual([["/sw.js"], null]);
    await restart(worker());
    expect([role("status").textContent?.includes("Update available"), reloadBtn().className.includes("tap")]).toEqual([true, true]);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(notice()).toBeTruthy();
  });

  it("shows the notice once a later, pre-installing, pre-updatefound, or hidden update finishes", async () => {
    await mount();
    const later = startInstall(); expect(notice()).toBeNull();
    finish(later); expect(notice()).toBeTruthy();
    cleanup(); install(); const pre = worker("installing"); reg.installing = pre;
    await mount(); expect(notice()).toBeNull();
    finish(pre); expect(notice()).toBeTruthy();
    await restart(); reg.waiting = worker("installed"); act(() => reg.emit("updatefound"));
    expect(notice()).toBeTruthy();
    await restart(); reg.waiting = worker("installed");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect([reg.update.mock.calls.length > 0, Boolean(notice())]).toEqual([true, true]);
  });

  it("dismisses for this page session only", async () => {
    const { w, unmount, Registrar } = await setup(worker());
    fireEvent.click(btn("Dismiss update notice"));
    expect([notice(), localStorage.length, sessionStorage.length, w!.postMessage.mock.calls.length]).toEqual([null, 0, 0, 0]);
    unmount(); render(<Registrar reload={vi.fn()} />); await act(async () => {});
    expect(notice()).toBeNull();
    cleanup(); await mount(); expect(notice()).toBeTruthy();
  });

  it("messages only the waiting worker on Reload, ignores unrequested changes, and cleans up listeners", async () => {
    const { w, reload, unmount } = await setup(worker());
    ctrl(); expect(reload).not.toHaveBeenCalled();
    fireEvent.click(reloadBtn()); skip(w!); expect(reload).not.toHaveBeenCalled();
    ctrl(3); expect(reload).toHaveBeenCalledTimes(1);
    unmount();
    expect([container.listeners.controllerchange?.size ?? 0, reg.listeners.updatefound?.size ?? 0]).toEqual([0, 0]);
  });

  it("treats registration and update errors as non-blocking", async () => {
    container.register.mockRejectedValueOnce(new Error("blocked"));
    await mount(); expect(notice()).toBeNull();
    cleanup(); install(); reg.update.mockRejectedValue(new Error("offline")); await mount();
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect([reg.update.mock.calls.length > 0, notice()]).toEqual([true, null]);
  });

  it("leaves an unsent coach draft untouched and offers nothing on first install", async () => {
    const Registrar = await loadRegistrar(), reload = vi.fn();
    render(<><textarea aria-label="Message" /><Registrar reload={reload} /></>); await act(async () => {});
    const input = role("textbox") as HTMLTextAreaElement;
    input.focus(); fireEvent.change(input, { target: { value: "half-written question" } });
    const next = startInstall(); finish(next);
    expect([Boolean(notice()), input.value, document.activeElement]).toEqual([true, "half-written question", input]);
    ctrl(); expect([reload.mock.calls.length, next.postMessage.mock.calls.length]).toEqual([0, 0]);
    await restart(worker(), null); expect(notice()).toBeNull();
    finish(startInstall()); expect(notice()).toBeNull();
  });

  it.each(["activated", "redundant"])("clears notice when waiting worker becomes %s elsewhere", async (state) => {
    const { w, reload } = await setup(worker());
    expect(notice()).toBeTruthy();
    w!.state = state; reg.waiting = null;
    act(() => { w!.emit("statechange"); if (state === "activated") container.emit("controllerchange"); });
    expect([notice(), reload.mock.calls.length, w!.postMessage.mock.calls.length]).toEqual([null, 0, 0]);
  });

  it("completes Reload once when activated before tap or before controllerchange", async () => {
    const m1 = await setup(worker());
    m1.w!.state = "activated"; reg.waiting = null; fireEvent.click(reloadBtn());
    act(() => { container.emit("controllerchange"); m1.w!.emit("statechange"); });
    expect(m1.reload).toHaveBeenCalledTimes(1);
    const m2 = await restart(worker());
    fireEvent.click(reloadBtn()); skip(m2.w!);
    m2.w!.state = "activated"; act(() => m2.w!.emit("statechange")); ctrl();
    expect(m2.reload).toHaveBeenCalledTimes(1);
  });

  it("offers immediate and later superseding workers afresh when the requested one goes redundant", async () => {
    const m1 = await setup(worker()); fireEvent.click(reloadBtn()); skip(m1.w!);
    const s1 = worker(); reg.waiting = s1; m1.w!.state = "redundant"; act(() => m1.w!.emit("statechange"));
    expect([reloadBtn().disabled, s1.postMessage.mock.calls.length]).toEqual([false, 0]);
    fireEvent.click(reloadBtn()); skip(s1); ctrl(2); expect(m1.reload).toHaveBeenCalledTimes(1);
    const m2 = await restart(worker());
    fireEvent.click(reloadBtn()); reg.waiting = null; m2.w!.state = "redundant"; act(() => m2.w!.emit("statechange"));
    expect(notice()).toBeNull(); ctrl(); expect(m2.reload).not.toHaveBeenCalled();
    const s2 = startInstall(); finish(s2); expect(reloadBtn().disabled).toBe(false);
    fireEvent.click(reloadBtn()); skip(s2); ctrl(); expect(m2.reload).toHaveBeenCalledTimes(1);
  });
});
