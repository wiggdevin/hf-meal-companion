"use client";

import { useEffect } from "react";
import { attachAndroidInstallCapture } from "@/lib/install-prompt/android-capture";
import { noteVisibilityHidden, noteVisibilityVisible, recordPageOpenOnce } from "@/lib/install-prompt/readiness";

export const OPEN_COUNT_CHANGED_EVENT = "meal-companion:install-prompt-opens-changed";

export default function InstallPromptCapture() {
  useEffect(() => {
    attachAndroidInstallCapture();
    if (typeof window === "undefined") return;
    const record = (fn: (s: Storage) => unknown) => {
      try { if (fn(window.localStorage) !== null) window.dispatchEvent(new Event(OPEN_COUNT_CHANGED_EVENT)); } catch {}
    };
    record(recordPageOpenOnce);
    const onVisibilityChange = () =>
      document.visibilityState === "hidden" ? noteVisibilityHidden() : record(noteVisibilityVisible);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);
  return null;
}
