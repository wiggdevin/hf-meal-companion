"use client";

import {
  EMPTY_COPY, EMPTY_MS, FINALISE_MS, NO_SPEECH_COPY, initialDictation, nextDictation, transcriptOf,
  type DictationEvent, type DictationNotice, type DictationState,
} from "@/lib/coach/dictation";
import type { SpeechHandlers, SpeechSession } from "@/lib/coach/speech-api";
import { MAX_RECORDING_SECONDS, type MicRecorder } from "@/lib/capture-mic";
import { discardRun, markMs, type TimingPath } from "@/lib/timing";
import type { HoldPorts, HoldView } from "@/lib/coach/hold-ports";

export type { HoldPorts, HoldView } from "@/lib/coach/hold-ports";
type ClipState = "none" | "opening" | "recording" | "flushing" | "transcribing";

/** Tap-to-record controller; heard text joins the box draft and is never sent automatically. */
export class HoldController {
  private state: DictationState = initialDictation();
  private holding = false;
  private session: SpeechSession | null = null;
  private recorder: MicRecorder | null = null;
  private clipState: ClipState = "none";
  private finaliseTimer: unknown = null;
  private noticeTimer: unknown = null;
  private audioStarted = false;
  private heard = false;
  private restarts = 0;
  private wantClip = false;
  private typed = "";
  private releasedAt = 0;
  private elapsed = 0;
  private notice: string | null = null;
  private gen = 0;
  private carried = "";
  private clipAbort: AbortController | null = null;

  constructor(private readonly ports: HoldPorts, private readonly timingPath: TimingPath | null = "coach-turn") {}

  view(): HoldView {
    return {
      locked: this.holding || this.state.phase === "finalising" || this.clipState !== "none",
      listening: this.holding && this.state.phase === "listening",
      settling: !this.holding && (this.state.phase === "finalising" || this.clipState !== "none"),
      recording: this.clipState === "recording",
      secondsLeft: Math.max(0, Math.ceil(MAX_RECORDING_SECONDS - this.elapsed)),
      busy: this.clipState === "transcribing",
      notice: this.notice,
    };
  }

  press(): void {
    if (this.holding || this.clipState !== "none" || this.state.phase === "finalising") return;
    this.gen += 1;
    this.carried = ""; this.typed = this.ports.readBox(); this.holding = true;
    this.heard = false; this.audioStarted = false; this.restarts = 0; this.releasedAt = 0;
    this.apply({ type: "press" }); this.showNotice(null);
    if (this.state.fallback) void this.startRecording(); else this.openSession(this.gen);
    this.publish();
  }

  release(): void {
    if (!this.holding) return;
    this.holding = false; this.releasedAt = this.now();
    if (this.clipState !== "none") { this.releaseRecording(); return; }
    this.state = { ...this.state, phase: "finalising" };
    this.session?.stop();
    if (this.state.phase !== "finalising") return; // stop() settled synchronously
    if (!this.heard && !this.audioStarted) { this.abortSession(); this.abandon(null); return; }
    this.finaliseTimer = this.setTimer(() => {
      this.finaliseTimer = null; this.settleSpeech(this.apply({ type: "finalised" }));
    }, FINALISE_MS);
    this.publish();
  }

  cancel(): void {
    this.typed = this.ports.readBox(); this.gen += 1; this.wantClip = false;
    this.clearFinaliseTimer(); this.abortSession();
    this.recorder?.cancel(); this.recorder = null; this.abortClip();
    this.clipState = "none"; this.holding = false;
    if (this.state.phase === "idle") this.publish(); else this.abandon(null);
  }

  private openSession(gen: number): void {
    const session = this.ports.listen(this.handlers(gen));
    if (gen !== this.gen) { session?.abort(); return; }
    this.session = session;
    if (session === null && this.holding) { this.carried = transcriptOf(this.state); void this.startRecording(); }
  }

  private handlers(gen: number): SpeechHandlers {
    let active = true;
    const live = () => active && gen === this.gen;
    return {
      onSegment: (segment) => {
        if (!live()) return;
        if (segment.text.trim()) this.restarts = 0;
        this.heard = true; this.audioStarted = true;
        // Late finals after Stop only append to draft until timer/end settles.
        const next = this.state.phase === "finalising"
          ? (this.state = { ...nextDictation({ ...this.state, phase: "listening" }, { type: "segment", ...segment }), phase: "finalising" })
          : this.apply({ type: "segment", ...segment });
        this.ports.writeBox(this.withDraft(transcriptOf(next))); this.publish();
      },
      onError: (code) => {
        if (!live()) return;
        if (this.holding && code === "no-speech") { active = false; this.abortSession(); this.handleSessionEnd(gen); return; }
        const next = this.apply({ type: "error", code });
        if (next.phase === "listening" || next.phase === "finalising") return;
        this.abortSession(); this.holding = false;
        if (next.phase === "sent" || next.phase === "empty") this.settleSpeech(next); else this.abandon(next.notice);
      },
      onEnd: () => { if (live()) { active = false; this.handleSessionEnd(gen); } },
      onAudioStart: () => { if (live()) { this.audioStarted = true; if (!this.holding && !this.heard) this.abandon(null); } },
    };
  }

