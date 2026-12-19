import { describe, expect, it, vi } from "vitest";
import type { MicHandlers, MicRecorder } from "@/lib/capture-mic";
import { FINALISE_MS, PERMISSION_COPY } from "@/lib/coach/dictation";
import { HoldController } from "@/lib/coach/hold";
import {
  hasMediaRecorder, newSegments, speechRecognitionCtor, startListening,
  type SpeechHandlers, type SpeechSession,
} from "@/lib/coach/speech-api";

const resultEvent = (results: { transcript: string; isFinal: boolean }[], resultIndex = 0) => ({
  resultIndex, results: results.map((r) => Object.assign([{ transcript: r.transcript }], { isFinal: r.isFinal })) as never,
});
class FakeRec {
  lang = ""; interimResults = false; continuous = false; maxAlternatives = 0;
  started = 0; stopped = 0; aborted = 0;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start() { this.started += 1; }
  stop() { this.stopped += 1; }
  abort() { this.aborted += 1; }
}

function harness(initial = "") {
  const box = { value: initial };
  const speech: SpeechHandlers[] = [];
  const mics: MicHandlers[] = [];
  const recorders: { stop: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> }[] = [];
  let useRecorder = false;
  let open: (() => void) | null = null;
  const transcribe = vi.fn(async () => ({ ok: true as const, text: "from clip", ms: 1 }));
  const hold = new HoldController({
    listen: (h) => (useRecorder ? null : (speech.push(h), { stop: vi.fn(), abort: vi.fn() } as SpeechSession)),
    record: async (h) => {
      mics.push(h);
      if (open) await new Promise<void>((r) => { open = r; });
      const rec = { stop: vi.fn(), cancel: vi.fn() };
      recorders.push(rec);
      return { ...rec, mimeType: "audio/mp4" } as MicRecorder;
    },
    transcribe, readBox: () => box.value, writeBox: (v) => { box.value = v; }, publish: vi.fn(),
  });
  return {
    hold, box, speech, mics, recorders, transcribe,
    say: (i: number, text: string, final = true) => speech[i].onSegment({ text, final }),
    recorderOnly: () => { useRecorder = true; },
    pendingPerm: () => { open = () => {}; },
    allowPerm: () => { open?.(); open = null; },
  };
}
const start = (initial = "", recOnly = false) => {
  const h = harness(initial);
  if (recOnly) h.recorderOnly();
  h.hold.press();
  return h;
};
const end = (h: ReturnType<typeof harness>, i = 0) => h.speech[i].onEnd();
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
const SILENT_MSG = "I did not hear anything. Tap Record to try again.";

