"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useIsPresent } from "motion/react";
import Sheet from "@/components/Sheet";
import type { BarcodeResponse, ScanReply } from "@/lib/barcode/client";
import { resolveScan } from "@/lib/barcode/resolve-scan";
import { currentAccountOrNull } from "@/lib/device/account";
import { acceptReading, isPersistentScanFailure, pruneHistory, type Reading } from "@/lib/barcode/quorum";
import { beginRun, mark, type TimingRun } from "@/lib/timing";

const FRAME_INTERVAL_MS = 150, FRAME_WIDTH = 640, REPLY_TIMEOUT_MS = 1500, REFUSED_PAUSE_MS = 2000;
type Phase = "starting" | "scanning" | "resolving" | "refused" | "denied" | "unreadable" | "offline" | "scannerError";
const MESSAGES: Record<Phase, string> = {
  starting: "Starting the camera…", scanning: "Point the camera at the barcode.", resolving: "Looking it up…",
  refused: "That did not go through. Scan again in a moment.",
  denied: "The camera is blocked. Allow it in Settings, or search for the food instead.",
  unreadable: "That is not a barcode we can read. Try the other side of the pack.",
  offline: "No connection, and this one is not on the phone yet. It will retry when you are back.",
  scannerError: "The scanner isn't reading right now. Search for the food instead.",
};

