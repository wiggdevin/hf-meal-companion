"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { dictationCopy, dictationStatus, MIC_UNAVAILABLE_COPY } from "@/components/DictateMic";
import { onAccountGone, onAccountReady } from "@/lib/device/account";
import { HoldController, type HoldView } from "@/lib/coach/hold";
import { latestCallbackPorts, type HoldCallbacks } from "@/lib/coach/hold-ports";
import { hasMediaRecorder, micAvailable } from "@/lib/coach/speech-api";
import { dictationIo, isStandalone } from "@/lib/voice/dictation-io";

const dockMicAvailable = () => (isStandalone() ? hasMediaRecorder() : micAvailable());
const noSubscription = (): (() => void) => () => {};
type DockMicMode = "record" | "stop" | "busy";
export const VOICE_RESTING_COPY = "Voice did not work just now. Type it instead.";

export function onboardingDictationCopy(notice: string | null): string | null {
  const line = dictationCopy(notice);
  return line !== null && /\bsearch\b/i.test(line) ? VOICE_RESTING_COPY : line;
}

/** Dictates into the dock box for review only — never auto-sends. */
export function useDockDictation({ readBox, writeBox, active, session }: {
  readBox: () => string; writeBox: (text: string) => void; active: boolean; session: string;
}) {
  const available = useSyncExternalStore(noSubscription, dockMicAvailable, () => false);
  const [view, setView] = useState<HoldView | null>(null);
  const [rig] = useState(() => {
    const built = latestCallbackPorts({ readBox, writeBox, publish: () => {} } as HoldCallbacks, dictationIo());
    return { update: built.update, hold: new HoldController(built.ports, null) };
  });
  const hold = rig.hold;

  useEffect(() => { rig.update({ readBox, writeBox, publish: (next) => { setView(next); } }); });
  useEffect(() => {
    const end = () => hold.cancel();
    const hidden = () => { if (document.visibilityState === "hidden") hold.cancel(); };
    window.addEventListener("pagehide", end);
    document.addEventListener("visibilitychange", hidden);
    return () => { window.removeEventListener("pagehide", end); document.removeEventListener("visibilitychange", hidden); hold.cancel(); };
  }, [hold]);
  useEffect(() => { if (!active) hold.cancel(); }, [active, hold]);
  const lastSession = useRef(session);
  useEffect(() => { if (lastSession.current !== session) { lastSession.current = session; hold.cancel(); } }, [session, hold]);
  useEffect(() => {
    let epoch: number | null = null;
    const offReady = onAccountReady((h) => { if (epoch !== null && h.epoch !== epoch) hold.cancel(); epoch = h.epoch; });
    const offGone = onAccountGone(() => hold.cancel());
    return () => { offReady(); offGone(); };
  }, [hold]);

  const mode: DockMicMode = view?.busy || view?.settling ? "busy" : view?.listening ? "stop" : "record";
  const line = view ? dictationStatus(view) ?? onboardingDictationCopy(view.notice) : null;
  return {
    available, mode, locked: view?.locked ?? false, hearing: view?.listening ?? false,
    secondsLeft: view?.recording ? view.secondsLeft : null, line: line ?? (available ? null : MIC_UNAVAILABLE_COPY),
    toggle: () => {
      const current = hold.view();
      if (mode === "stop" && current.listening) hold.release();
      else if (mode === "record" && !current.locked) hold.press();
    },
  };
}
