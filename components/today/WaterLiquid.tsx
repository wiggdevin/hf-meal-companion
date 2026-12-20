"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { liquidPath, sloshEnergy, smoothToward, type Wave } from "@/lib/today/water-liquid";
import { runFrames } from "@/components/today/frame-loop";
import { subscribeTilt } from "@/components/today/useWaterTilt";
import styles from "@/components/today/WaterLiquid.module.css";

const BUBBLES = [{ x: 0.16, r: 2.2, speed: 20, offset: 0.1 }, { x: 0.38, r: 1.5, speed: 29, offset: 0.55 },
  { x: 0.57, r: 2.6, speed: 16, offset: 0.3 }, { x: 0.74, r: 1.3, speed: 25, offset: 0.8 },
  { x: 0.88, r: 1.8, speed: 21, offset: 0.62 }];
const STIFFNESS = 110, DAMPING = 11.5, DEFAULT_SIZE = { w: 200, h: 160 };
const backWave = (w: number, t: number, e: number): Wave => ({ amplitude: (1.8 + 3.2 * e) * 0.8, wavelength: w * 0.92, phase: t * 1.5 + 1.2 });
const frontWave = (w: number, t: number, e: number): Wave => ({ amplitude: 1.8 + 3.2 * e, wavelength: w * 0.6, phase: -t * 2.2 });

/** Dual-wave SVG liquid fill driven by spring physics, bubbles, and device tilt. */
export default function WaterLiquid({ level, tilt, animate }: { level: number; tilt: RefObject<number>; animate: boolean }) {
  const gradient = `water-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const svg = useRef<SVGSVGElement>(null), back = useRef<SVGPathElement>(null), front = useRef<SVGPathElement>(null);
  const bubbles = useRef<(SVGCircleElement | null)[]>([]), wake = useRef<() => void>(() => {});
  const sim = useRef({ y: level, v: 0, target: level, changedAt: -Infinity, size: DEFAULT_SIZE });
  const [initial] = useState(() => {
    const { w, h } = DEFAULT_SIZE, y = h * (1 - level);
    return { back: liquidPath(w, h, y - 2, 0, backWave(w, 0, 0)), front: liquidPath(w, h, y, 0, frontWave(w, 0, 0)) };
  });

  useEffect(() => {
    const el = svg.current; if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (width <= 0 || height <= 0) return;
      sim.current.size = { w: width, h: height }; wake.current();
      el.setAttribute("viewBox", `0 0 ${width.toFixed(1)} ${height.toFixed(1)}`);
    });
    obs.observe(el); return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const s = sim.current;
    if (s.target !== level) { s.target = level; s.changedAt = typeof performance !== "undefined" ? performance.now() : 0; wake.current(); }
    if (animate) return;
    s.y = level; s.v = 0;
    const { w, h } = s.size, y = h * (1 - level), flat = { amplitude: 0, wavelength: w, phase: 0 };
    back.current?.setAttribute("d", liquidPath(w, h, y - 2, 0, flat));
    front.current?.setAttribute("d", liquidPath(w, h, y, 0, flat));
    bubbles.current.forEach((b) => b?.setAttribute("opacity", "0"));
  }, [level, animate]);

  useEffect(() => {
    if (!animate || typeof requestAnimationFrame === "undefined") return;
    const s = sim.current; let last = performance.now(), t = 0, lean = 0, quiet = 0;
    const loop = runFrames((now) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now; t += dt;
      s.v += (STIFFNESS * (s.target - s.y) - DAMPING * s.v) * dt; s.y += s.v * dt;
      const age = (now - s.changedAt) / 1000, energy = sloshEnergy(age);
      lean = smoothToward(lean, tilt.current ?? 0, dt, 4);
      const rock = energy > 0.001 ? 6 * energy * Math.sin(age * 8) : 0;
      const { w, h } = s.size, y = h * (1 - s.y), depth = h - y;
      back.current?.setAttribute("d", liquidPath(w, h, y - 2, lean + rock * 0.7, backWave(w, t, energy)));
      front.current?.setAttribute("d", liquidPath(w, h, y, lean + rock, frontWave(w, t, energy)));
      BUBBLES.forEach((b, i) => {
        const el = bubbles.current[i]; if (!el) return;
        const travel = Math.max(1, depth - 6), risen = (t * b.speed + b.offset * travel) % travel;
        el.setAttribute("cx", (b.x * w + Math.sin(t * 2 + i) * 2).toFixed(1));
        el.setAttribute("cy", (h - 2 - risen).toFixed(1));
        el.setAttribute("opacity", depth < 16 ? "0" : (0.6 * (1 - risen / travel)).toFixed(2));
      });
      const calm = energy <= 0.001 && Math.abs(s.target - s.y) < 0.002 && Math.abs(s.v) < 0.01 && Math.abs(lean - (tilt.current ?? 0)) < 0.05;
      if ((quiet = calm ? quiet + dt : 0) < 3) return true;
      bubbles.current.forEach((el) => el?.setAttribute("opacity", "0")); return false;
    });
    wake.current = () => { quiet = 0; loop.wake(); };
    const unsub = subscribeTilt(() => wake.current());
    return () => { unsub(); wake.current = () => {}; loop.stop(); };
  }, [animate, tilt]);

  return <svg ref={svg} aria-hidden="true" className={styles.liquid} viewBox={`0 0 ${DEFAULT_SIZE.w} ${DEFAULT_SIZE.h}`}
    preserveAspectRatio="none" focusable="false">
    <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" className={styles.stopTop} /><stop offset="1" className={styles.stopBottom} />
    </linearGradient></defs>
    <path ref={back} className={styles.waveBack} d={initial.back} />
    <path ref={front} className={styles.waveFront} d={initial.front} fill={`url(#${gradient})`} />
    {BUBBLES.map((b, i) => <circle key={i} ref={(el) => { bubbles.current[i] = el; }} className={styles.bubble}
      r={b.r} cx={b.x * DEFAULT_SIZE.w} cy={DEFAULT_SIZE.h} opacity={0} />)}
  </svg>;
}
