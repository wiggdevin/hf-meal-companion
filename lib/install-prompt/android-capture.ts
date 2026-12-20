"use client";
/** Early capture for `beforeinstallprompt` / `appinstalled` events (fired once per page load). */
export type BeforeInstallPromptChoice = { outcome: "accepted" | "dismissed"; platform: string };
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<BeforeInstallPromptChoice>;
}
export const ANDROID_PROMPT_READY_EVENT = "meal-companion:android-install-ready";
export const ANDROID_INSTALLED_EVENT = "meal-companion:android-installed";
let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
let attached = false;
const onBeforeInstallPrompt = (event: Event) => {
  event.preventDefault();
  deferred = event as BeforeInstallPromptEvent;
  window.dispatchEvent(new Event(ANDROID_PROMPT_READY_EVENT));
};
const onAppInstalled = () => {
  installed = true;
  deferred = null;
  window.dispatchEvent(new Event(ANDROID_INSTALLED_EVENT));
};
export function attachAndroidInstallCapture(): void {
  if (attached || typeof window === "undefined") return;
  attached = true;
  window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  window.addEventListener("appinstalled", onAppInstalled);
}
export const readDeferredInstallPrompt = () => deferred;
export const wasInstalledThisSession = () => installed;
export async function triggerAndroidInstall(): Promise<"accepted" | "dismissed" | "unavailable" | "error"> {
  const event = deferred;
  if (!event) return "unavailable";
  deferred = null;
  try { await event.prompt(); return (await event.userChoice).outcome; }
  catch { return "error"; }
}
export function __resetAndroidInstallCaptureForTests(): void {
  if (attached && typeof window !== "undefined") {
    window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.removeEventListener("appinstalled", onAppInstalled);
  }
  attached = false; deferred = null; installed = false;
}
