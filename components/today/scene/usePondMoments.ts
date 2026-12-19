"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sceneArt, type MascotKey } from "@/components/today/island/mascots";
import { MOMENTS, momentLength, nextMomentIn, pickMoment, type MomentKey, type MomentPose } from "@/components/today/scene/moments";

export const PEBBLE = { from: { x: 208, y: 176 }, to: { x: 236, y: 292 } } as const;
export const SWIM_PATH = [{ x: 132, y: 262 }, { x: 292, y: 290 }, { x: 150, y: 318 }] as const;
const RESUME_MS = 1500;

function preload(key: MomentKey, mascot: MascotKey) {
  if (typeof Image === "undefined") return;
  const srcs = key === "swim" ? [sceneArt(mascot, "swim")] : MOMENTS[key].frames.map((f) => sceneArt(mascot, f.pose));
  for (const src of srcs) Object.assign(new Image(), { src });
}

/** Schedules idle companion moments every 40–70 s while `enabled`. */
export function usePondMoments({ mascot = "sprout", enabled, splash }: {
  mascot?: MascotKey; enabled: boolean; splash: (x: number, y: number, strength: number) => void;
}) {
  const [playing, setPlaying] = useState<{ key: MomentKey; frame: number; run: number } | null>(null);
  const runs = useRef(0), last = useRef<MomentKey | null>(null);
  const due = useRef<number | null>(null), upNext = useRef<MomentKey | null>(null);
  const latest = useRef({ mascot, enabled, splash });
  useEffect(() => { latest.current = { mascot, enabled, splash }; }, [mascot, enabled, splash]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (!enabled) setPlaying(null); }, [enabled]);

  useEffect(() => {
    if (!enabled || playing) return;
    if (due.current === null || upNext.current === null) {
      due.current = Date.now() + nextMomentIn();
      upNext.current = pickMoment(last.current);
      preload(upNext.current, latest.current.mascot);
    }
    const timer = setTimeout(() => {
      const key = upNext.current && upNext.current !== last.current ? upNext.current : pickMoment(last.current);
      due.current = null; upNext.current = null; last.current = key;
      setPlaying({ key, frame: 0, run: ++runs.current });
    }, Math.max(RESUME_MS, due.current - Date.now()));
    return () => clearTimeout(timer);
  }, [enabled, playing]);

  const key = playing?.key ?? null, run = playing?.run ?? 0;
  useEffect(() => {
    if (!key) return;
    const moment = MOMENTS[key], timers: ReturnType<typeof setTimeout>[] = [];
    let at = 0;
    moment.frames.forEach((f, i) => {
      if (i > 0) timers.push(setTimeout(() => setPlaying((p) => (p ? { ...p, frame: i } : p)), at));
      at += f.ms;
    });
    if (key === "pebble") timers.push(setTimeout(() => latest.current.splash(PEBBLE.to.x, PEBBLE.to.y, 70), 1000));
    if (key === "swim") {
      for (let t = 300; t < (moment.swimMs ?? 0); t += 650) {
        const u = t / (moment.swimMs ?? 1), a = SWIM_PATH[u < 0.5 ? 0 : 1], b = SWIM_PATH[u < 0.5 ? 1 : 2];
        const k = u < 0.5 ? u * 2 : (u - 0.5) * 2;
        timers.push(setTimeout(() => latest.current.splash(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k + 14, 22), t));
      }
    }
    timers.push(setTimeout(() => setPlaying(null), momentLength(moment)));
    return () => timers.forEach(clearTimeout);
  }, [key, run]);

  const play = useCallback((next: MomentKey): boolean => {
    if (!latest.current.enabled) return false;
    due.current = null; upNext.current = null; preload(next, latest.current.mascot);
    last.current = next; setPlaying({ key: next, frame: 0, run: ++runs.current });
    return true;
  }, []);

  const moment = playing ? MOMENTS[playing.key] : null;
  const pose: MomentPose | null = moment && playing ? moment.frames[playing.frame]?.pose ?? null : null;
  return { key, pose, frame: playing?.frame ?? 0, swimming: key === "swim", line: moment?.line ?? null, play };
}
