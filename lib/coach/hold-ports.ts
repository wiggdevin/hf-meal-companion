"use client";

import type { SpeechHandlers, SpeechSession } from "@/lib/coach/speech-api";
import type { MicHandlers, MicRecorder } from "@/lib/capture-mic";
import type { TranscribeOutcome } from "@/lib/coach-transcribe-client";

export type HoldView = {
  locked: boolean; listening: boolean; recording: boolean; secondsLeft: number;
  busy: boolean; settling: boolean; notice: string | null;
};
export type HoldPorts = {
  listen: (handlers: SpeechHandlers) => SpeechSession | null;
  record: (handlers: MicHandlers) => Promise<MicRecorder | null>;
  transcribe: (clip: Blob, signal?: AbortSignal) => Promise<TranscribeOutcome>;
  readBox: () => string; writeBox: (text: string) => void; publish: (view: HoldView) => void;
  now?: () => number; setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (handle: unknown) => void;
};
export type HoldCallbacks = Pick<HoldPorts, "readBox" | "writeBox" | "publish">;
export type HoldIo = Pick<HoldPorts, "listen" | "record" | "transcribe">;
export type HoldPortRig = { ports: HoldPorts; update: (callbacks: HoldCallbacks) => void };

/** Stable port identity whose callbacks read the latest render's handlers from closure state. */
export function latestCallbackPorts(initial: HoldCallbacks, io: HoldIo, clock: Partial<HoldPorts> = {}): HoldPortRig {
  let latest = initial;
  return {
    update: (callbacks) => { latest = callbacks; },
    ports: {
      ...io, readBox: () => latest.readBox(), writeBox: (text) => latest.writeBox(text),
      publish: (view) => latest.publish(view), ...clock,
    },
  };
}
