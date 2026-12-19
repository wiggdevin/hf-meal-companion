import { beforeEach, expect, it, vi } from "vitest";
const timing = vi.hoisted(() => ({ markMs: vi.fn(), discardRun: vi.fn() }));
vi.mock("@/lib/timing", () => timing);
import { HoldController } from "@/lib/coach/hold";
import type { SpeechHandlers, SpeechSession } from "@/lib/coach/speech-api";
import type { TimingPath } from "@/lib/timing";

function tapOnce(timingPath?: TimingPath | null) {
  const box = { value: "" }; const speech: SpeechHandlers[] = [];
  const ports = { listen: (cb: SpeechHandlers) => { speech.push(cb); return { stop: vi.fn(), abort: vi.fn() } as SpeechSession; },
    record: async () => null, transcribe: async () => ({ ok: true as const, text: "", ms: 0 }),
    readBox: () => box.value, writeBox: (v: string) => { box.value = v; }, publish: vi.fn() };
  const hold = timingPath === undefined ? new HoldController(ports) : new HoldController(ports, timingPath);
  hold.press(); speech[0].onAudioStart?.(); speech[0].onSegment({ text: "a turkey sandwich", final: true });
  hold.release(); speech[0].onEnd(); hold.press(); speech[1].onError("not-allowed");
  return box.value;
}
beforeEach(() => { timing.markMs.mockReset(); timing.discardRun.mockReset(); });
it.each([[undefined, true], [null, false]] as const)("HoldController timingPath=%s files=%s", (p, files) => {
  expect(tapOnce(p)).toBe("a turkey sandwich");
  if (files) {
    expect(timing.markMs).toHaveBeenCalledWith("coach-turn", "dictation", expect.any(Number));
    expect(timing.discardRun).toHaveBeenCalledWith("coach-turn");
  } else { expect(timing.markMs).not.toHaveBeenCalled(); expect(timing.discardRun).not.toHaveBeenCalled(); }
});
