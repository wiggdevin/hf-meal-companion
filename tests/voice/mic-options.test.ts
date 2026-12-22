/** lib/capture-mic.ts: the 30 s dictation default, and the longer MP4-only recording a coach's voice note asks for. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openMicRecorder, type MicOptions } from "@/lib/capture-mic";

let breaks: "new" | "start" | null = null; let made: { options: unknown; recorder: { state: string } }[]; let supported: string[];
class Recorder {
  static isTypeSupported = (type: string) => supported.includes(type);
  state = "inactive"; ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null;
  constructor(_s: unknown, options: unknown) { if (breaks === "new") throw new Error("no"); made.push({ options, recorder: this }); }
  onerror: (() => void) | null = null;
  start() { if (breaks === "start") throw new Error("no"); this.state = "recording"; }
  stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["sound"]) }); this.onstop?.(); }
}
const track = { stop: vi.fn() };
const scope = { MediaRecorder: Recorder, navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } } } as never;
const MP4: MicOptions = { maxSeconds: 180, mimeTypes: ["audio/mp4;codecs=mp4a.40.2", "audio/mp4"], bitsPerSecond: 64_000 };
const open = async (options?: MicOptions) => {
  const clips: Blob[] = []; const failures: string[] = []; const rec = await openMicRecorder({ onClip: (c) => clips.push(c), onFailure: (r) => failures.push(r) }, scope, options);
  return { rec, clips, failures };
};
beforeEach(() => { vi.useFakeTimers(); made = []; breaks = null; supported = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/mp4;codecs=mp4a.40.2"]; track.stop.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

describe("openMicRecorder", () => {
  it("stops by itself after 30 s, or after the length asked for", async () => {
    const short = await open(); vi.advanceTimersByTime(29_800); expect(short.clips).toHaveLength(0); vi.advanceTimersByTime(300); expect(short.clips).toHaveLength(1);
    const long = await open(MP4); vi.advanceTimersByTime(179_800); expect(long.clips).toHaveLength(0); vi.advanceTimersByTime(300);
    expect([long.clips[0].type, made[1].options, track.stop.mock.calls.length]).toEqual(["audio/mp4;codecs=mp4a.40.2", { mimeType: "audio/mp4;codecs=mp4a.40.2", audioBitsPerSecond: 64_000 }, 2]);
    expect(made[0].options).not.toHaveProperty("audioBitsPerSecond");
  });
  it("refuses rather than record a type nobody asked for, and hands over nothing when cancelled", async () => {
    supported = ["audio/webm;codecs=opus", "audio/webm"]; const no = await open(MP4); expect([no.rec, no.failures, made.length]).toEqual([null, ["unsupported"], 0]);
    supported.push("audio/mp4"); const { rec, clips } = await open(MP4); expect(rec?.mimeType).toBe("audio/mp4"); rec?.cancel(); expect(clips).toHaveLength(0);
  });
  it.each(["new", "start"] as const)("lets go of the microphone when the recorder fails at %s", async (at) => {
    breaks = at; const no = await open(MP4); expect([no.rec, no.failures, track.stop.mock.calls.length]).toEqual([null, ["unsupported"], 1]);
  });
  it("lets go of the microphone when the recorder breaks off", async () => {
    const { clips, failures } = await open(MP4); (made[0].recorder as Recorder).onerror?.(); (made[0].recorder as Recorder).stop();
    vi.advanceTimersByTime(200_000); expect([clips.length, failures]).toEqual([0, ["unsupported"]]); expect(track.stop).toHaveBeenCalled();
  });
});
