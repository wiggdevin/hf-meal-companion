// Music that follows the lift: full while you work, soft and muffled while you rest, opening up again as the rest runs out.
import { onAccountGone } from "@/lib/device/account";
import { mixFile, mixOf, MIX_PAD } from "@/lib/training/music-mixes";

export type MusicState = "off" | "loading" | "playing" | "paused" | "failed";
export type MusicView = { mix: string | null; state: MusicState };
/** `lift`: full. `rest`: soft, then back to full over its last seconds. `hold`: soft until told otherwise. */
export type MusicScene = { kind: "lift" } | { kind: "rest"; endsAt: number } | { kind: "hold" };

export const BUILD_SECONDS = 10;
/** A phone may leave a start waiting for a tap without ever refusing it; after this long, offer the tap. */
export const START_WAIT_MS = 1500;
const atMost = (work: Promise<unknown>, ms: number) => Promise.race([work.catch(() => undefined), new Promise((ok) => { setTimeout(ok, ms); })]);
const [OPEN_HZ, SOFT_HZ, SOFT_GAIN, DUCK_GAIN] = [18_000, 520, 0.55, 0.14];
type Rig = { ctx: AudioContext; duck: GainNode; level: GainNode; tone: BiquadFilterNode };
type Voice = { mix: string; source: AudioBufferSourceNode; fade: GainNode };

/** Safari 16.4+: with "playback" the ring/silent switch does not mute it; "auto" hands the phone's sound back. */
const claimSound = (type: "playback" | "auto") => {
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) try { session.type = type; } catch { /* not allowed just now */ }
};
export const contextClass = () => (typeof window === "undefined" ? undefined
  : window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);

