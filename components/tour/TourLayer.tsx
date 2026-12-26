"use client";

import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, MotionConfig } from "motion/react";
import type { TourCloseReason } from "@/components/tour/AppTour";
import { useMascot } from "@/components/today/island/well-pet";
import { useCompanionShown } from "@/lib/today/companion-visibility";
import { COMPANION_UI_ENABLED } from "@/lib/today/companion-ui";

/** Loaded when it opens: most visits never do. When it does not load, the boundary closes it. */
const load = () => lazy(() => import("@/components/tour/AppTour"));
/** `lazy` keeps a failed load for good, so after an error the next opening gets a new one. */
let AppTour = load();

class TourBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.warn("[tour] overview skipped", error); this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Beside the overview in its `Suspense`, so this runs when the overview is on the screen. */
function OnShown({ onShown }: { onShown?: () => void }) {
  const ref = useRef(onShown);
  useEffect(() => { ref.current?.(); }, []);
  return null;
}

export type TourOpening = { origin: DOMRect | null; returnFocusTo: HTMLElement | null; seq: number };

export default function TourLayer({ opening, onShown, onClose }: {
  opening: TourOpening | null; onShown?: () => void; onClose: (reason: TourCloseReason | "error") => void;
}) {
  const mascot = useMascot();
  const guide = useCompanionShown(mascot) && COMPANION_UI_ENABLED;
  if (typeof document === "undefined") return null;
  return createPortal(<MotionConfig reducedMotion="user"><AnimatePresence>
    {opening && <TourBoundary key={opening.seq} onError={() => { AppTour = load(); onClose("error"); }}>
      <Suspense fallback={null}>
        <AppTour origin={opening.origin} returnFocusTo={opening.returnFocusTo} mascot={mascot} guide={guide} onClose={onClose} />
        <OnShown onShown={onShown} />
      </Suspense>
    </TourBoundary>}
  </AnimatePresence></MotionConfig>, document.body);
}
