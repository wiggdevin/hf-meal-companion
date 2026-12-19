"use client";
import type { HoldIo } from "@/lib/coach/hold-ports";
import { startListening } from "@/lib/coach/speech-api";
import { openMicRecorder } from "@/lib/capture-mic";
import { transcribeClip } from "@/lib/coach-transcribe-client";
type Scope = {
  matchMedia?: (query: string) => { matches: boolean };
  navigator?: { standalone?: boolean };
};
export function isStandalone(scope: Scope = globalThis as Scope): boolean {
  try {
    if (scope.matchMedia?.("(display-mode: standalone)").matches) return true;
  } catch { /* no matchMedia */ }
  return scope.navigator?.standalone === true;
}
export function dictationIo(): HoldIo {
  return {
    listen: (handlers) => (isStandalone() ? null : startListening(handlers)),
    record: (handlers) => openMicRecorder(handlers),
    transcribe: (clip, signal) => transcribeClip(clip, { signal }),
  };
}
