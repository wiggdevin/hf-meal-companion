"use client";
import { useRef, useState } from "react";
import { APP_NAME } from "@/lib/brand";
import Button from "@/components/ui/Button";
import TourDemo from "@/components/tour/TourDemos";
import TourLayer, { type TourOpening } from "@/components/tour/TourLayer";
import { TOUR_STEPS } from "@/components/tour/tour-steps";
import { GalleryBlock, GalleryMain } from "@/app/design/gallery-ui";
export default function TourGallery() {
  const [opening, setOpening] = useState<TourOpening | null>(null);
  const seq = useRef(0);
  const open = (t: HTMLElement | null) => setOpening({ origin: t?.getBoundingClientRect() ?? null, returnFocusTo: t, seq: ++seq.current });
  return <GalleryMain title={`How ${APP_NAME} works`}>
    <Button variant="primary" className="self-start" onClick={(e) => open(e.currentTarget)}>Open the overview</Button>
    {TOUR_STEPS.map((st) => <GalleryBlock key={st.id} title={st.title} className="gap-2"
      titleClass="m-0 text-caption font-semibold text-muted"><TourDemo kind={st.id} reduce={false} />
      <h3 className="m-0 text-tiny text-muted">Still frame (reduced motion)</h3><TourDemo kind={st.id} reduce /></GalleryBlock>)}
    <TourLayer opening={opening} onClose={() => setOpening(null)} /></GalleryMain>; }
