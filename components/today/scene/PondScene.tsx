"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotionConfig, useTransform } from "motion/react";
import PondWater, { type KeyRow, type PondApi } from "@/components/today/scene/PondWater";
import { BANDS, BOX, CLOUDS, KEY, LURE, RAINBOW, SPRITE, bandPath, bandShare, castFlight, linePath, rainbowHit, rodTip,
  type Band } from "@/components/today/scene/scene-geometry";
import { initialSulk, nextChange, poke, pose as poseOf, sulkLine, type Pose } from "@/components/today/scene/sulk";
import { MASCOTS, named, sceneArt } from "@/components/today/island/mascots";
import { useMascot } from "@/components/today/island/well-pet";
import { requestTiltPermission, useWaterTilt } from "@/components/today/useWaterTilt";
import { PEBBLE, SWIM_PATH, usePondMoments } from "@/components/today/scene/usePondMoments";
import { MOMENTS, type MomentKey, type MomentPose } from "@/components/today/scene/moments";
import { balance, type PanelData } from "@/components/today/LiveWidgetPanels";
import { MACRO_SPEC, formatMacro } from "@/components/nutrition/spec";
import { balanceBound, boundWords } from "@/lib/nutrition-display";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";
import type { PetState } from "@/lib/today/pet-mood";
import styles from "@/components/today/scene/PondScene.module.css";

type Sprite = Pose | "cast" | "catch" | "doze" | MomentPose;
type Catch = "fish" | "tip" | "token";
const BAND_CLASS: Record<Band, string> = {
  kcal: styles.bandKcal, protein: styles.bandProtein, carbs: styles.bandCarbs, fat: styles.bandFat,
};
const SPRITES: Sprite[] = ["fishing", "cast", "catch", "sulk", "lookback", "annoyed", "doze", "rockthrow-windup",
  "rockthrow-release", "dance-1", "dance-2", "workout-lift", "workout-flex", "tummy-round", "tummy-suck", "stick-1", "stick-2"];
const CATCH_ART: Record<Catch, { src: string; label: string }> = {
  fish: { src: "/pet/scene/catch-fish.webp", label: "Sprout caught a little fish and lets it go." },
  tip: { src: "/pet/scene/catch-tip.webp", label: "Sprout fished up a note." },
  token: { src: "/pet/scene/catch-token.webp", label: "Sprout fished up a gold leaf: a goal reached today." },
};
const pct = (v: number, of: number) => `${(v / of) * 100}%`;
const place = (x: number, y: number, w: number) => ({ left: pct(x, BOX.w), top: pct(y, BOX.h), width: pct(w, BOX.w) });
const keyRows = (data: PanelData, bands: readonly Band[]): KeyRow[] => bands.map((band) => {
  const { amount, over } = balance(band, data), bound = boundWords(balanceBound(data.partial, over));
  const value = `${bound ? `${bound === "at most" ? "up to" : bound} ` : ""}${formatMacro(amount)}`;
  return { band, value: over ? `${value} over` : value, label: band === "kcal" ? "kcal" : `g ${MACRO_SPEC[band].abbr}` };
});

