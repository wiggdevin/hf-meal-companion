"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { movementMedia } from "@/lib/training/movement-clips";
import { movementGuideFor } from "@/lib/training/movement-guide";
import { guideSummary, type DayGuide } from "@/lib/training/program-library";
import type { TrainingSet } from "@/lib/training/schema";

export type StageStep = { name: string; state: "done" | "active" | "idle" };
const lessMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The filmed movement, looping and silent. The photo stays underneath, so a blocked or missing video still teaches. */
function Demo({ exercise, dimmed }: { exercise: string; dimmed: boolean }) {
  const media = movementMedia(exercise);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [broken, setBroken] = useState(false);
  const play = () => { const v = video.current; if (v) { v.muted = true; void v.play()?.catch(() => setPlaying(false)); } };
  useEffect(() => { if (!lessMotion()) play(); }, []);
  if (!media) return null;
  return <div className="lift-demo" data-dimmed={dimmed || undefined}>
    {/* eslint-disable-next-line @next/next/no-img-element -- small local file the service worker keeps for offline use */}
    <img src={media.poster} alt={`${exercise} movement illustration`} decoding="async" />
    {media.clip && !broken && <video ref={video} src={media.clip} muted loop playsInline preload="auto" aria-hidden="true" tabIndex={-1}
      onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setBroken(true)} />}
    {media.clip && !broken && !dimmed && <button type="button" className="lift-demo-toggle"
      aria-label={playing ? "Pause the demo" : "Play the demo"}
      onClick={() => { if (playing) video.current?.pause(); else play(); }}><span data-playing={playing || undefined} aria-hidden="true" /></button>}
  </div>;
}
/** What to do now, shown and said once: the movement, which set, its target, and one thing to think about. */
export default function MovementStage({ exercise, setNumber, side, guide, steps, past = false, resting, children }: {
  exercise: string; setNumber: number; side?: TrainingSet["side"]; guide?: DayGuide; steps: readonly StageStep[]; past?: boolean; resting: boolean; children?: ReactNode;
}) {
  const info = movementGuideFor(exercise);
  const total = guide?.mode === "lift" ? guide.sets : null;
  const of = `${total !== null && setNumber <= total ? `${setNumber} of ${total}` : setNumber}${side ? `, ${side}` : ""}`;
  return <section className="lift-stage" aria-label="Current exercise">
    <Demo key={exercise} exercise={exercise} dimmed={resting} />
    <div className="lift-stage-top">
      {steps.length > 0 && <div className="step-bar" role="progressbar" aria-label="Workout progress"
        aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={steps.filter((s) => s.state === "done").length}>
        {steps.map((s) => <span key={s.name} data-state={s.state} />)}</div>}
      <div className="flex flex-wrap gap-1.5">
        <span className="glass-pill glass-pill-compact">{total !== null && past ? `All ${total} sets done` : `${resting ? "Next: set" : "Set"} ${of}`}</span>
        {!resting && guide && <span className="glass-pill glass-pill-compact">{guideSummary(guide)}</span>}</div>
      {resting && <p className="lift-stage-next m-0">{exercise}</p>}</div>
    {children}
    {!resting && <div className="lift-stage-words">
      <p className="lift-stage-meta m-0">{[info.equipmentLabel, info.side === "each" ? "Each side" : ""].filter(Boolean).join(" · ")}</p>
      <h2 className="lift-stage-title m-0">{exercise}</h2>
      <p className="lift-stage-cue m-0">{info.cues[(setNumber - 1) % info.cues.length]}</p></div>}
  </section>;
}