export default function BarcodeScanSheet({ onResolved, onClose, hint, refusedCopy }: {
  onResolved: (response: BarcodeResponse, run?: TimingRun) => void | boolean | Promise<boolean>;
  onClose: () => void; hint?: { brand?: string; name?: string }; refusedCopy?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null), streamRef = useRef<MediaStream | null>(null);
  const historyRef = useRef<Reading[]>([]), busyRef = useRef(false), pausedUntilRef = useRef(0), scanErrorsRef = useRef(0);
  const runRef = useRef<TimingRun | null>(null), here = useRef(true), resumeRef = useRef<() => void>(() => {});
  const [phase, setPhase] = useState<Phase>("starting");
  const [torch, setTorch] = useState({ on: false, available: false });
  const present = useIsPresent();
  useEffect(() => { here.current = present; }, [present]);
  useEffect(() => () => { here.current = false; }, []);

  const resolve = useCallback(async (gtin: string) => {
    busyRef.current = true; setPhase("resolving");
    const h = currentAccountOrNull();
    if (h === null) { busyRef.current = false; setPhase("scannerError"); return; }
    const run = runRef.current ?? undefined;
    try {
      const outcome = await resolveScan(h, gtin, hint, run);
      if (!here.current) return;
      if (outcome.kind === "resolved") {
        if ((await onResolved(outcome.response, run)) !== false || !here.current) return;
        busyRef.current = false; historyRef.current = []; pausedUntilRef.current = Date.now() + REFUSED_PAUSE_MS;
        setPhase("refused"); resumeRef.current();
        setTimeout(() => { if (here.current && !busyRef.current) setPhase((p) => (p === "refused" ? "scanning" : p)); }, REFUSED_PAUSE_MS);
        return;
      }
      busyRef.current = false; setPhase(outcome.kind === "unreadable" ? "unreadable" : "offline");
    } catch { if (!here.current) return; busyRef.current = false; setPhase("scannerError"); }
    resumeRef.current();
  }, [hint, onResolved]);

  const onReply = useCallback((reply: ScanReply) => {
    if (busyRef.current || Date.now() < pausedUntilRef.current) return;
    if (reply.error) { scanErrorsRef.current += 1; if (isPersistentScanFailure(scanErrorsRef.current)) setPhase("scannerError"); return; }
    scanErrorsRef.current = 0; const at = Date.now();
    for (const r of reply.results) {
      const next: Reading = { text: r.text, format: r.format, at };
      const accepted = acceptReading(historyRef.current, next);
      historyRef.current = pruneHistory([...historyRef.current, next], at);
      if (accepted) { void resolve(accepted); return; }
    }
  }, [resolve]);
  const onReplyRef = useRef(onReply);
  useEffect(() => { onReplyRef.current = onReply; }, [onReply]);

  useEffect(() => {
    let raf = 0, lastFrame = 0, frameId = 0, postedAt = 0, cancelled = false, requesting = false, decoderFailed = false;
    const canvas = document.createElement("canvas");
    const worker = new Worker(new URL("../lib/barcode/worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("message", (e: MessageEvent<ScanReply>) => { postedAt = 0; onReplyRef.current(e.data); });
    worker.addEventListener("error", () => { decoderFailed = true; if (!cancelled) setPhase("scannerError"); });
    const start = (announce = true) => {
      if (requesting || streamRef.current) return; requesting = true;
      void navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }).then((stream) => {
        requesting = false;
        if (cancelled || document.visibilityState === "hidden") { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const cap = stream.getVideoTracks()[0].getCapabilities?.() as { torch?: boolean } | undefined;
        setTorch((t) => ({ ...t, available: Boolean(cap?.torch) }));
        if (videoRef.current) { videoRef.current.srcObject = stream; void videoRef.current.play().catch(() => setPhase("denied")); }
        if (announce && !decoderFailed) setPhase("scanning");
        postedAt = 0; runRef.current = beginRun("barcode"); mark("barcode", "decode", runRef.current);
        const tick = (t: number) => {
          raf = requestAnimationFrame(tick); const v = videoRef.current;
          if ((postedAt > 0 && t - postedAt < REPLY_TIMEOUT_MS) || !v || v.readyState < 2 || t - lastFrame < FRAME_INTERVAL_MS) return;
          lastFrame = t; canvas.width = FRAME_WIDTH; canvas.height = Math.round(v.videoHeight * (FRAME_WIDTH / v.videoWidth));
          const ctx = canvas.getContext("2d", { willReadFrequently: true }); if (!ctx) return;
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height); postedAt = t;
          worker.postMessage({ id: ++frameId, data: ctx.getImageData(0, 0, canvas.width, canvas.height) });
        };
        raf = requestAnimationFrame(tick);
      }).catch(() => { requesting = false; if (!cancelled) setPhase("denied"); });
    };
    const stop = () => { cancelAnimationFrame(raf); streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; setTorch((t) => ({ ...t, on: false })); };
    const onVis = () => document.visibilityState === "hidden" ? stop() : (!streamRef.current && !requesting && !busyRef.current && (decoderFailed || setPhase("starting"), start()));
    resumeRef.current = () => { if (!cancelled && document.visibilityState !== "hidden") start(false); };
    start(); document.addEventListener("visibilitychange", onVis);
    return () => { cancelled = true; document.removeEventListener("visibilitychange", onVis); stop(); worker.terminate(); };
  }, []);

  const toggleTorch = () => {
    const track = streamRef.current?.getVideoTracks()[0]; if (!track) return;
    const next = !torch.on;
    void track.applyConstraints({ advanced: [{ torch: next }] } as unknown as MediaTrackConstraints)
      .then(() => setTorch((t) => ({ ...t, on: next }))).catch(() => setTorch((t) => ({ ...t, available: false })));
  };

  return (
    <Sheet title="Scan" subtitle={phase === "refused" && refusedCopy ? refusedCopy : MESSAGES[phase]} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="relative w-full overflow-hidden rounded-3xl" style={{ aspectRatio: "4 / 3", background: "var(--color-well-dark)" }}>
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" aria-label="Camera preview" />
          <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 rounded-2xl border-2 border-white/70" style={{ width: "72%", height: 96, transform: "translate(-50%, -50%)" }} />
        </div>
        {torch.available && (
          <button type="button" onClick={toggleTorch} aria-pressed={torch.on} className="pill tap self-start">
            <span className="pill-in flex h-11 items-center px-4 text-tiny font-normal text-graphite">{torch.on ? "Light off" : "Light on"}</span>
          </button>
        )}
      </div>
    </Sheet>
  );
}
