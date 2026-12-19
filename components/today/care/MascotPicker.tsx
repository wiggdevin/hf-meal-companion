"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotionConfig } from "motion/react";
import { INSTANT, SPRINGS } from "@/lib/design/motion";
import { SproutFigure } from "@/components/today/island/SproutFigure";
import { MASCOTS, MASCOT_KEYS, type MascotKey } from "@/components/today/island/mascots";
import styles from "@/components/today/care/Mascot.module.css";

/** Four-companion picker; selecting a companion briefly waves hello. */
export default function MascotPicker({ value, onChange, hidden = [] }: {
  value: MascotKey; onChange: (next: MascotKey) => void; hidden?: readonly MascotKey[];
}) {
  const reduce = useReducedMotionConfig() ?? false;
  const [hello, setHello] = useState(0);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!hello) return;
    const timer = setTimeout(() => setHello(0), 1600);
    return () => clearTimeout(timer);
  }, [hello]);
  const chosen = MASCOTS[value];
  const choose = (key: MascotKey) => {
    if (key === value) return;
    onChange(key); setHello((n) => n + 1); setSaid(`${MASCOTS[key].name} is your companion now.`);
  };
  return <div className={styles.picker} role="group" aria-label="Choose your companion">
    <motion.div key={value} className={styles.feature} initial={reduce ? false : { y: 10, scale: 0.94 }}
      animate={{ y: 0, scale: 1 }} transition={reduce ? INSTANT : SPRINGS.bouncy}>
      <SproutFigure mascot={value} mood={hello > 0 && !reduce ? "wave" : "content"} size={176} label={chosen.name} />
      <p className={styles.name}>{chosen.name}</p>
      <p className={styles.line}>{chosen.line}</p>
    </motion.div>
    <ul className={styles.row} aria-label="Companions">
      {MASCOT_KEYS.map((key) => <li key={key}>
        <button type="button" className={`tap ${styles.tile}`} aria-pressed={key === value} onClick={() => choose(key)}>
          <SproutFigure mascot={key} mood="content" size={64} breathe={false} shadow={false} className={styles.tileArt} />
          <span className={styles.tileName}>{MASCOTS[key].name}</span>
          {hidden.includes(key) && <span className={styles.tileHidden}><span className="sr-only">, </span>Hidden</span>}
        </button>
      </li>)}
    </ul>
    <p className="sr-only" aria-live="polite">{said}</p>
  </div>;
}