describe("speech-api feature detection and adapter", () => {
  const noop = () => ({ onSegment: vi.fn(), onError: vi.fn(), onEnd: vi.fn() });
  const scopeWith = (rec: FakeRec, language?: string) => ({
    SpeechRecognition: (function () { return rec; }) as never, ...(language ? { navigator: { language } } : {}),
  });

  it("detects constructors, absent API, MediaRecorder, defaults en-US, and newSegments", () => {
    expect(speechRecognitionCtor({ SpeechRecognition: FakeRec as never })).not.toBeNull();
    expect(speechRecognitionCtor({ webkitSpeechRecognition: FakeRec as never })).not.toBeNull();
    expect([speechRecognitionCtor({}), startListening(noop(), {})]).toEqual([null, null]);
    expect([hasMediaRecorder({}), hasMediaRecorder({ MediaRecorder: function MediaRecorder() {} as never })]).toEqual([false, true]);
    const [gb, us] = [new FakeRec(), new FakeRec()];
    startListening(noop(), scopeWith(gb, "en-GB"));
    startListening(noop(), scopeWith(us));
    expect(gb).toMatchObject({ lang: "en-GB", interimResults: true, continuous: true, maxAlternatives: 1, started: 1 });
    expect(us.lang).toBe("en-US");
    expect(newSegments(resultEvent([{ transcript: "one", isFinal: true }, { transcript: "two", isFinal: false }], 1), new Set()))
      .toEqual([{ index: 1, text: "two", final: false }]);
    expect(newSegments(resultEvent([{ transcript: "one", isFinal: true }]), new Set([0]))).toEqual([]);
  });

  it("streams interim/final segments once, unwraps errors, and stops cleanly", () => {
    const rec = new FakeRec();
    const [onSegment, onError, onEnd] = [vi.fn(), vi.fn(), vi.fn()];
    const session = startListening({ onSegment, onError, onEnd }, scopeWith(rec, "en-GB"));
    rec.onresult?.(resultEvent([{ transcript: "add water", isFinal: false }]));
    const first = [{ transcript: "add watermelon", isFinal: true }];
    rec.onresult?.(resultEvent(first));
    rec.onresult?.(resultEvent([...first, { transcript: "to my list", isFinal: false }]));
    expect(onSegment.mock.calls.map(([s]) => s)).toEqual([
      { text: "add water", final: false }, { text: "add watermelon", final: true }, { text: "to my list", final: false },
    ]);
    rec.onerror?.({ error: "network" });
    rec.onend?.();
    expect([onError.mock.calls, onEnd.mock.calls.length]).toEqual([[["network"]], 1]);
    session?.stop();
    session?.abort();
    expect([rec.stopped, rec.aborted]).toEqual([1, 1]);
    rec.onresult?.(resultEvent([{ transcript: "late", isFinal: true }]));
    expect(onSegment).toHaveBeenCalledTimes(3);
  });
});

