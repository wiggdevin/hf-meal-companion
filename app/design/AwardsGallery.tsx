"use client";
import { useState } from "react";
import { AnimatePresence } from "motion/react";
import Button from "@/components/ui/Button";
import AwardPlayer from "@/components/today/care/AwardPlayer";
import CareNotes, { nextNote, type CareNote } from "@/components/today/care/CareNotes";
import { LISTED_AWARDS, awardByKey, type Award } from "@/components/today/care/awards";
import { SproutFigure } from "@/components/today/island/SproutFigure";
import { unlockAudio } from "@/components/today/care/sound";
import { GalleryMain } from "@/app/design/gallery-ui";
import s from "@/app/design/gallery.module.css";
const SAMPLES: CareNote[] = [
  { id: "tip", type: "tip", title: "A little tip", text: "Tap the rainbow over the pond to see what remains today." },
  { id: "accolade", type: "accolade", award: awardByKey("workout-pair")! },
  { id: "observation", type: "observation", text: "Sprout is waiting for you." },
  { id: "system", type: "system", text: "Saved here. Sync is pending.", retry: () => {} },
  { id: "shop", type: "shop", title: "New in the shop", text: "A tiny bucket hat, 25 Seeds." },
  { id: "streak", type: "streak", text: "Five days recorded this week.", days: [true, true, false, true, true, true, false] }];
const H2 = ({ children }: { children: string }) => <h2 className="m-0 text-caption font-semibold text-muted">{children}</h2>;
export default function AwardsGallery() {
  const [award, setAward] = useState<Award | null>(null), [notes, setNotes] = useState<CareNote[]>([]), [glint, setGlint] = useState(0);
  const push = (n: CareNote) => { setNotes((l) => [...l.filter((x) => x.id !== n.id), { ...n }]); setGlint((g) => g + 1); };
  const play = (next: Award) => { unlockAudio(); setAward(next); };
  return <GalleryMain title="Awards and messages">
    <section aria-label="The open well" className={s.well} style={{ aspectRatio: "350 / 420" }} tabIndex={-1}>
      <span className={s.sprout}><SproutFigure mood="content" size={160} /></span>
      <CareNotes note={nextNote(notes)} onDismiss={(id) => setNotes((l) => l.filter((n) => n.id !== id))}
        onWatch={(a) => { setNotes((l) => l.filter((n) => n.type !== "accolade")); play(a); }} />
      <AnimatePresence>{award && <AwardPlayer key={award.key} award={award} onClose={() => setAward(null)} />}</AnimatePresence>
    </section><section aria-label="The collapsed pill" className={s.pill}><SproutFigure mood="content" size={40} />
      <span className={s.pillText}>1,879 <span className={s.pillWord}>kcal left</span></span>
      {notes.length > 0 && <span className={s.pillGlyph} aria-label={`${notes.length} new`} role="img" />}
      <span key={glint} aria-hidden="true" className={s.glint} /></section>
    <H2>Messages</H2><div className="flex flex-wrap gap-2">
      {SAMPLES.map((x) => <Button key={x.id} variant="secondary" size="sm" onClick={() => push(x)}>{x.type}</Button>)}</div>
    <H2>Awards</H2><ul className="m-0 flex list-none flex-col gap-2 p-0">{LISTED_AWARDS.map((a) => (
      <li key={a.key} className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col"><span className="text-[14px] font-semibold text-charcoal">{a.title}</span>
          <span className="text-caption text-muted">{a.material} · {a.scene} · {a.trigger}</span></span>
        <Button variant="secondary" size="sm" onClick={() => play(a)}>Play</Button></li>))}</ul></GalleryMain>; }
