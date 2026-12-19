// T7 §1–§3 HoldController edge cases (panel r1 HIGH, Grok pass 2) + latestCallbackPorts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MicHandlers, MicRecorder } from "@/lib/capture-mic";
import { EMPTY_COPY, FINALISE_MS, SLOW_COPY } from "@/lib/coach/dictation";
import { HoldController, type HoldPorts, type HoldView } from "@/lib/coach/hold";
import { latestCallbackPorts, type HoldCallbacks } from "@/lib/coach/hold-ports";
import type { SpeechHandlers, SpeechSession } from "@/lib/coach/speech-api";
import { buffered, mark, measure, resetTimings } from "@/lib/timing";

function clock() {
  let at = 1_000; let next = 1;
  const timers = new Map<number, { fn: () => void; due: number }>();
  return {
    now: () => at,
    setTimer: (fn: () => void, ms: number) => { timers.set(next, { fn, due: at + ms }); return next++; },
    clearTimer: (id: unknown) => { timers.delete(id as number); },
    tick(ms: number) {
      at += ms;
      for (const [id, t] of [...timers]) if (t.due <= at) { timers.delete(id); t.fn(); }
    },
  };
}
type Res = { ok: true; text: string; ms: number } | { ok: false; message: string };
function harness(over: Partial<HoldPorts> & { speechAvailable?: boolean } = {}) {
  const t = clock(); const box = { value: "" }; const views: HoldView[] = [];
  const sessions: { stopped: number; aborted: number }[] = [];
  const recorders: { stopped: number; cancelled: number }[] = [];
  const transcribed: Blob[] = [];
  const h = { hold: null as never as HoldController, clock: t, box, views, sessions, recorders, transcribed,
    speech: null as SpeechHandlers | null, mic: null as MicHandlers | null, openRecorder: true,
    speechAvailable: over.speechAvailable !== false, listenFails: false,
    transcribe: async (clip: Blob, _sig?: AbortSignal): Promise<Res> => {
      transcribed.push(clip); return { ok: true, text: "typed by the server", ms: 10 }; } };
  h.hold = new HoldController({
    listen: (cb) => {
      if (h.listenFails) { cb.onError("not-allowed"); return null; }
      if (!h.speechAvailable) return null;
      h.speech = cb; const s = { stopped: 0, aborted: 0 }; sessions.push(s);
      return { stop: () => { s.stopped += 1; }, abort: () => { s.aborted += 1; } } as SpeechSession;
    },
    record: async (cb) => {
      h.mic = cb; if (!h.openRecorder) return null;
      const r = { stopped: 0, cancelled: 0 }; recorders.push(r);
      return { mimeType: "audio/mp4", stop: () => { r.stopped += 1; }, cancel: () => { r.cancelled += 1; } } as MicRecorder;
    },
    transcribe: (clip, sig) => h.transcribe(clip, sig),
    readBox: () => box.value, writeBox: (v) => { box.value = v; }, publish: (v) => { views.push(v); },
    now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer, ...over });
  return h;
}
const latest = (h: ReturnType<typeof harness>) => h.views.at(-1)!;
const speak = (h: ReturnType<typeof harness>, segs: { text: string; final: boolean }[]) => {
  h.hold.press(); h.speech?.onAudioStart?.();
  for (const s of segs) h.speech?.onSegment(s);
  h.clock.tick(900);
};
const flush = async () => { for (let i = 0; i < 3; i += 1) await Promise.resolve(); };
const startClip = async (h: ReturnType<typeof harness>, releaseFirst = true) => {
  h.hold.press(); await flush();
  if (releaseFirst) { h.hold.release(); h.mic?.onClip(new Blob(["bytes"])); }
  else { h.mic?.onClip(new Blob(["bytes"])); h.hold.release(); }
};
beforeEach(() => resetTimings());

