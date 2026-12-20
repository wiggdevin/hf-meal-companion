"use client";

import Image from "next/image";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import Button from "@/components/ui/Button";
import { MATERIAL_ART, type Award } from "@/components/today/care/awards";
import { named, type MascotKey } from "@/components/today/island/mascots";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";
import styles from "@/components/today/care/Awards.module.css";

export type CareNote = (
  | { id: string; type: "tip" | "shop"; title: string; text: string }
  | { id: string; type: "accolade"; award: Award }
  | { id: string; type: "observation"; text: string }
  | { id: string; type: "system"; text: string; retry?: () => void }
  | { id: string; type: "streak"; text: string; days: boolean[] }
) & { at?: number };

const NOTE_ORDER: CareNote["type"][] = ["system", "accolade", "streak", "observation", "tip", "shop"];
export const nextNote = (notes: CareNote[]): CareNote | null =>
  notes.map((note, i) => ({ note, i }))
    .sort((a, b) => NOTE_ORDER.indexOf(a.note.type) - NOTE_ORDER.indexOf(b.note.type)
      || (b.note.at ?? 0) - (a.note.at ?? 0) || b.i - a.i)[0]?.note ?? null;

function spokenNote(note: CareNote, mascot: MascotKey): string {
  const say = (t: string) => named(t, mascot);
  if (note.type === "accolade") return `${say(note.award.title)}. ${say(note.award.line)}`;
  return "title" in note ? `${say(note.title)}. ${say(note.text)}` : say(note.text);
}

/** Single-slot notification banner inside the companion card/pond. */
export default function CareNotes({ note, mascot = "sprout", place = "top", onWatch, onDismiss }: {
  note: CareNote | null; mascot?: MascotKey; place?: "top" | "bottom";
  onWatch: (award: Award) => void; onDismiss: (id: string) => void;
}) {
  const reduce = useReducedMotionConfig() ?? false, say = (t: string) => named(t, mascot);
  return <div className={styles.notes} data-place={place === "bottom" ? "bottom" : undefined}>
    <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{note ? spokenNote(note, mascot) : ""}</span>
    <AnimatePresence mode="popLayout" initial={false}>
      {note && <motion.div key={note.id} className={styles.note} data-type={note.type}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: -40, scaleY: 0.9 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scaleY: 1 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: -30, transition: FADES.quick }}
        transition={reduce ? INSTANT : SPRINGS.bouncy}>
        <span className={styles.noteIcon} aria-hidden="true">
          {note.type === "accolade" ? <Image src={MATERIAL_ART[note.award.material]} alt="" width={64} height={64} sizes="30px" />
            : note.type === "tip" ? <Image src="/pet/scene/catch-tip.webp" alt="" width={64} height={64} sizes="30px" />
            : <span className={styles.noteGlyph} />}
        </span>
        <span className={styles.noteBody}>
          {note.type === "accolade" ? <>
            <span className={styles.noteTitle}>{say(note.award.title)}</span>
            <span className={styles.noteText}>{say(note.award.line)}</span>
            <span className={styles.noteActions}>
              <Button variant="secondary" size="sm" onClick={() => onWatch(note.award)}>Watch</Button>
              <Button variant="ghost" size="sm" onClick={() => onDismiss(note.id)}>Later</Button>
            </span>
          </> : <>
            {"title" in note && <span className={styles.noteTitle}>{say(note.title)}</span>}
            {note.type === "streak" ? <>
              <span className={styles.noteTitle}>{say(note.text)}</span>
              <span className={styles.beads} role="img" aria-label={`${note.days.filter(Boolean).length} of ${note.days.length} days recorded`}>
                {note.days.map((on, i) => <span key={i} className={styles.bead} data-on={on || undefined} />)}
              </span>
            </> : <span className={styles.noteText}>{say(note.text)}</span>}
            {note.type === "system" && note.retry && <span className={styles.noteActions}>
              <Button variant="secondary" size="sm" onClick={note.retry}>Retry</Button>
            </span>}
          </>}
        </span>
        {note.type !== "accolade" && <Button variant="ghost" size="sm" onClick={() => onDismiss(note.id)} aria-label="Dismiss">Close</Button>}
      </motion.div>}
    </AnimatePresence>
  </div>;
}
