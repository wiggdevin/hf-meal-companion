"use client";

import { Component, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, MotionConfig } from "motion/react";
import AppTour, { type TourCloseReason } from "@/components/tour/AppTour";
import { useMascot } from "@/components/today/island/well-pet";
import { useCompanionShown } from "@/lib/today/companion-visibility";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";

class TourBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.warn("[tour] overview skipped", error); this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

export type TourOpening = { origin: DOMRect | null; returnFocusTo: HTMLElement | null; seq: number };

export default function TourLayer({ opening, onClose }: {
  opening: TourOpening | null; onClose: (reason: TourCloseReason | "error") => void;
}) {
  const mascot = useMascot();
  const guide = useCompanionShown(mascot) && COMPANION_UI_ENABLED;
  if (typeof document === "undefined") return null;
  return createPortal(<MotionConfig reducedMotion="user"><AnimatePresence>
    {opening && <TourBoundary key={opening.seq} onError={() => onClose("error")}>
      <AppTour origin={opening.origin} returnFocusTo={opening.returnFocusTo} mascot={mascot} guide={guide} onClose={onClose} />
    </TourBoundary>}
  </AnimatePresence></MotionConfig>, document.body);
}