/** Companion pond scene: rainbow macro arcs, drifting clouds, WebGL water, fishing sprite, and poke reactions. */
export default function PondScene({ data, pet, paused = false, cheer = 0, bands = BANDS, demo }: {
  data: PanelData; pet: PetState; paused?: boolean; demo?: MomentKey; bands?: readonly Band[]; cheer?: number;
}) {
  const reduce = useReducedMotionConfig() ?? false, mascot = useMascot();
  const box = useRef<HTMLDivElement | null>(null), water = useRef<PondApi | null>(null);
  const [onScreen, setOnScreen] = useState(true), [keyOpen, setKeyOpen] = useState(false);
  const live = !reduce && onScreen && !paused, tilt = useWaterTilt(live);
  const [now, setNow] = useState(() => Date.now()), [sulk, setSulk] = useState(initialSulk);
  const [action, setAction] = useState<"rest" | "cast" | "catch">("rest");
  const [caught, setCaught] = useState<Catch | null>(null), [said, setSaid] = useState<string | null>(null);
  const lx = useMotionValue<number>(LURE.x), ly = useMotionValue<number>(LURE.y), slack = useMotionValue(1);

  const shares = useMemo(() => Object.fromEntries(BANDS.map((b) => [b, bandShare(data.consumed[b], data.targets[b])])) as
    Record<Band, number>, [data.consumed, data.targets]);
  const rows = useMemo(() => keyRows(data, bands), [data, bands]);
  const hit = useMemo(() => rainbowHit(bands.length), [bands.length]);
  const sleepy = pet.mood === "sleepy", current = poseOf(sulk, now);
  const moments = usePondMoments({
    mascot, enabled: live && current === "fishing" && action === "rest" && !caught && !sleepy && !keyOpen,
    splash: (x, y, s) => water.current?.splash(x, y, s),
  });
  const sprite: Sprite = current !== "fishing" ? current
    : moments.pose ?? (action !== "rest" ? action : sleepy ? "doze" : "fishing");
  const playMoment = moments.play;
  useEffect(() => {
    if (!demo || !live) return;
    const first = setTimeout(() => playMoment(demo), 1200), again = setInterval(() => playMoment(demo), 8000);
    return () => { clearTimeout(first); clearInterval(again); };
  }, [demo, live, playMoment]);

  const spinning = !reduce && moments.key !== null && MOMENTS[moments.key].spin === true;
  const holdsRod = !moments.key && (sprite === "fishing" || sprite === "cast" || sprite === "catch" || sprite === "doze");
  const tip = rodTip(sprite === "cast" || sprite === "catch" ? sprite : "fishing");
  const line = useTransform([lx, ly, slack], ([x, y, s]) => linePath(tip, { x: x as number, y: y as number }, s as number));

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    obs.observe(el); return () => obs.disconnect();
  }, []);
  useEffect(() => { setNow(Date.now()); setSaid(null); }, [pet.mood]);
  useEffect(() => {
    const at = nextChange(sulk, now);
    if (at === null || paused) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, at - Date.now()) + 20); return () => clearTimeout(t);
  }, [sulk, now, paused]);
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(null), 2400); return () => clearTimeout(t); }, [said]);

  const run = useRef(0), motions = useRef<{ stop: () => void }[]>([]);
  const halt = useCallback(() => { run.current += 1; for (const m of motions.current) m.stop(); motions.current = []; }, []);
  const track = useCallback(<T extends { stop: () => void }>(m: T): T => { motions.current.push(m); return m; }, []);
  const moveTo = useCallback((x: number, y: number, tr: (typeof SPRINGS)[keyof typeof SPRINGS]) =>
    Promise.all([track(animate(lx, x, tr)), track(animate(ly, y, tr))]), [track, lx, ly]);
  useEffect(() => () => halt(), [halt]);
  useEffect(() => {
    if (live && !sleepy) return;
    halt(); setAction("rest"); setCaught(null); lx.set(LURE.x); ly.set(LURE.y); slack.set(1);
  }, [live, sleepy, halt, lx, ly, slack]);

  const cast = useCallback(async () => {
    if (!live) return;
    halt(); const mine = run.current; setAction("cast");
    const wind = rodTip("cast"), from = rodTip("fishing");
    await moveTo(wind.x, wind.y, SPRINGS.snappy); if (mine !== run.current) return;
    setAction("rest");
    await track(animate(0, 1, { ...SPRINGS.smooth, onUpdate: (p: number) => {
      const at = castFlight(from, LURE, p); lx.set(at.x); ly.set(at.y);
    } }));
    if (mine !== run.current) return;
    lx.set(LURE.x); ly.set(LURE.y); slack.set(1.8); water.current?.splash(LURE.x, LURE.y, 70);
    track(animate(slack, 1, SPRINGS.gentle));
  }, [live, halt, moveTo, track, lx, ly, slack]);

  const land = useCallback(async (what: Catch) => {
    if (sleepy) return;
    if (!live) { setCaught(what); return; }
    halt(); const mine = run.current; setAction("catch");
    const up = rodTip("catch"); water.current?.splash(LURE.x, LURE.y, 90);
    await moveTo(up.x, up.y + 18, SPRINGS.bouncy);
    if (mine === run.current) setCaught(what);
  }, [live, sleepy, halt, moveTo]);

  useEffect(() => {
    if (!live || !holdsRod || sleepy) return;
    let castT = setTimeout(function next() { void cast(); castT = setTimeout(next, 28_000 + Math.random() * 16_000); }, 2500);
    const fishT = setInterval(() => { if (Math.random() < 0.25) void land("fish"); }, 90_000);
    return () => { clearTimeout(castT); clearInterval(fishT); };
  }, [live, holdsRod, sleepy, cast, land]);

  const lastCheer = useRef(cheer), full = bands.filter((b) => shares[b] >= 1).length, lastFull = useRef(full);
  useEffect(() => {
    const grew = cheer > lastCheer.current, reached = full > lastFull.current;
    lastCheer.current = cheer; lastFull.current = full;
    if (reached) void land("token"); else if (grew) void land("fish");
  }, [cheer, full, land]);
  useEffect(() => {
    if (!caught) return;
    const t = setTimeout(() => { setCaught(null); setAction("rest"); void cast(); }, caught === "fish" ? 2200 : 3600);
    return () => clearTimeout(t);
  }, [caught, cast]);

  const lastPoke = useRef(0);
  const onPoke = () => {
    requestTiltPermission();
    const at = Date.now(), double = at - lastPoke.current < 350 && current === "fishing";
    lastPoke.current = at;
    if (double && moments.play("tummy")) { setSaid(MOMENTS.tummy.line); return; }
    const res = poke(sulk, at); setSulk(res.state); setNow(at);
    setSaid(res.reaction === "greet" ? "Sprout waves without letting go of the rod." : null);
  };
  const sulkText = sulkLine(sulk, now);
  const spoken = named(sulkText ?? said ?? pet.line, mascot), shownLine = named(sulkText ?? said ?? moments.line ?? pet.line, mascot);
  const [mounted, setMounted] = useState<Sprite[]>([sprite]);
  useEffect(() => { setMounted((m) => (m[m.length - 1] === sprite ? m : [m[m.length - 1], sprite])); }, [sprite]);

  return <div ref={box} className={styles.scene} data-night={sleepy || undefined} data-still={!live || undefined}
    onPointerDown={requestTiltPermission}>
    <Image src="/pet/scene/pond-sky.webp" alt="" fill sizes="420px" priority={false} className={styles.backdrop} draggable={false} />
    <svg aria-hidden="true" className={styles.layer} viewBox="0 0 350 420">
      {bands.map((band, i) => {
        const d = bandPath(RAINBOW.radii[i]), s = shares[band];
        return <g key={band} className={BAND_CLASS[band]} data-band={band}>
          <path d={d} className={styles.track} strokeWidth={RAINBOW.band} fill="none" />
          <motion.path d={d} className={styles.band} strokeWidth={RAINBOW.band} fill="none" strokeLinecap="round"
            initial={false} animate={{ pathLength: s > 0 ? s : 0.0001, opacity: s > 0 ? 1 : 0 }}
            transition={reduce ? INSTANT : SPRINGS.smooth} />
        </g>;
      })}
    </svg>
    {CLOUDS.map((c) => <span key={c.src} aria-hidden="true" className={styles.cloud} data-still={!live || undefined}
      style={{ ...place(c.x, c.y, c.w), ["--drift" as string]: `${c.drift}px`, ["--period" as string]: `${c.period}s` }}>
      <Image src={c.src} alt="" width={180} height={124} sizes="90px" draggable={false} />
    </span>)}
    <PondWater shares={shares} bands={bands} keyRows={keyOpen ? rows : null} animate={live} tilt={tilt} controlRef={water} />
    <button type="button" className={`tap ${styles.rainbowHit}`} aria-expanded={keyOpen}
      aria-label={keyOpen ? "Hide what remains" : "Show what remains today"}
      style={{ left: pct(hit.left, BOX.w), top: pct(hit.top, BOX.h), width: pct(hit.w, BOX.w), height: pct(hit.h, BOX.h), clipPath: hit.clip }}
      onClick={(e) => { e.stopPropagation(); setKeyOpen((open) => !open); }} />
    <span aria-hidden="true" className={styles.sprite} style={place(SPRITE.x, SPRITE.y, SPRITE.w)}>
      <Image src="/pet/scene/rock.webp" alt="" fill sizes="330px" className={styles.art} draggable={false} />
      {SPRITES.filter((n) => n === sprite || mounted.includes(n)).map((n) => (
        <motion.span key={n} className={styles.pose} data-on={(n === sprite && !moments.swimming) || undefined}
          style={{ transformOrigin: "44% 72%" }}
          animate={spinning && n === sprite ? { scaleX: [1, -1, 1, -1, 1], y: ["0%", "-3%", "0%", "-3%", "0%"] } : { scaleX: 1, y: "0%" }}
          transition={spinning && n === sprite ? { duration: 1.5, ease: "easeInOut" } : INSTANT}>
          <Image src={sceneArt(mascot, n)} alt="" fill sizes="330px" className={styles.art} draggable={false} />
        </motion.span>
      ))}
      {sprite === "lookback" && !reduce && <span className={styles.tears}><span className={styles.tear} /><span className={styles.tear} /></span>}
    </span>
    <svg aria-hidden="true" className={`${styles.layer} ${styles.tackle}`} viewBox="0 0 350 420">
      <AnimatePresence>{holdsRod && <motion.g key="tackle" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        exit={{ opacity: 0 }} transition={reduce ? INSTANT : FADES.base}>
        <motion.path d={line} className={styles.line} fill="none" /><motion.circle cx={lx} cy={ly} r={2.6} className={styles.lure} />
      </motion.g>}</AnimatePresence>
    </svg>
    <AnimatePresence>
      {moments.key === "pebble" && moments.frame === 1 && !reduce && <motion.span key="pebble" aria-hidden="true" className={styles.pebble}
        initial={{ left: pct(PEBBLE.from.x, BOX.w), top: pct(PEBBLE.from.y, BOX.h), scale: 1 }}
        animate={{ left: [pct(PEBBLE.from.x, BOX.w), pct((PEBBLE.from.x + PEBBLE.to.x) / 2 + 20, BOX.w), pct(PEBBLE.to.x, BOX.w)],
          top: [pct(PEBBLE.from.y, BOX.h), pct(PEBBLE.from.y - 60, BOX.h), pct(PEBBLE.to.y, BOX.h)], scale: [1, 0.9, 0.6] }}
        exit={{ opacity: 0 }} transition={{ duration: 0.52, ease: "easeIn" }} />}
      {moments.swimming && <motion.span key="swim" aria-hidden="true" className={styles.swim}
        initial={{ opacity: 0, left: pct(SWIM_PATH[0].x, BOX.w), top: pct(SWIM_PATH[0].y, BOX.h), scaleX: 1 }}
        animate={reduce ? { opacity: 1 } : { opacity: [0, 1, 1, 1, 0], left: SWIM_PATH.map((p) => pct(p.x, BOX.w)),
          top: SWIM_PATH.map((p) => pct(p.y, BOX.h)), scaleX: [1, 1, -1], y: [0, -3, 0, -3, 0] }}
        exit={{ opacity: 0 }} transition={{ duration: 4.6, ease: "easeInOut" }}>
        <Image src={sceneArt(mascot, "swim")} alt="" width={180} height={154} sizes="90px" draggable={false} />
      </motion.span>}
    </AnimatePresence>
    <button type="button" className={`tap ${styles.pokeHit}`} aria-label={`${MASCOTS[mascot].name}. Poke`}
      style={{ ...place(26, 112, 140), height: pct(208, BOX.h) }} onClick={(e) => { e.stopPropagation(); onPoke(); }} />
    <AnimatePresence>
      {caught && <motion.span key={caught} className={styles.catch} role="img" aria-label={named(CATCH_ART[caught].label, mascot)}
        style={place(rodTip("catch").x - 26, rodTip("catch").y + 10, 52)}
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.4, y: 30, rotate: -20 }}
        animate={{ opacity: 1, scale: 1, y: 0, rotate: [0, 12, -8, 0] }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6, y: 60 }} transition={reduce ? INSTANT : SPRINGS.bouncy}>
        <Image src={CATCH_ART[caught].src} alt="" width={104} height={104} sizes="52px" draggable={false} />
      </motion.span>}
      {keyOpen && <motion.div key="key" role="group" aria-label="Remaining today" className={`matte ${styles.key}`}
        style={place(KEY.x, KEY.y, KEY.w)}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, filter: "blur(4px)" }}
        animate={{ opacity: 1, y: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: 12, filter: "blur(4px)" }} transition={reduce ? INSTANT : SPRINGS.smooth}>
        <span className={styles.keyTitle}>remaining</span>
        {rows.map((r) => <span key={r.band} className={styles.keyRow} data-band={r.band}>
          <span aria-hidden="true" className={styles.keyDot} />
          <span className={styles.keyValue}>{r.value}</span>
          <span className={styles.keyLabel}>{r.label}</span>
        </span>)}
      </motion.div>}
    </AnimatePresence>
    <p className={styles.caption} aria-hidden="true">{shownLine}</p>
    <p className="sr-only" aria-live="polite">{spoken}</p>
  </div>;
}
