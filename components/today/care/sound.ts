/** Web Audio award cues; mute choice is stored on-device under `care:sound-muted`. */
export type Cue = "shink" | "boom" | "tok" | "plink" | "chime" | "clack" | "whoosh";

let shared: AudioContext | null = null, idle: ReturnType<typeof setTimeout> | null = null, bus: GainNode | null = null;
const output = (ctx: AudioContext) => (bus ??= ctx.createGain().connect(ctx.destination) as GainNode);

export function silence(): void {
  if (!shared || !bus) return;
  const old = bus; bus = null; old.gain.setTargetAtTime(0, shared.currentTime, 0.015);
  setTimeout(() => old.disconnect(), 120);
}
function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  shared ??= new Ctor();
  if (shared.state === "suspended") void shared.resume();
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => { if (shared?.state === "running") void shared.suspend(); }, 4000);
  return shared;
}
export function unlockAudio(): void { context(); }

function env(ctx: AudioContext, at: number, peak: number, attack: number, decay: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  return g;
}
function burst(ctx: AudioContext, out: AudioNode, at: number, sec: number, type: BiquadFilterType, from: number,
  peak: number, attack: number, decay: number, to?: number, q?: number) {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * sec), ctx.sampleRate), data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(from, at);
  if (to !== undefined) f.frequency.exponentialRampToValueAtTime(to, at + (from < 1000 ? 0.4 : 0.18));
  if (q !== undefined) f.Q.value = q;
  src.connect(f).connect(env(ctx, at, peak, attack, decay)).connect(out); src.start(at);
}
function tone(ctx: AudioContext, out: AudioNode, at: number, type: OscillatorType, from: number, to: number, peak: number, decay: number) {
  const osc = ctx.createOscillator(); osc.type = type;
  osc.frequency.setValueAtTime(from, at); osc.frequency.exponentialRampToValueAtTime(to, at + decay);
  osc.connect(env(ctx, at, peak, 0.005, decay)).connect(out); osc.start(at); osc.stop(at + decay + 0.05);
}

const TONES: Partial<Record<Cue, [OscillatorType, number, number, number, number, number?][]>> = {
  shink: [["triangle", 2600, 3200, 0.5, 0.6, 0.04], ["sine", 5200, 5300, 0.2, 0.5, 0.04]],
  boom: [["sine", 120, 38, 1, 0.7]],
  tok: [["sine", 900, 420, 0.7, 0.09]],
  clack: [["square", 620, 300, 0.25, 0.07], ["square", 520, 260, 0.2, 0.07, 0.07]],
  plink: [["sine", 1800, 1500, 0.5, 0.35]],
  chime: [["sine", 880, 880, 0.4, 1.1], ["sine", 1320, 1320, 0.3, 1.2, 0.08]],
};

export function play(cue: Cue): void {
  const ctx = context(); if (!ctx) return;
  const at = ctx.currentTime + 0.01, out = ctx.createGain();
  out.gain.value = 0.25; out.connect(output(ctx));
  if (cue === "shink") burst(ctx, out, at, 0.35, "bandpass", 3500, 0.9, 0.01, 0.25, 9000, 6);
  if (cue === "boom") burst(ctx, out, at, 0.6, "lowpass", 400, 0.6, 0.005, 0.5);
  if (cue === "whoosh") burst(ctx, out, at, 0.5, "bandpass", 400, 0.5, 0.15, 0.3, 2400);
  for (const [t, f0, f1, pk, dec, delay = 0] of TONES[cue] ?? []) tone(ctx, out, at + delay, t, f0, f1, pk, dec);
}

const MUTE_KEY = "care:sound-muted";
let mutedThisVisit: boolean | null = null;
export function readMuted(): boolean {
  try { const v = window.localStorage.getItem(MUTE_KEY); if (v !== null) return v === "1"; } catch { /* private window */ }
  return mutedThisVisit ?? false;
}
export function writeMuted(muted: boolean): void {
  mutedThisVisit = muted;
  try { window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch { /* session only */ }
}
