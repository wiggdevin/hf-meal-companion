// A short tone and a buzz when a rest or a round is over. A browser lets sound begin only in a tap, so a tap on the lift allows it first.
import type { AccountHandle } from "@/lib/device/account";
import { readTrainingPrefs, rememberTrainingPrefs } from "@/lib/training/device-prefs";
import { contextClass } from "@/lib/training/music";
import { currentTabId } from "@/lib/training/tab-lock";

/** `tap`: wanted, but not heard here before a tap: the page was loaded again, or another tab has the sound. */
export type ToneState = "on" | "off" | "tap";
/** The timers look twice a second, behind another page once a second. Later than this the phone was locked and the moment has gone. */
const LATE_MS = 2000;
const [ROUND, LAST] = [[880], [880, 1109, 1319]];
let ctx: AudioContext | null = null, out: GainNode | null = null, allowed = false, idle: ReturnType<typeof setTimeout> | undefined;

export function toneState(h: AccountHandle): ToneState {
  const { sound, soundTab } = readTrainingPrefs(h);
  return sound === false ? "off" : soundTab === currentTabId() ? "on" : "tap";
}
/** Its sound clock runs only around a tone, so nothing else that plays is held up. False when the browser keeps it back. */
async function wake(c: AudioContext): Promise<boolean> {
  clearTimeout(idle); allowed = false;
  // A tone that a call or the lock cut off is not finished later.
  if (c.state !== "running") { out?.disconnect(); await c.resume(); }
  clearTimeout(idle); idle = setTimeout(() => { void c.suspend().catch(() => undefined); }, 1500);
  return (allowed = c.state === "running");
}
/** Call it from the tap itself. The tab tapped last is the one that is heard. */
export function allowTone(h: AccountHandle): ToneState {
  const state = toneState(h); if (state === "off") return state;
  if (state === "tap") rememberTrainingPrefs(h, { soundTab: currentTabId() });
  if (!allowed) try {
    const Ctor = contextClass(); if (Ctor) void wake(ctx ??= new Ctor()).catch(() => undefined);
  } catch { /* This phone makes no sound. */ }
  return toneState(h);
}
/** `endedAt`: when the time was up by the clock. `last`: it was the last round. */
export async function playTone(h: AccountHandle, endedAt: number, last = false): Promise<void> {
  const late = () => Date.now() - endedAt >= LATE_MS;
  if (toneState(h) !== "on" || late()) return;
  try {
    navigator.vibrate?.(last ? [160, 90, 160, 90, 320] : 200);
    // A start that is held back can come much later, with the next tap.
    if (!ctx || !(await wake(ctx)) || late()) return;
    const at = ctx.currentTime + 0.02; out = ctx.createGain(); out.connect(ctx.destination);
    for (const [i, hz] of (last ? LAST : ROUND).entries()) {
      const [note, fade, from] = [ctx.createOscillator(), ctx.createGain(), at + i * 0.15];
      note.frequency.value = hz; fade.gain.setValueAtTime(0.0001, from);
      fade.gain.exponentialRampToValueAtTime(0.25, from + 0.02); fade.gain.exponentialRampToValueAtTime(0.0001, from + 0.5);
      note.connect(fade).connect(out); note.start(from); note.stop(from + 0.55);
    }
  } catch { /* Silent, never an error. */ }
}
