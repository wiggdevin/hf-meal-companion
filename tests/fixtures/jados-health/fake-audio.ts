/** The part of an <audio> element the coach room uses. Tests move it by hand: `reach(t)`, `end()`, `fail()`. */
import { vi } from "vitest";
import type { CoachNote } from "@/lib/training/coach-notes";

export class FakeAudio extends EventTarget {
  static made: FakeAudio[] = [];
  static refuse: string | null = null;
  preload = ""; currentTime = 0; readyState = 4; paused = true; plays = 0;
  private source: string | null = null;
  /** What a media key would play: a real element keeps its clip when `src` goes, until `load()`. */
  clip: string | null = null;
  constructor() { super(); FakeAudio.made.push(this); }
  get src() { return this.source ?? ""; }
  set src(v: string) { this.source = v; this.clip = v; this.currentTime = 0; }
  getAttribute(name: string) { return name === "src" ? this.source : null; }
  removeAttribute(name: string) { if (name === "src") this.source = null; }
  load() { this.clip = this.source; }
  async play() {
    if (FakeAudio.refuse) throw Object.assign(new Error("no"), { name: FakeAudio.refuse });
    this.paused = false; this.plays += 1;
  }
  pause() { if (this.paused) return; this.paused = true; this.dispatchEvent(new Event("pause")); }
  reach(t: number) { this.currentTime = t; this.dispatchEvent(new Event("timeupdate")); }
  /** Plays on in steps of one second, as a phone reports it. */
  through(t: number) { while (!this.paused && this.currentTime < t) this.reach(Math.min(t, this.currentTime + 1)); }
  end() { this.paused = true; this.dispatchEvent(new Event("ended")); }
  fail() { this.dispatchEvent(new Event("error")); }
}
/** Call in `beforeEach`; returns the addresses still held in memory. */
export function useFakeAudio(): Set<string> {
  FakeAudio.made = []; FakeAudio.refuse = null; vi.stubGlobal("Audio", FakeAudio);
  const held = new Set<string>(); let n = 0;
  Object.assign(URL, { createObjectURL: () => { const u = `blob:${++n}`; held.add(u); return u; }, revokeObjectURL: (u: string) => { held.delete(u); } });
  return held;
}
export const speaker = () => FakeAudio.made.at(-1)!;
export const NOTE_1 = "a1a1a1a1-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const NOTE_2 = "b2b2b2b2-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const LINK_1 = "c3c3c3c3-cccc-4ccc-8ccc-cccccccccccc";
export const LINK_2 = "d4d4d4d4-dddd-4ddd-8ddd-dddddddddddd";
export const noteOf = (over: Partial<CoachNote> = {}): CoachNote => ({
  id: NOTE_1, linkId: LINK_1, mine: false, from: "Ada", to: null, day: "2026-01-01", title: "Lower body, steady", seconds: 60, words: null,
  items: [{ name: "Squat", at: 10, cue: "Knees follow the toes" }, { name: "Row", at: 30, cue: null }, { name: "Plank", at: null, cue: "Breathe" }],
  createdAt: new Date().toISOString(), heard: 0, listeners: 1, playable: true, ...over,
});