  private handleSessionEnd(gen: number): void {
    this.session = null;
    if (!this.holding) {
      if (this.state.phase === "finalising") this.settleSpeech(this.apply({ type: "finalised" }));
      return;
    }
    if (this.state.interim.trim()) this.apply({ type: "segment", text: this.state.interim, final: true });
    if (this.restarts < 1) { this.restarts += 1; this.openSession(gen); return; }
    this.holding = false;
    if (!transcriptOf(this.state).trim()) { this.abandon({ text: NO_SPEECH_COPY, ms: 0 }); return; }
    this.releasedAt = this.now(); this.state = { ...this.state, phase: "finalising" };
    this.settleSpeech(this.apply({ type: "finalised" }));
  }

  private async startRecording(): Promise<void> {
    const gen = this.gen;
    this.wantClip = true; this.clipState = "opening"; this.publish();
    const handle = await this.ports.record({
      onClip: (clip) => { if (gen === this.gen) void this.consumeClip(clip); },
      onFailure: (_reason, copy) => { if (gen === this.gen) { this.holding = false; this.clipState = "none"; this.abandon({ text: copy, ms: 0 }); } },
      onElapsed: (seconds) => { if (gen === this.gen) { this.elapsed = seconds; this.publish(); } },
    });
    if (gen !== this.gen) { handle?.cancel(); return; }
    if (handle === null) return;
    if (!this.holding) { handle.cancel(); if (this.clipState === "opening") { this.clipState = "none"; this.abandon(null); } return; }
    this.recorder = handle; this.clipState = "recording"; this.publish();
  }

  private releaseRecording(): void {
    this.apply({ type: "release" });
    if (this.clipState === "recording" && this.recorder !== null) {
      this.clipState = "flushing"; this.recorder.stop(); this.recorder = null;
    } else if (this.clipState === "opening") { this.clipState = "none"; this.abandon(null); return; }
    this.publish();
  }

  private async consumeClip(clip: Blob): Promise<void> {
    const gen = this.gen;
    this.recorder = null; this.elapsed = 0;
    if (!this.wantClip) { this.clipState = "none"; if (this.timingPath) discardRun(this.timingPath); this.publish(); return; }
    if (this.releasedAt === 0) this.releasedAt = this.now();
    this.clipState = "transcribing"; this.publish();
    const abort = new AbortController(); this.clipAbort = abort;
    const outcome = await this.ports.transcribe(clip, abort.signal);
    if (this.clipAbort === abort) this.clipAbort = null;
    if (gen !== this.gen) return;
    this.clipState = "none"; this.holding = false;
    if (!outcome.ok) { this.abandon({ text: outcome.message, ms: 0 }); return; }
    const text = outcome.text.trim();
    if (!text) { this.abandon({ text: EMPTY_COPY, ms: EMPTY_MS }); return; }
    this.closeDictation(); this.showNotice(null); this.finishTranscript(text);
  }

  private settleSpeech(next: DictationState): void {
    this.clearFinaliseTimer(); this.holding = false;
    if (next.phase !== "sent") { this.abandon(next.notice); return; }
    this.closeDictation(); this.finishTranscript(next.text);
  }

  private finishTranscript(spoken: string): void {
    const text = this.withDraft(spoken);
    this.gen += 1; this.apply({ type: "settled" }); this.ports.writeBox(text); this.publish();
  }

  private withDraft(text: string): string {
    const spoken = [this.carried.trim(), text.trim()].filter(Boolean).join(" ");
    return this.typed + (this.typed && spoken && !/\s$/.test(this.typed) ? " " : "") + spoken;
  }

  private abandon(notice: DictationNotice | null): void {
    this.typed = this.ports.readBox(); this.gen += 1; this.abortClip();
    this.ports.writeBox(this.typed); if (this.timingPath) discardRun(this.timingPath);
    this.showNotice(notice); this.apply({ type: "settled" }); this.publish();
  }

  private abortSession(): void { this.session?.abort(); this.session = null; }
  private abortClip(): void { this.clipAbort?.abort(); this.clipAbort = null; }
  private clearFinaliseTimer(): void { this.clearTimer(this.finaliseTimer); this.finaliseTimer = null; }
  private closeDictation(): void { if (this.timingPath) markMs(this.timingPath, "dictation", Math.max(0, this.now() - this.releasedAt)); }
  private apply(event: DictationEvent): DictationState { return (this.state = nextDictation(this.state, event)); }
  private publish(): void { this.ports.publish(this.view()); }
  private now(): number { return (this.ports.now ?? Date.now)(); }
  private setTimer(fn: () => void, ms: number): unknown { return (this.ports.setTimer ?? ((f: () => void, m: number) => setTimeout(f, m)))(fn, ms); }
  private clearTimer(h: unknown): void { if (h != null) (this.ports.clearTimer ?? ((x: unknown) => clearTimeout(x as ReturnType<typeof setTimeout>)))(h); }
  private showNotice(notice: DictationNotice | null): void {
    this.clearTimer(this.noticeTimer); this.noticeTimer = null; this.notice = notice?.text ?? null;
    if (notice === null || notice.ms === 0) return;
    this.noticeTimer = this.setTimer(() => { this.noticeTimer = null; this.notice = null; this.apply({ type: "notice_expired" }); this.publish(); }, notice.ms);
  }
}
