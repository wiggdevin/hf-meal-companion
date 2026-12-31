// A stand-in for the phone's audio engine: records what was scheduled, plays nothing.
import { vi } from "vitest";
type Step = [kind: "set" | "ramp", value: number, at: number];
export class FakeParam {
  steps: Step[] = []; private base = 1;
  constructor(private time: () => number = () => 0) {}
  /** What is heard at this moment, part way up a ramp included. */
  get value() {
    const now = this.time(); let [v, from] = [this.base, 0];
    for (const [kind, to, at] of this.steps) {
      if (at <= now) { v = to; from = at; continue; }
      return kind === "ramp" ? v * (to / v) ** ((now - from) / (at - from)) : v;
    }
    return v;
  }
  set value(v: number) { this.base = v; }
  cancelScheduledValues(at: number) { this.steps = this.steps.filter((s) => s[2] < at); }
  setValueAtTime(v: number, at: number) { this.steps.push(["set", v, at]); }
  exponentialRampToValueAtTime(v: number, at: number) { this.steps.push(["ramp", v, at]); }
}
const node = <T extends object>(extra: T) => ({ connect: <N,>(next: N) => next, disconnect: () => undefined, onended: null as (() => void) | null, ...extra });
export type FakeSource = { buffer: { of: string } | null; loop: boolean; loopStart: number; loopEnd: number; started: number[]; stopped: number[]; cut: boolean };
export class FakeContext extends EventTarget {
  static last: FakeContext | null = null;
  /** The phone holds the start back until a tap, without answering. */
  static withheld = false; decoded = 0;
  /** The pitch of every single note begun, on whichever engine. */
  static notes: number[] = [];
  state = "suspended"; currentTime = 0; destination = {};
  sources: FakeSource[] = []; gains: { gain: FakeParam }[] = []; tones: { frequency: FakeParam }[] = [];
  constructor() { super(); FakeContext.last = this; }
  private go(state: string) { this.state = state; this.dispatchEvent(new Event("statechange")); }
  resume = () => (FakeContext.withheld ? new Promise<void>(() => undefined) : Promise.resolve().then(() => this.go("running")));
  suspend = async () => { this.go("suspended"); };
  interrupt = (state: "interrupted" | "running") => this.go(state);
  createGain() { const n = node({ gain: new FakeParam(() => this.currentTime) }); this.gains.push(n); return n; }
  createBiquadFilter() { const n = node({ type: "", frequency: new FakeParam(() => this.currentTime) }); this.tones.push(n); return n; }
  createOscillator() { const n = node({ frequency: { value: 0 }, start: () => { FakeContext.notes.push(n.frequency.value); }, stop: () => undefined }); return n; }
  createBufferSource() {
    const n = node({ buffer: null as FakeSource["buffer"], loop: false, loopStart: 0, loopEnd: 0, started: [] as number[], stopped: [] as number[], cut: false,
      start: (_at: number, offset: number) => { n.started.push(offset); }, stop: (at = 0) => { n.stopped.push(at); n.cut ||= at === 0; } });
    this.sources.push(n); return n;
  }
  decodeAudioData = async (bytes: ArrayBuffer) => (this.decoded++, { of: new TextDecoder().decode(bytes), duration: 200 });
}
/** Files answer with their own path. `hold(path)` keeps one waiting until it is let go. */
export function useFakeMusic() {
  FakeContext.last = null; FakeContext.withheld = false; FakeContext.notes = []; vi.stubGlobal("AudioContext", FakeContext);
  const held = new Map<string, () => void>(); const waits = new Map<string, Promise<void>>(); const broken = new Set<string>();
  const answer = async (path: string) => { await waits.get(path); return broken.has(path) ? new Response("", { status: 404 }) : new Response(path); };
  return { answer, broken, hold: (path: string) => { waits.set(path, new Promise((ok) => { held.set(path, ok); })); }, letGo: (path: string) => { held.get(path)?.(); waits.delete(path); } };
}
