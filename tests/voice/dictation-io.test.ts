/** lib/voice/dictation-io.ts: browser tab prefers on-device recogniser then recorder; standalone app uses recorder only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpeechHandlers, SpeechSession } from "@/lib/coach/speech-api";

const { device, startListening } = vi.hoisted(() => {
  const session: SpeechSession = { stop: () => {}, abort: () => {} };
  return { device: session, startListening: vi.fn((_h: SpeechHandlers): SpeechSession | null => session) };
});
vi.mock("@/lib/coach/speech-api", () => ({ startListening }));
vi.mock("@/lib/capture-mic", () => ({ openMicRecorder: vi.fn() }));
vi.mock("@/lib/coach-transcribe-client", () => ({ transcribeClip: vi.fn() }));
const { dictationIo, isStandalone } = await import("@/lib/voice/dictation-io");
const handlers = {} as SpeechHandlers;
afterEach(() => { vi.unstubAllGlobals(); startListening.mockClear(); });

describe("dictationIo and isStandalone", () => {
  it("picks recogniser in browser tab, null when unavailable or standalone", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(dictationIo().listen(handlers)).toBe(device);
    expect(startListening).toHaveBeenCalledWith(handlers);
    startListening.mockReturnValueOnce(null);
    expect(dictationIo().listen(handlers)).toBeNull();
    startListening.mockClear();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect(dictationIo().listen(handlers)).toBeNull();
    expect(startListening).not.toHaveBeenCalled();
  });

  it("detects display-mode standalone and iOS navigator.standalone", () => {
    const mm = (matches: boolean) => () => ({ matches });
    expect([isStandalone({ matchMedia: mm(true) }), isStandalone({ matchMedia: mm(false), navigator: { standalone: true } }),
      isStandalone({ matchMedia: mm(false), navigator: {} }), isStandalone({})]).toEqual([true, true, false, false]);
  });
});
