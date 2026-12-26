"use client";

import { APP_NAME } from "@/lib/brand";
import { useRef, useState } from "react";
import ActionRow from "@/components/settings/ActionRow";
import OnPage from "@/components/settings/OnPage";
import TourLayer, { type TourOpening } from "@/components/tour/TourLayer";

export default function HowItWorksCard() {
  const [opening, setOpening] = useState<TourOpening | null>(null);
  const button = useRef<HTMLButtonElement>(null), seq = useRef(0);
  return <>
    <ActionRow ref={button} label={`How ${APP_NAME} works`} aria-haspopup="dialog" onClick={() =>
      setOpening({ origin: button.current?.getBoundingClientRect() ?? null, returnFocusTo: button.current, seq: ++seq.current })} />
    <OnPage><TourLayer opening={opening} onClose={() => setOpening(null)} /></OnPage>
  </>;
}
