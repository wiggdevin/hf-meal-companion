"use client";

import { motion, useReducedMotion } from "motion/react";
import CompanionFace from "@/components/dash/DashFace";
import AiLabel, { aiLabelCopy } from "@/components/ui/AiLabel";
import { splitSourceLine } from "@/lib/coach/program-intent";
import type { Provenance } from "@/lib/types";
import styles from "@/components/coach/CoachMessages.module.css";

const RISE_EASE = [0.2, 0.8, 0.2, 1] as const;

export default function CoachMessage({ role, content, pending, provenance, source }: {
  role: "user" | "assistant"; content: string; pending?: boolean; provenance?: Provenance; source?: string | null;
}) {
  const mine = role === "user", pendingMine = mine && pending === true, reduce = useReducedMotion();
  const parsed = mine ? { body: content, sourceLine: null } : splitSourceLine(content);
  const sourceLine = source ?? parsed.sourceLine;
  return (
    <motion.div initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0 } : { duration: 0.22, ease: RISE_EASE }}
      className={`flex ${mine ? "justify-end" : "items-start gap-2.5 justify-start"}`}>
      {!mine && <span aria-hidden="true" className={styles.dashOrb}><CompanionFace state="idle" size={24} /></span>}
      <div data-chat-role={role} className={mine ? styles.userBubble : styles.dashBody} data-pending={pending ? "true" : undefined}>
        <p className={`m-0 whitespace-pre-wrap break-words ${mine ? `px-4 py-3 ${pendingMine ? `${styles.mine} ${styles.pending} text-charcoal` : styles.mine}` : `${styles.theirs} text-charcoal`}`}>
          {parsed.body}
          {sourceLine && <span className={styles.sourceLine}>{sourceLine}</span>}
          {!mine && aiLabelCopy(provenance) && <span className="flex pt-2"><AiLabel provenance={provenance} /></span>}
        </p>
      </div>
    </motion.div>
  );
}
