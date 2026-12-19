"use client";
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { BUBBLE, DOCK_BOTTOM_OFFSET, TRAY_OPEN } from "@/components/dock/dock-motion";
import { useVisualViewport } from "@/lib/coach/use-visual-viewport";
export const RESTING_CLEARANCE = `calc(var(--safe-bottom) + max(${TRAY_OPEN}px, var(--dock-height, 0px)) + ${DOCK_BOTTOM_OFFSET + 12}px)`;
export const KEYBOARD_CLEARANCE = `calc(var(--safe-bottom) + var(--dock-height, ${BUBBLE}px) + ${DOCK_BOTTOM_OFFSET + 8}px)`;
export default function CoachFrame({ header, transcript, composer, fill = "viewport" }: {
  header?: ReactNode; transcript: ReactNode; composer: ReactNode; fill?: "viewport" | "parent";
}) {
  const shell = useRef<HTMLDivElement>(null), isKeyboardOpen = useVisualViewport(shell), page = fill === "viewport";
  useEffect(() => {
    if (!page) return;
    document.body.dataset.coachKeyboard = isKeyboardOpen ? "open" : "closed";
    return () => { delete document.body.dataset.coachKeyboard; };
  }, [isKeyboardOpen, page]);
  const style: CSSProperties = page ? {
    position: "fixed", top: 0, left: 0, right: 0, maxWidth: 390, marginInline: "auto",
    height: "var(--visual-viewport-height, 100dvh)", overflow: "hidden", display: "flex", flexDirection: "column",
    paddingBottom: isKeyboardOpen ? KEYBOARD_CLEARANCE : RESTING_CLEARANCE,
    transform: "translateY(var(--visual-viewport-offset-top, 0px))",
  } : { height: "100%", overflow: "hidden", display: "flex", flexDirection: "column" };
  return <div ref={shell} data-testid="coach-shell" data-fill={fill} style={style}>
    {header != null && header !== false && <header className="shrink-0">{header}</header>}{transcript}
    <div className="shrink-0">{composer}</div>
  </div>;
}
