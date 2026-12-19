// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetAndroidInstallCaptureForTests, ANDROID_INSTALLED_EVENT, ANDROID_PROMPT_READY_EVENT,
  attachAndroidInstallCapture, readDeferredInstallPrompt, triggerAndroidInstall, wasInstalledThisSession,
  type BeforeInstallPromptEvent,
} from "./android-capture";

function firePrompt(o: { choice?: "accepted" | "dismissed"; prompt?: () => Promise<void>; getChoice?: () => Promise<unknown> } = {}) {
  const preventDefault = vi.fn();
  const prompt = o.prompt ?? vi.fn().mockResolvedValue(undefined);
  const ev = new Event("beforeinstallprompt") as unknown as BeforeInstallPromptEvent;
  Object.defineProperties(ev, {
    preventDefault: { value: preventDefault }, prompt: { value: prompt },
    userChoice: o.getChoice ? { get: o.getChoice }
      : { value: Promise.resolve({ outcome: o.choice ?? "accepted", platform: "web" }) },
  });
  window.dispatchEvent(ev);
  return { preventDefault, prompt };
}
describe("android install capture", () => {
  beforeEach(() => { __resetAndroidInstallCaptureForTests(); attachAndroidInstallCapture(); });
  afterEach(() => __resetAndroidInstallCaptureForTests());
  it("prevents mini-infobar and retains event", () => {
    expect(readDeferredInstallPrompt()).toBeNull();
    expect(firePrompt().preventDefault).toHaveBeenCalledOnce();
    expect(readDeferredInstallPrompt()).not.toBeNull();
  });
  it("announces readiness for mounted cards", () => {
    const onReady = vi.fn(); window.addEventListener(ANDROID_PROMPT_READY_EVENT, onReady);
    firePrompt(); expect(onReady).toHaveBeenCalledOnce();
    window.removeEventListener(ANDROID_PROMPT_READY_EVENT, onReady);
  });
  it("drives prompt once and reads accepted userChoice", async () => {
    const { prompt } = firePrompt({ choice: "accepted" });
    expect([await triggerAndroidInstall(), await triggerAndroidInstall()]).toEqual(["accepted", "unavailable"]);
    expect(prompt).toHaveBeenCalledOnce();
  });
  it.each([
    ["declined prompt as dismissed", { choice: "dismissed" as const }, "dismissed"],
    ["nothing captured as unavailable", null, "unavailable"],
    // Lazy getter avoids unhandled rejection when prompt() rejects before userChoice is read.
    ["prompt() rejection as error", { prompt: () => Promise.reject(new Error("blocked")),
      getChoice: () => Promise.reject(new Error("unused")) }, "error"],
    ["userChoice rejection as error", { prompt: () => Promise.resolve(),
      getChoice: () => Promise.reject(new Error("dismissed-ish")) }, "error"],
  ])("reports %s", async (_n, opts, want) => {
    if (opts) firePrompt(opts);
    await expect(triggerAndroidInstall()).resolves.toBe(want);
  });
  it("marks installed and emits installed event", () => {
    firePrompt(); expect(wasInstalledThisSession()).toBe(false);
    const onInstalled = vi.fn(); window.addEventListener(ANDROID_INSTALLED_EVENT, onInstalled);
    window.dispatchEvent(new Event("appinstalled"));
    expect([wasInstalledThisSession(), readDeferredInstallPrompt()]).toEqual([true, null]);
    expect(onInstalled).toHaveBeenCalledOnce();
    window.removeEventListener(ANDROID_INSTALLED_EVENT, onInstalled);
  });
  it("attaches listeners only once", () => {
    attachAndroidInstallCapture(); attachAndroidInstallCapture();
    expect(firePrompt().preventDefault).toHaveBeenCalledOnce();
  });
});
