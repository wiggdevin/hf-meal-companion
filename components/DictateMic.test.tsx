/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const captureText = vi.hoisted(() => vi.fn());
vi.mock("@/lib/capture-client", async (orig) => ({ ...(await orig<typeof import("@/lib/capture-client")>()), captureText }));

import CaptureSheet from "@/components/CaptureSheet";
import { dictationCopy, dictationStatus, MIC_OFF_COPY, MIC_UNAVAILABLE_COPY } from "@/components/DictateMic";
import { PERMISSION_COPY } from "@/lib/coach/dictation";
import type { HoldView } from "@/lib/coach/hold";
import { btn, fill, tap } from "@/tests/helpers/coloc/components/_helpers-a";

class FakeRecognition {
  static made: FakeRecognition[] = [];
  lang = ""; interimResults = false; continuous = false; maxAlternatives = 1;
  onresult: ((e?: unknown) => void) | null = null; onerror: ((e?: unknown) => void) | null = null;
  onend: (() => void) | null = null; onstart: (() => void) | null = null; onaudiostart: (() => void) | null = null;
  start = vi.fn(); stop = vi.fn(); abort = vi.fn();
  constructor() { FakeRecognition.made.push(this); }
  say(text: string) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); }
}

const noop = () => {};
const box = () => screen.getByRole("textbox", { name: "What you ate" }) as HTMLTextAreaElement;
const checkIt = () => btn("Check it") as HTMLButtonElement;
const openText = (withMic = true) => {
  if (withMic) vi.stubGlobal("SpeechRecognition", FakeRecognition);
  render(<CaptureSheet open initialMode="text" onClose={noop} onLogged={noop} onOpenSearch={noop} />);
};
beforeEach(() => {
  FakeRecognition.made = []; captureText.mockReset().mockResolvedValue({ kind: "empty", message: "Nothing to check." });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("dictationCopy and dictationStatus map wording and mic states", () => {
  const rest: HoldView = { locked: false, listening: false, recording: false, secondsLeft: 30, busy: false, settling: false, notice: null };
  expect(dictationCopy(PERMISSION_COPY)).toBe(MIC_OFF_COPY);
  expect(dictationCopy("I did not hear anything. Tap Record to try again."))
    .toBe("I did not hear anything. Tap the mic to try again.");
  expect([dictationCopy(null), dictationStatus(rest)]).toEqual([null, null]);
  expect(dictationStatus({ ...rest, locked: true, listening: true })).toBe("Listening. Tap the mic when you are done.");
  expect(dictationStatus({ ...rest, locked: true, listening: true, recording: true, secondsLeft: 12 }))
    .toBe("Recording, 12 s left. Tap the mic to stop.");
  expect(dictationStatus({ ...rest, locked: true, busy: true })).toBe("Writing it down…");
});

it("dictates into box, locks while listening, never auto-proposes, and appends", async () => {
  openText();
  expect(screen.getByText("Say or type a meal")).toBeTruthy();
  expect(screen.getByText("Tap the mic and say what you ate, or type it.")).toBeTruthy();
  const mic = btn("Say what you ate");
  expect([mic.style.width, mic.style.height]).toEqual(["44px", "44px"]);
  tap("Say what you ate");
  const rec = FakeRecognition.made[0];
  expect(rec.start).toHaveBeenCalledTimes(1);
  act(() => { rec.onstart?.(); rec.say("I had a turkey sandwich with cheese"); });
  expect([box().value, box().readOnly, checkIt().disabled]).toEqual(["I had a turkey sandwich with cheese", true, true]);
  expect(screen.getByRole("status").textContent).toBe("Listening. Tap the mic when you are done.");
  tap("Stop dictation"); expect(rec.stop).toHaveBeenCalledTimes(1);
  act(() => { rec.onend?.(); });
  expect([box().readOnly, checkIt().disabled]).toEqual([false, false]);
  expect(captureText).not.toHaveBeenCalled();
  fill(box(), "I had a turkey sandwich with cheddar");
  await act(async () => { tap("Check it"); });
  expect(captureText.mock.calls[0][0]).toBe("I had a turkey sandwich with cheddar");

  cleanup(); FakeRecognition.made = []; openText();
  fill(box(), "Lunch:"); tap("Say what you ate");
  act(() => { FakeRecognition.made[0].onstart?.(); FakeRecognition.made[0].say("a turkey sandwich"); });
  expect(box().value).toBe("Lunch: a turkey sandwich");
});

it("falls back to typing when denied or unsupported", () => {
  openText(); fill(box(), "two eggs"); tap("Say what you ate");
  act(() => { FakeRecognition.made[0].onerror?.({ error: "not-allowed" }); });
  expect(screen.getByRole("status").textContent).toBe(MIC_OFF_COPY);
  expect([box().value, box().readOnly, checkIt().disabled]).toEqual(["two eggs", false, false]);

  cleanup(); vi.unstubAllGlobals(); openText(false);
  expect(screen.queryByRole("button", { name: "Say what you ate" })).toBeNull();
  expect(screen.getByRole("status").textContent).toBe(MIC_UNAVAILABLE_COPY);
  fill(box(), "a turkey sandwich");
  expect(checkIt().disabled).toBe(false);
});