describe("on-device recognition & locking", () => {
  it("delivers late finals after Stop, settles early onend, and unlocks after FINALISE_MS", () => {
    const h = harness();
    speak(h, [{ text: "add watermelon", final: false }]); h.hold.release();
    expect(h.sessions[0].stopped).toBe(1);
    expect(latest(h)).toMatchObject({ locked: true, settling: true });
    h.speech?.onSegment({ text: "add watermelon to my avoid list", final: true }); h.speech?.onEnd();
    expect(h.box.value).toBe("add watermelon to my avoid list"); expect(latest(h).locked).toBe(false);
    h.clock.tick(1_000); expect(h.box.value).toBe("add watermelon to my avoid list");

    const h2 = harness(); speak(h2, [{ text: "hello", final: false }]); h2.hold.release();
    h2.speech?.onEnd(); expect(h2.box.value).toBe("hello"); expect(latest(h2).locked).toBe(false);

    const h3 = harness(); speak(h3, [{ text: "hello", final: false }]); h3.hold.release();
    h3.clock.tick(FINALISE_MS); expect(h3.box.value).toBe("hello"); expect(latest(h3).locked).toBe(false);
  });
  it("handles permission sheet silence, real silent session, late recorder open, and preserves draft", async () => {
    const h = harness(); h.hold.press(); h.hold.release(); h.clock.tick(2_000);
    expect(latest(h)).toMatchObject({ notice: null, locked: false }); expect(h.sessions[0].aborted).toBe(1);

    const h2 = harness(); h2.box.value = "half a sentence";
    h2.hold.press(); h2.speech?.onAudioStart?.(); h2.clock.tick(900); h2.hold.release(); h2.clock.tick(FINALISE_MS);
    expect(latest(h2).notice).toBe(EMPTY_COPY); expect(h2.box.value).toBe("half a sentence");

    const h3 = harness({ speechAvailable: false }); h3.hold.press(); h3.hold.release(); await flush();
    expect(h3.recorders[0]?.cancelled).toBe(1); expect(latest(h3).notice).toBeNull();
  });
});

describe("fallback recorder, cancellation, and error states", () => {
  it("joins draft, consumes ceiling clip, locks while transcribing, and restores draft on slow error", async () => {
    const h = harness({ speechAvailable: false }); h.box.value = "and a banana";
    await startClip(h); await flush(); expect(h.box.value).toBe("and a banana typed by the server");

    const h2 = harness({ speechAvailable: false }); await startClip(h2, false); await flush();
    expect(h2.transcribed).toHaveLength(1); expect(h2.box.value).toBe("typed by the server");

    const h3 = harness({ speechAvailable: false });
    let finish!: (v: Res) => void; h3.transcribe = () => new Promise((r) => { finish = r; });
    await startClip(h3); await Promise.resolve();
    expect(latest(h3)).toMatchObject({ locked: true, busy: true });
    finish({ ok: true, text: "hello", ms: 1 }); await flush(); expect(latest(h3).locked).toBe(false);

    const h4 = harness({ speechAvailable: false }); h4.box.value = "half a sentence";
    h4.transcribe = async () => ({ ok: false, message: SLOW_COPY });
    await startClip(h4); await flush();
    expect(latest(h4).notice).toBe(SLOW_COPY); expect(h4.box.value).toBe("half a sentence");
  });
  it("cancels cleanly, drops stale POST/recorder (H2), aborts fetch, and handles denied mic/M5/M7", async () => {
    const h = harness({ speechAvailable: false }); h.box.value = "half a sentence";
    h.hold.press(); await flush(); h.hold.cancel();
    expect(h.recorders[0].cancelled).toBe(1); expect(latest(h).locked).toBe(false); expect(h.box.value).toBe("half a sentence");

    const h2 = harness({ speechAvailable: false }); h2.openRecorder = false; h2.hold.press(); await flush();
    h2.mic?.onFailure("permission-denied", "Microphone access is off. Allow it in Settings, then try again.");
    expect(latest(h2).notice).toMatch(/Microphone access is off/); expect(latest(h2).locked).toBe(false);

    const h3 = harness({ speechAvailable: false }); h3.box.value = "half a sentence";
    let finish!: (v: Res) => void; let seen: AbortSignal | undefined;
    h3.transcribe = (_c, s) => { seen = s; return new Promise((r) => { finish = r; }); };
    await startClip(h3); await Promise.resolve(); expect(seen?.aborted).toBe(false);
    h3.hold.cancel(); expect(seen?.aborted).toBe(true);
    const before = h3.views.length; finish({ ok: true, text: "typed by the server", ms: 1 }); await flush();
    expect(h3.box.value).toBe("half a sentence"); expect(h3.views.length).toBe(before);

    const h4 = harness({ speechAvailable: false }); h4.hold.press(); h4.hold.cancel(); await flush();
    expect(h4.recorders[0].cancelled).toBe(1);
    const h5 = harness({ speechAvailable: false }); h5.hold.press(); h5.hold.release(); expect(latest(h5).locked).toBe(false);
    const h6 = harness(); h6.listenFails = true; h6.hold.press(); await flush();
    expect(h6.mic).toBeNull(); expect(latest(h6).locked).toBe(false);
  });
});