describe("tap dictation", () => {
  it("handles one-tap start, late/batch finals without auto-send, and FINALISE_MS flush", () => {
    const h = start("I would like");
    expect([h.speech.length, h.hold.view().listening]).toEqual([1, true]);
    h.speech[0].onAudioStart?.(); h.say(0, "a snack");
    expect(h.box.value).toBe("I would like a snack");
    h.hold.release(); end(h);
    expect([h.hold.view().locked, h.box.value]).toEqual([false, "I would like a snack"]);
    const late = start();
    late.speech[0].onAudioStart?.(); late.hold.release(); late.say(0, "last words"); end(late);
    expect([late.box.value, late.hold.view().locked]).toEqual(["last words", false]);
    const batch = start();
    batch.say(0, "before stop"); batch.hold.release();
    expect(batch.hold.view().settling).toBe(true);
    batch.say(0, "tail one"); batch.say(0, "tail two"); end(batch);
    expect([batch.box.value, batch.hold.view().locked]).toEqual(["before stop tail one tail two", false]);
    vi.useFakeTimers();
    try {
      const timed = start();
      timed.say(0, "first"); timed.hold.release(); timed.say(0, "last");
      vi.advanceTimersByTime(FINALISE_MS);
      expect([timed.box.value, timed.hold.view().locked]).toEqual(["first last", false]);
    } finally { vi.useRealTimers(); }
  });

  it("restarts across pauses, preserves interim phrases, and bounds no-speech / empty endings", () => {
    const p = start();
    p.say(0, "first"); end(p, 0);
    expect(p.hold.view().listening).toBe(true);
    p.say(1, "second"); end(p, 1);
    expect(p.speech).toHaveLength(3);
    p.say(2, "third"); p.hold.release();
    expect(p.box.value).toBe("first second third");
    const interim = start();
    interim.say(0, "one", false); end(interim, 0);
    expect(interim.speech).toHaveLength(2);
    interim.say(1, "two"); interim.hold.release(); end(interim, 1);
    expect([interim.box.value, interim.hold.view().locked]).toEqual(["one two", false]);
    const ns = start();
    ns.say(0, "first", false); ns.speech[0].onError("no-speech"); end(ns, 0);
    expect([ns.speech.length, ns.hold.view().listening]).toEqual([2, true]);
    ns.say(1, "second"); ns.hold.release();
    expect(ns.box.value).toBe("first second");
    for (const trigger of ["err", "end"] as const) {
      const s = start();
      if (trigger === "err") { s.speech[0].onError("no-speech"); expect(s.speech).toHaveLength(2); s.speech[1].onError("no-speech"); }
      else { end(s, 0); end(s, 1); }
      expect([s.speech.length, s.hold.view().locked, s.hold.view().notice]).toEqual([2, false, SILENT_MSG]);
      s.hold.press();
      expect([s.speech.length, s.recorders.length]).toEqual([3, 0]);
    }
    const heard = start();
    heard.say(0, "saved words", false); end(heard, 0); end(heard, 1);
    expect([heard.box.value, heard.hold.view().locked]).toEqual(["saved words", false]);
    heard.hold.press();
    expect(heard.speech).toHaveLength(3);
  });

  it("preserves draft/partial text and ignores late callbacks on cancel, error, denial, and restart", () => {
    const h = start("Typed\n");
    h.say(0, "visible words", false);
    expect(h.box.value).toBe("Typed\nvisible words");
    h.hold.cancel(); h.say(0, "late");
    expect([h.box.value, h.hold.view().locked]).toEqual(["Typed\nvisible words", false]);
    h.box.value = "  another draft\n"; h.hold.press(); h.say(1, "spoken"); h.hold.release();
    expect(h.box.value).toBe("  another draft\nspoken");
    const net = start("typed ");
    net.say(0, "partly heard", false); net.speech[0].onError("network"); net.say(0, "late");
    expect([net.box.value, net.hold.view().locked]).toEqual(["typed partly heard", false]);
    const denied = start("typed");
    denied.speech[0].onError("not-allowed"); denied.say(0, "late");
    expect([denied.box.value, denied.hold.view().notice]).toEqual(["typed", PERMISSION_COPY]);
    const iso = start();
    const first = iso.speech[0];
    iso.hold.cancel(); iso.hold.press();
    first.onSegment({ text: "stale", final: true }); first.onError("not-allowed");
    expect([iso.box.value, iso.hold.view().listening]).toEqual(["", true]);
    iso.say(1, "new"); iso.hold.release();
    expect(iso.box.value).toBe("new");
  });

  it("cancels pending recorder permission and handles ceiling clips", async () => {
    const perm = harness("draft");
    perm.recorderOnly(); perm.pendingPerm(); perm.hold.press();
    expect(perm.hold.view().locked).toBe(true);
    perm.hold.release();
    expect(perm.hold.view().locked).toBe(false);
    perm.allowPerm(); await flush();
    expect(perm.recorders[0].cancel).toHaveBeenCalledOnce();
    perm.mics[0].onFailure("permission-denied", "late failure");
    expect([perm.box.value, perm.hold.view().notice]).toEqual(["draft", null]);

    const clip = start("", true); await Promise.resolve();
    clip.mics[0].onElapsed?.(30);
    expect(clip.hold.view().secondsLeft).toBe(0);
    clip.mics[0].onClip(new Blob(["voice"])); await flush();
    expect([clip.transcribe.mock.calls.length, clip.box.value, clip.hold.view().locked]).toEqual([1, "from clip", false]);

    const slow = harness(); slow.recorderOnly();
    let finish: ((v: { ok: true; text: string; ms: number }) => void) | undefined;
    slow.transcribe.mockImplementation(() => new Promise((r) => { finish = r; }));
    slow.hold.press(); await Promise.resolve();
    slow.mics[0].onElapsed?.(30); slow.mics[0].onClip(new Blob(["voice"]));
    expect(slow.hold.view()).toMatchObject({ busy: true, locked: true, secondsLeft: 30 });
    slow.hold.release();
    expect(slow.transcribe).toHaveBeenCalledOnce();
    finish?.({ ok: true, text: "heard at limit", ms: 1 }); await Promise.resolve();
    expect([slow.box.value, slow.hold.view().locked]).toEqual(["heard at limit", false]);
  });
});
