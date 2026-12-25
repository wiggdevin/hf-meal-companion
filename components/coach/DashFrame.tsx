"use client";
import { useRef, useState, type ReactNode } from "react";
import { PageSheetHost } from "@/components/Sheet";
import { useVisualViewport } from "@/lib/coach/use-visual-viewport";
import styles from "./Dash.module.css";

/** The whole screen for Dash. It follows the keyboard, and every sheet opened inside it is a page of its own, not a pop-up. */
export default function DashFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null), [host, setHost] = useState<HTMLElement | null>(null);
  const keyboard = useVisualViewport(frame);
  return <div ref={frame} className={`${styles.frame} ground`} data-testid="dash-frame" data-keyboard={keyboard ? "open" : undefined}>
    <PageSheetHost host={host}>{children}</PageSheetHost>
    <div ref={setHost} data-dash-pages="" />
  </div>;
}