describe("re-press (H3), mid-session fallback (H4), and timing runs (M8)", () => {
  it("refuses second press while settling, allows after settle, and preserves words across fallback", async () => {
    const h = harness(); speak(h, [{ text: "add watermelon", final: false }]); h.hold.release();
    expect(latest(h).settling).toBe(true); h.hold.press(); expect(h.sessions).toHaveLength(1);
    h.speech?.onSegment({ text: "add watermelon to my avoid list", final: true }); h.speech?.onEnd();
    expect(h.box.value).toBe("add watermelon to my avoid list");
    speak(h, [{ text: "hello", final: true }]); h.hold.release(); h.clock.tick(FINALISE_MS);
    expect(latest(h).settling).toBe(false); h.hold.press(); expect(h.sessions).toHaveLength(3);

    const h2 = harness(); h2.hold.press(); h2.speech?.onAudioStart?.();
    h2.speech?.onSegment({ text: "Change my 4th meal to", final: true });
    h2.speechAvailable = false; h2.speech?.onEnd(); await Promise.resolve(); await Promise.resolve();
    h2.transcribe = async () => ({ ok: true, text: "beef jerky and a Chobani yogurt", ms: 10 });
    h2.hold.release(); h2.mic?.onClip(new Blob(["bytes"])); await flush();
    expect(h2.box.value).toBe("Change my 4th meal to beef jerky and a Chobani yogurt");
  });
  it("measures Stop-to-transcript and shares one run_id on both paths", async () => {
    const h = harness(); h.hold.press(); h.clock.tick(5_000);
    h.speech?.onAudioStart?.(); h.speech?.onSegment({ text: "hello", final: false });
    h.hold.release(); h.clock.tick(400);
    h.speech?.onSegment({ text: "hello", final: true }); h.speech?.onEnd();
    mark("coach-turn", "sent"); measure("coach-turn", "11111111-1111-4111-8111-111111111111");
    let steps = buffered().filter((r) => r.path === "coach-turn");
    expect(steps.find((r) => r.step === "dictation")?.ms).toBe(400);
    expect(steps.map((r) => r.step).sort()).toEqual(["dictation", "sent"]);
    expect(new Set(steps.map((r) => r.run_id)).size).toBe(1);

    resetTimings(); const h2 = harness({ speechAvailable: false }); await startClip(h2); await flush();
    mark("coach-turn", "sent"); measure("coach-turn", "33333333-3333-4333-8333-333333333333");
    steps = buffered().filter((r) => r.path === "coach-turn");
    expect(steps.map((r) => r.step).sort()).toEqual(["dictation", "sent"]);
    expect(new Set(steps.map((r) => r.run_id)).size).toBe(1);
  });
});

describe("latestCallbackPorts", () => {
  it("keeps one ports object and always invokes the newest render's callbacks", () => {
    const first = { readBox: () => "first", writeBox: vi.fn(), publish: vi.fn() };
    const second = { readBox: () => "second", writeBox: vi.fn(), publish: vi.fn() };
    const stub = { listen: () => null, record: async () => null, transcribe: async () => ({ ok: true as const, text: "", ms: 0 }) };
    const built = latestCallbackPorts(first, stub);
    const ref = built.ports;
    expect(ref.readBox()).toBe("first"); built.update(second);
    expect(built.ports).toBe(ref); expect(ref.readBox()).toBe("second");
    ref.writeBox("hello"); expect(second.writeBox).toHaveBeenCalledWith("hello"); expect(first.writeBox).not.toHaveBeenCalled();

    const t = clock(); const listens: SpeechHandlers[] = []; const box = { value: "" };
    const writes: string[] = []; let renders = 0;
    const live = latestCallbackPorts({ readBox: () => box.value, writeBox: () => {}, publish: () => {} },
      { ...stub, listen: (cb) => { listens.push(cb); return { stop: () => {}, abort: () => {} } as SpeechSession; } },
      { now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer });
    const hold = new HoldController(live.ports);
    const render = () => {
      renders += 1; const mine = renders;
      live.update({ readBox: () => box.value, writeBox: (v) => { box.value = v; writes.push(`r${mine}:${v}`); },
        publish: () => { render(); } } as HoldCallbacks);
    };
    render(); hold.press();
    expect(renders).toBeGreaterThan(1); expect(listens).toHaveLength(1); expect(hold.view().listening).toBe(true);
    listens[0].onAudioStart?.(); listens[0].onSegment({ text: "add water", final: false });
    expect(box.value).toBe("add water");
    listens[0].onSegment({ text: "Add watermelon to my avoid list.", final: true });
    hold.release(); t.tick(FINALISE_MS);
    expect(box.value).toBe("Add watermelon to my avoid list."); expect(hold.view().locked).toBe(false);
    expect(writes.at(-1)).toMatch(/^r\d+:Add watermelon to my avoid list\.$/);
    expect(writes.at(-1)).not.toMatch(/^r1:/);
  });
});
