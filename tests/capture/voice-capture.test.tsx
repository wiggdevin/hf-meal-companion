// @vitest-environment jsdom
/** One press, one recording: no microphone stays open after the button is let go or the sheet is closed. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import VoiceCapture from "@/components/VoiceCapture";

const mic = { recorders: [] as FakeRecorder[], tracks: [] as { stopped: boolean }[], grants: [] as (() => void)[] };
class FakeRecorder {
  static isTypeSupported = () => true;
  state = "inactive"; ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor() { mic.recorders = [...mic.recorders, this]; }
  start() { this.state = "recording"; }
  stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["clip"]) }); this.onstop?.(); }
}
const grant = () => act(async () => { mic.grants.forEach((g) => g()); });
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const running = () => [mic.recorders.filter((r) => r.state === "recording").length, mic.tracks.filter((t) => !t.stopped).length];
const button = () => screen.getByRole("button", { name: "Hold to record" });

beforeEach(() => {
  Object.assign(mic, { recorders: [], tracks: [], grants: [] });
  vi.useFakeTimers();
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia: () => new Promise((resolve) => {
    mic.grants = [...mic.grants, () => {
      const track = { stopped: false }; mic.tracks = [...mic.tracks, track];
      resolve({ getTracks: () => [{ stop: () => { track.stopped = true; } }] });
    }];
  }) } }));
  URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("records once after a quick tap and a hold, and keeps the clip that is reviewed", async () => {
  render(<VoiceCapture onReady={vi.fn()} />);
  fireEvent.pointerDown(button()); fireEvent.pointerUp(button());
  fireEvent.pointerDown(button());
  await grant();
  await wait(3_000);
  expect(running()).toEqual([1, 1]);
  await act(async () => { fireEvent.pointerUp(button()); });
  expect([running(), screen.getByRole("button", { name: "Use this clip" }) !== null]).toEqual([[0, 0], true]);
  await wait(30_000);
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
});
it("does not start when the sheet closes before the microphone opens", async () => {
  const { unmount } = render(<VoiceCapture onReady={vi.fn()} />);
  fireEvent.pointerDown(button());
  unmount();
  await grant();
  expect(running()).toEqual([0, 0]);
});
