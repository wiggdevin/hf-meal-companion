"use client";

import { CaptureGlyph } from "@/components/CaptureGlyph";
import { SHORT_CAPTURE_LABELS, type CaptureAction } from "@/lib/capture-client";
import type { CaptureMethod } from "@/lib/capture/flags";

const ROW_BUTTON = "pill flex-1 text-graphite";
const ROW_INNER = "pill-in flex min-h-11 flex-col items-center justify-center gap-0.5 px-1 py-2";
const LABEL = "w-full text-center text-tiny font-normal leading-[1.15] text-graphite";

export type CaptureRowProps = {
  actions: CaptureAction[]; onCapture: (method: CaptureMethod) => void; scan?: () => void;
};

export const closeThenCapture = (close: () => void, capture: (method: CaptureMethod) => void) =>
  (method: CaptureMethod) => { close(); capture(method); };

export default function CaptureRow({ actions, onCapture, scan }: CaptureRowProps) {
  if (!actions.length && !scan) return null;
  return (
    <div className="flex gap-2">
      {actions.map((action) => (
        <button key={action.method} type="button" onClick={() => onCapture(action.method)}
          aria-label={action.label} className={ROW_BUTTON}>
          <span className={ROW_INNER}>
            <CaptureGlyph method={action.method === "text" ? "voice" : action.method} size={16} />
            <span className={LABEL}>{SHORT_CAPTURE_LABELS[action.method]}</span>
          </span>
        </button>
      ))}
      {scan && (
        <button type="button" onClick={scan} className={ROW_BUTTON}>
          <span className={ROW_INNER}>
            <CaptureGlyph method="label" size={16} />
            <span className={LABEL}>Scan</span>
          </span>
        </button>
      )}
    </div>
  );
}
