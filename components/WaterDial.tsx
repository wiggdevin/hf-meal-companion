"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createWaterPress, guardSelection, MAX_CUPS } from "@/lib/today/water-gesture";
import { formatWater, formatWaterOf, stepPhrase, type WaterUnit } from "@/lib/water-units";

const buzz = () => { if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(8); };

function Slider({ cups, goal, unit }: { cups: number; goal: number; unit: WaterUnit }) {
  const pct = Math.min(100, Math.round((cups / Math.max(goal, cups, 1)) * 100));
  return (
    <div role="status" aria-live="polite" className="pill pointer-events-none absolute left-1/2 z-30 -translate-x-1/2" style={{ top: -58, width: 148 }}>
      <div className="pill-in flex flex-col items-center gap-1.5 px-4 py-2">
        <span className="tabular-nums text-caption font-normal leading-none">
          {formatWater(cups, unit)}{goal > 0 && <span className="font-normal text-muted"> of {formatWater(goal, unit)}</span>}
        </span>
        <span className="relative block h-1.5 w-full overflow-hidden rounded-full" style={{ background: "rgba(0,0,0,0.05)" }}>
          <span className="absolute inset-y-0 left-0 rounded-full"
            style={{ width: `${pct}%`, background: "linear-gradient(90deg, var(--color-gauge-water), var(--color-gauge-water-end))", transition: "width 120ms ease" }} />
        </span>
        <span className="text-tiny font-normal leading-none text-muted">drag left or right</span>
      </div>
    </div>
  );
}

export default function WaterDial({ cups, goal, unit = "cups", onAddCup, onSetCups, children }: {
  cups: number; goal: number; unit?: WaterUnit; onAddCup: () => void; onSetCups: (cups: number) => void; children: ReactNode;
}) {
  const [slider, setSlider] = useState<number | null>(null);
  const [rig] = useState(() => {
    const latest = { cups, onAddCup, onSetCups };
    let release: (() => void) | null = null;
    const closeSlider = () => { release?.(); release = null; setSlider(null); };
    const press = createWaterPress({
      onTap: () => latest.onAddCup(),
      onHoldStart: (start) => { release = guardSelection(document); setSlider(start); buzz(); },
      onAdjust: (next) => { setSlider(next); buzz(); },
      onCommit: (next) => { closeSlider(); if (next !== null) latest.onSetCups(next); },
      onCancel: closeSlider,
    });
    return { press, cups: () => latest.cups, update: (n: typeof latest) => Object.assign(latest, n), dispose: () => press.cancel() };
  });
  useEffect(() => { rig.update({ cups, onAddCup, onSetCups }); });
  useEffect(() => () => rig.dispose(), [rig]);

  const label = `Water: ${goal > 0 ? formatWaterOf(cups, goal, unit) : formatWater(cups, unit)}. Tap adds ${stepPhrase(unit)}, hold to adjust`;
  return (
    <div className="relative flex shrink-0 flex-col items-center">
      {slider !== null && <Slider cups={slider} goal={goal} unit={unit} />}
      <button type="button" aria-label={label}
        className="tap flex flex-col items-center rounded-[16px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-gauge-water)]"
        style={{ touchAction: "pan-y", WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" }}
        onPointerDown={(e) => { if (e.button !== 0 && e.pointerType === "mouse") return; e.currentTarget.setPointerCapture?.(e.pointerId); rig.press.down(e.clientX, rig.cups()); }}
        onPointerMove={(e) => rig.press.move(e.clientX, goal)}
        onPointerUp={() => rig.press.up()} onPointerCancel={() => rig.press.cancel()}
        onLostPointerCapture={() => { if (rig.press.phase !== "idle") rig.press.cancel(); }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); onSetCups(Math.min(MAX_CUPS, cups + 1)); }
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") { e.preventDefault(); onSetCups(Math.max(0, cups - 1)); }
        }}>{children}</button>
    </div>
  );
}
