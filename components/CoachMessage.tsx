"use client";

/**
 * One transcript turn. Plain text only — never HTML, never a markdown link. A URL in the text
 * renders as inert characters (spec "Client changes"), so a planted link cannot be tapped.
 * User turns sit in a right-aligned dark-glass bubble (max 80%); Dash turns sit airy on the
 * ground with a 24 px orb marker on line 1 and optional mono source line below.
 */

import { motion, useReducedMotion } from "motion/react";
import CompanionFace from "@/components/dash/DashFace";
import AiLabel, { aiLabelCopy } from "@/components/ui/AiLabel";
import { splitSourceLine } from "@/lib/coach/program-intent";
import type { Provenance } from "@/lib/types";
import styles from "@/components/coach/CoachMessages.module.css";

// A turn rises 8 px into place as it arrives — DESIGN.md §Motion, card entrance, shortened.
const RISE_EASE = [0.2, 0.8, 0.2, 1] as const;

export default function CoachMessage({
  role,
  content,
  pending,
  provenance,
  source,
}: {
  role: "user" | "assistant";
  content: string;
  pending?: boolean;
  /** Who wrote an assistant reply (PR #373); an AI reply carries the AI label at its foot. */
  provenance?: Provenance;
  /** Optional explicit source attribution rendered in mono under Dash's answer. */
  source?: string | null;
}) {
  const mine = role === "user";
  const pendingMine = mine && pending === true;
  const reduceMotion = useReducedMotion();
  const parsed = splitSourceLine(content);
  const body = mine ? content : parsed.body;
  const sourceLine = !mine ? (source ? (source.startsWith("Source") ? source : `Source · ${source}`) : parsed.sourceLine) : null;

  return (
    <motion.div
      className={`${styles.turn} ${mine ? styles.turnMine : styles.turnTheirs}`}
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.35, ease: RISE_EASE }}
    >
      {!mine && (
        <span className={styles.orbMarker} aria-hidden="true">
          <CompanionFace state="idle" size={24} />
        </span>
      )}
      <div
        data-chat-role={role}
        className={mine ? styles.userBubble : styles.dashBody}
        data-pending={pending ? "true" : undefined}
      >
        <p
          className={`m-0 whitespace-pre-wrap break-words ${
            mine
              ? `px-4 py-3 ${pendingMine ? `${styles.mine} ${styles.pending} text-charcoal` : styles.mine}`
              : `${styles.theirs} text-charcoal`
          }`}
        >
          {body}
          {sourceLine && <span className={styles.sourceLine}>{sourceLine}</span>}
          {/* In flow at the reply's foot: it rides the turn's own rise, with no motion of its own. */}
          {!mine && aiLabelCopy(provenance) && (
            <span className="flex pt-2">
              <AiLabel provenance={provenance} />
            </span>
          )}
        </p>
      </div>
    </motion.div>
  );
}
