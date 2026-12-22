// A stand-in for the phone's audio engine: records what was scheduled, plays nothing.
import { vi } from "vitest";
type Step = [kind: "set" | "ramp", value: number, at: number];
export class FakeParam {
  value = 1; steps: Step[] = [];
  cancelScheduledValues() { this.steps = []; }
  setValueAtTime(v: number, at: number) { this.steps.push(["set", v, at]); this.value = v; }
  exponentialRampToValueAtTime(v: number, at: number) { this.steps.push(["ramp", v, at]); this.value = v; }
}
const node = <T extends object>(extra: T) => ({ connect: <N,>(next: N) => next, ...extra });
export type FakeSource = { buffer: { of: string } | null; loop: boolean; loopStart: number; loopEnd: number; started: number[]; stopped: number[] };
export class FakeContext extends EventTarget {
  static last: FakeContext | null = null;
  state = "suspended"; currentTime = 0; destination = {};
  sources: FakeSource[] = []; gains: { gain: FakeParam }[] = []; tones: { frequency: FakeParam }[] = [];
  constructor() { super(); FakeContext.last = this; }
  private go(state: string) { this.state = state; this.dispatchEvent(new Event("statechange")); }
  resume = async () => { this.go("running"); };
  suspend = async () => { this.go("suspended"); };
  interrupt = (state: "interrupted" | "running") => this.go(state);
  createGain() { const n = node({ gain: new FakeParam() }); this.gains.push(n); return n; }
  createBiquadFilter() { const n = node({ type: "", frequency: new FakeParam() }); this.tones.push(n); return n; }
  createBufferSource() {
    const n = node({ buffer: null as FakeSource["buffer"], loop: false, loopStart: 0, loopEnd: 0, started: [] as number[], stopped: [] as number[],
      start: (_at: number, offset: number) => { n.started.push(offset); }, stop: (at: number) => { n.stopped.push(at); } });
    this.sources.push(n); return n;
  }
  decodeAudioData = async (bytes: ArrayBuffer) => ({ of: new TextDecoder().decode(bytes), duration: 200 });
}
/** Files answer with their own path. `hold(path)` keeps one waiting until it is let go. */
export function useFakeMusic() {
  FakeContext.last = null; vi.stubGlobal("AudioContext", FakeContext);
  const held = new Map<string, () => void>(); const waits = new Map<string, Promise<void>>(); const broken = new Set<string>();
  const answer = async (path: string) => { await waits.get(path); return broken.has(path) ? new Response("", { status: 404 }) : new Response(path); };
  return { answer, broken, hold: (path: string) => { waits.set(path, new Promise((ok) => { held.set(path, ok); })); }, letGo: (path: string) => { held.get(path)?.(); waits.delete(path); } };
}
