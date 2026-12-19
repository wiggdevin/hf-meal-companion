"use client";
import { useState } from "react";
import MascotPicker from "@/components/today/care/MascotPicker";
import { SproutFigure } from "@/components/today/island/SproutFigure";
import { MASCOTS, MASCOT_KEYS, type MascotKey, type MascotPose } from "@/components/today/island/mascots";
import { GalleryMain } from "@/app/design/gallery-ui";
import s from "@/app/design/gallery.module.css";
const POSES: MascotPose[] = ["content", "joyful", "sleepy", "droopy", "wave", "listening", "thinking", "pointing"];
export default function MascotGallery() {
  const [mascot, setMascot] = useState<MascotKey>("sprout");
  return <GalleryMain title="Companions">
    <section aria-label="The open well" className={`matte ${s.well}`} style={{ minHeight: 420 }}>
      <MascotPicker value={mascot} onChange={setMascot} /></section>
    {MASCOT_KEYS.map((key) => <section key={key} aria-label={`${MASCOTS[key].name}'s poses`} className="flex flex-col gap-2">
      <h2 className="m-0 text-caption font-semibold text-muted">{MASCOTS[key].name}</h2>
      <div className="grid grid-cols-4 gap-2">{POSES.map((p) => (
        <SproutFigure key={p} mascot={key} mood={p} size={64} breathe={false} label={`${MASCOTS[key].name}, ${p}`} />))}</div>
    </section>)}</GalleryMain>; }
