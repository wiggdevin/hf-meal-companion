"use client";

/**
 * One transcript bubble. Plain text only — never HTML, never a markdown link. A URL in the text
 * renders as inert characters (spec "Client changes"), so a planted link cannot be tapped.
 * A prompt is highlighted. Replies and their provenance read inline.
 */

import { motion, useReducedMotion } from "motion/react";
import AiLabel, { aiLabelCopy } from "@/components/ui/AiLabel";
import type { Provenance } from "@/lib/types";
import styles from "./CoachMessage.module.css";

// A bubble rises 8 px into place as it arrives — DESIGN.md §Motion, card entrance, shortened.
const RISE_EASE = [0.2, 0.8, 0.2, 1] as const;

export default function CoachMessage({
  role, content, pending, provenance,
}: {
  role: "user" | "assistant"; content: string; pending?: boolean;
  /** Who wrote an assistant reply (PR #373); an AI reply carries the AI label at its foot. */
  provenance?: Provenance;
}) {
  const mine = role === "user";
  /* A message that has not landed yet is the pale outline of the bubble it becomes, ink on paper, so
     it reads as "on its way" without dropping the words below 4.5:1 (the old 60 % fade did; Kimi
     audit 2026-10-04). */
  const pendingMine = mine && pending === true;
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className={`flex ${mine ? "justify-end" : "justify-start"}`}
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.35, ease: RISE_EASE }}
    >
      <div data-chat-role={role} className={styles.bubble} data-pending={pending ? "true" : undefined} style={{ maxWidth: mine ? "84%" : "100%" }}>
        <p
          className={`m-0 whitespace-pre-wrap break-words px-4 py-3 text-caption font-normal leading-label-md ${
            pendingMine ? `${styles.mine} ${styles.pending} text-charcoal`
              : mine ? styles.mine : `${styles.theirs} text-charcoal`
          }`}
        >
          {content}
          {/* In flow at the bubble's foot: it rides the bubble's own rise, with no motion of its own. */}
          {!mine && aiLabelCopy(provenance) && <span className="flex pt-2"><AiLabel provenance={provenance} /></span>}
        </p>
      </div>
    </motion.div>
  );
}
