"use client";

import Image from "next/image";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import { INSTANT, SPRINGS } from "@/lib/design/motion";
import { SproutFigure } from "@/components/today/island/SproutFigure";
import { LEAVES, SLOTS, itemById, placesFor, type Place, type Slot } from "@/components/today/care/shop/catalog";
import styles from "@/components/today/care/shop/Shop.module.css";
import type { MascotKey } from "@/components/today/island/mascots";

const ART = 768;
const box = (p: Place, aspect: number) => ({
  left: `${((p.x - p.w / 2) / ART) * 100}%`, top: `${((p.y - p.w / aspect / 2) / ART) * 100}%`,
  width: `${(p.w / ART) * 100}%`, rotate: `${p.rotate ?? 0}deg`, scale: p.mirror ? "-1 1" : undefined,
});

/** Companion figure layered with fitted shop wearables. */
export default function DressedSprout({ wearing, size = 200, label, mascot = "sprout" }: {
  wearing: Readonly<Partial<Record<Slot, string>>>; size?: number; label?: string; mascot?: MascotKey;
}) {
  const reduce = useReducedMotionConfig() ?? false;
  const parts = SLOTS.map(({ slot }) => wearing[slot]).map((id) => (id ? itemById(id) : undefined))
    .flatMap((item) => {
      const places = item ? placesFor(item, mascot) : null;
      return item && places ? [{ item, places }] : [];
    });
  const leaf = parts.some(({ item }) => item.underLeaf) ? LEAVES[mascot] : undefined;
  return <SproutFigure mood="content" size={size} label={label} mascot={mascot}>
    <AnimatePresence initial={false}>
      {parts.map(({ item, places }) => <motion.span key={item.id} data-mascot={item.clipToBody ? mascot : undefined}
        className={item.clipToBody ? `${styles.layer} ${styles.bodyClip}` : styles.layer}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: "-6%", scale: 1.06 }} animate={{ opacity: 1, y: "0%", scale: 1 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, y: "-5%" }} transition={reduce ? INSTANT : SPRINGS.bouncy}>
        {places.map((p, i) => <span key={i} className={styles.part} style={box(p, item.aspect)}>
          <Image src={item.art} alt="" width={384} height={Math.round(384 / item.aspect)}
            sizes={`${Math.ceil((p.w / ART) * size)}px`} draggable={false} className={styles.partImg} />
        </span>)}
      </motion.span>)}
    </AnimatePresence>
    {leaf && <span className={styles.layer} aria-hidden="true">
      <Image src={leaf} alt="" fill sizes={`${size}px`} draggable={false} className={styles.leaf} />
    </span>}
  </SproutFigure>;
}