export function createMusic(now: () => number = Date.now) {
  let view: MusicView = { mix: null, state: "off" };
  let rig: Rig | null = null, voice: Voice | null = null, scene: MusicScene = { kind: "lift" };
  let turn = 0, wanted = false, ducked = false, left: string | null = null, load: AbortController | null = null, release: ReturnType<typeof setTimeout> | null = null;
  const watchers = new Set<() => void>();
  /** Voices on their way out. Cut at once when the sound clock stops, or they would finish their fade the next time anything plays. */
  const outgoing = new Set<Voice>();
  const cut = (v: Voice) => { outgoing.delete(v); v.source.stop(); v.fade.disconnect(); };
  const cutOutgoing = () => { [...outgoing].forEach(cut); };
  const set = (patch: Partial<MusicView>) => { view = { ...view, ...patch }; watchers.forEach((fn) => fn()); };

  const setUp = (): Rig | null => {
    if (rig) return rig;
    const Ctor = contextClass(); if (!Ctor) return null;
    const ctx = new Ctor(); const [duck, level, tone] = [ctx.createGain(), ctx.createGain(), ctx.createBiquadFilter()];
    tone.type = "lowpass"; tone.frequency.value = OPEN_HZ; duck.gain.value = ducked ? DUCK_GAIN : 1;
    tone.connect(level).connect(duck).connect(ctx.destination);
    // A phone call or another app stops the sound without asking; say so, and carry on by itself when the phone lets it.
    ctx.addEventListener("statechange", () => {
      if (ctx.state !== "running") cutOutgoing();
      if (!wanted || !voice) return;
      // Sound time stood still meanwhile and the rest did not: place the music where the rest is now.
      if (ctx.state === "running") { shape(true); if (voice.mix === view.mix) set({ state: "playing" }); } else if (view.state === "playing") set({ state: "paused" });
    });
    return (rig = { ctx, duck, level, tone });
  };
  /** From wherever it is now, so a rest made longer or skipped never jumps. */
  const glide = (param: AudioParam, to: number, seconds: number, at: number, from = param.value) => {
    param.cancelScheduledValues(at); param.setValueAtTime(from, at);
    param.exponentialRampToValueAtTime(to, at + seconds);
  };
  /** `jump`: nothing was heard just before, so begin where the scene is and not where the last one ended. */
  const shape = (jump = false) => {
    if (!rig) return;
    const { ctx, level, tone } = rig; const at = ctx.currentTime;
    const restLeft = scene.kind === "rest" ? (scene.endsAt - now()) / 1000 : 0;
    const soft = scene.kind === "hold" || restLeft > BUILD_SECONDS + 2;
    const built = soft ? 0 : Math.min(1, 1 - Math.max(0, restLeft) / BUILD_SECONDS);
    const start = (low: number, full: number) => (jump ? low * (full / low) ** Math.max(0, built) : undefined);
    const [hz, gain] = [start(SOFT_HZ, OPEN_HZ), start(SOFT_GAIN, 1)];
    if (!soft) { const s = Math.max(0.4, restLeft); glide(tone.frequency, OPEN_HZ, s, at, hz); glide(level.gain, 1, s, at, gain); return; }
    glide(tone.frequency, SOFT_HZ, 1.6, at, hz); glide(level.gain, SOFT_GAIN, 1.6, at, gain);
    if (scene.kind !== "rest") return;
    for (const [param, low, full] of [[tone.frequency, SOFT_HZ, OPEN_HZ], [level.gain, SOFT_GAIN, 1]] as const) {
      param.setValueAtTime(low, at + restLeft - BUILD_SECONDS); param.exponentialRampToValueAtTime(full, at + restLeft); }
  };
  const quiet = (seconds: number) => {
    if (!rig || !voice) return;
    const going = voice; const { source, fade } = going; voice = null; const at = rig.ctx.currentTime;
    // Paused, the sound clock stands still: a fade would wait there and be heard the next time anything plays.
    if (!wanted || rig.ctx.state !== "running") { cut(going); return; }
    glide(fade.gain, 0.0001, seconds, at); source.stop(at + seconds + 0.05);
    outgoing.add(going); source.onended = () => { outgoing.delete(going); fade.disconnect(); };
  };
  const rested = () => { if (release) clearTimeout(release); release = null; };
  const letGo = (ms: number) => {
    rested(); release = setTimeout(() => { release = null; void rig?.ctx.suspend().catch(() => undefined); claimSound("auto"); }, ms);
  };

  /** Call it from the tap itself: a phone only lets sound begin there. */
  const play = async (mix: string): Promise<void> => {
    const r = setUp(); const mine = ++turn; load?.abort();
    if (!r) { set({ mix, state: "failed" }); return; }
    if (voice?.mix !== mix && (!wanted || r.ctx.state !== "running")) quiet(0);
    rested(); wanted = true; left = null; claimSound("playback");
    const running = atMost(r.ctx.resume(), START_WAIT_MS);
    if (voice?.mix === mix) { set({ mix }); await running; if (mine === turn) { shape(); set({ state: r.ctx.state === "running" ? "playing" : "paused" }); } return; }
    set({ mix, state: "loading" }); const { signal } = (load = new AbortController());
    try {
      const res = await fetch(mixFile(mix), { signal }); if (!res.ok) throw new Error("no file");
      const bytes = await res.arrayBuffer(); if (mine !== turn) return;
      const buffer = await r.ctx.decodeAudioData(bytes); await running;
      if (mine !== turn) return;
      const first = voice === null; quiet(0.8);
      const [source, fade] = [r.ctx.createBufferSource(), r.ctx.createGain()]; const at = r.ctx.currentTime;
      source.buffer = buffer; source.loop = true; source.loopStart = MIX_PAD; source.loopEnd = MIX_PAD + (mixOf(mix)?.loop ?? buffer.duration); source.connect(fade).connect(r.tone);
      fade.gain.setValueAtTime(0.0001, at); fade.gain.exponentialRampToValueAtTime(1, at + 0.8);
      source.start(at, MIX_PAD); voice = { mix, source, fade }; shape(first); set({ state: r.ctx.state === "running" ? "playing" : "paused" });
    } catch { if (mine === turn) { quiet(0.4); wanted = false; letGo(600); set({ state: "failed" }); } }
  };
  const pause = () => {
    if (view.state === "off") return;
    turn += 1; load?.abort(); cutOutgoing(); wanted = false; left = null; set(voice ? { mix: voice.mix, state: "paused" } : { state: "off" });
    void rig?.ctx.suspend().catch(() => undefined); claimSound("auto");
  };
  const stop = () => { left = null; if (view.state === "off") return; turn += 1; load?.abort(); quiet(0.8); wanted = false; letGo(1000); set({ mix: null, state: "off" }); };
  return {
    snapshot: () => view, play, pause, stop,
    subscribe: (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; },
    scene: (next: MusicScene) => { scene = next; shape(); },
    /** Under the coach's voice. */
    duck: (on: boolean) => { if (on === ducked) return; ducked = on; if (rig) glide(rig.duck.gain, on ? DUCK_GAIN : 1, on ? 0.25 : 0.9, rig.ctx.currentTime); },
    /** The lift left the screen: silent there, and picked up again if the same lift comes back. */
    leave: (session: string) => { const mix = view.state === "playing" || view.state === "loading" ? view.mix : null; stop(); left = mix && `${session}:${mix}`; },
    back: (session: string) => { const [id, mix] = left?.split(":") ?? []; left = null; if (id === session && mix) void play(mix); },
  };
}
export type Music = ReturnType<typeof createMusic>;
let shared: Music | null = null;
export const music = (): Music => (shared ??= createMusic());
onAccountGone(() => { shared?.stop(); });
