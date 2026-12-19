/** Shared microphone recorder (30 s cap, 250 ms timeslice for short iOS clips). */
import { pickAudioMimeType } from "@/lib/capture/presentation";
export type MicFailureReason = "unsupported" | "permission-denied";
export const MAX_RECORDING_SECONDS = 30;
export const RECORDER_TIMESLICE_MS = 250;
const TICK_MS = 100;
const UNSUPPORTED_COPY: Record<MicFailureReason, string> = {
  unsupported: "This phone will not record here. Type it instead, or use search.",
  "permission-denied": "Microphone access is off. Allow it in Settings, then try again.",
};
export const classifyMicError = (error: unknown): MicFailureReason =>
  (error as { name?: unknown } | null | undefined)?.name === "NotAllowedError" ? "permission-denied" : "unsupported";
export const unsupportedCopy = (reason: MicFailureReason): string => UNSUPPORTED_COPY[reason];
export type MicRecorder = { stop: () => void; cancel: () => void; mimeType: string };
export type MicHandlers = {
  onClip: (clip: Blob) => void;
  onFailure: (reason: MicFailureReason, copy: string) => void;
  onElapsed?: (seconds: number) => void;
};
type MicScope = {
  MediaRecorder?: {
    new (stream: MediaStream, options: { mimeType: string }): MediaRecorder;
    isTypeSupported: (type: string) => boolean;
  };
  navigator?: { mediaDevices?: { getUserMedia: (c: MediaStreamConstraints) => Promise<MediaStream> } };
  setInterval?: typeof setInterval; clearInterval?: typeof clearInterval;
};
export async function openMicRecorder(
  handlers: MicHandlers, scope: MicScope = globalThis as MicScope,
): Promise<MicRecorder | null> {
  const Recorder = scope.MediaRecorder;
  const mimeType = pickAudioMimeType((type) => Recorder !== undefined && Recorder.isTypeSupported(type));
  const devices = scope.navigator?.mediaDevices;
  if (!Recorder || !mimeType || !devices) {
    handlers.onFailure("unsupported", UNSUPPORTED_COPY.unsupported);
    return null;
  }
  let stream: MediaStream;
  try { stream = await devices.getUserMedia({ audio: true }); }
  catch (error) {
    const reason = classifyMicError(error);
    handlers.onFailure(reason, UNSUPPORTED_COPY[reason]);
    return null;
  }
  const chunks: Blob[] = [];
  const media = new Recorder(stream, { mimeType });
  let wanted = true;
  let timer: ReturnType<typeof setInterval> | null = null;
  const clearTick = () => { if (timer !== null) (scope.clearInterval ?? clearInterval)(timer); timer = null; };
  media.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
  media.onstop = () => {
    clearTick();
    for (const track of stream.getTracks()) track.stop();
    if (wanted) handlers.onClip(new Blob(chunks, { type: mimeType }));
  };
  media.start(RECORDER_TIMESLICE_MS);
  const end = () => { clearTick(); if (media.state === "recording") media.stop(); };
  const startedAt = Date.now();
  timer = (scope.setInterval ?? setInterval)(() => {
    const seconds = (Date.now() - startedAt) / 1000;
    handlers.onElapsed?.(seconds);
    if (seconds >= MAX_RECORDING_SECONDS) end();
  }, TICK_MS);
  return { mimeType, stop: end, cancel: () => { wanted = false; end(); } };
}
