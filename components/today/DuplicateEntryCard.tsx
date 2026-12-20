"use client";

import { Copy } from "lucide-react";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import { accountHandle } from "@/lib/device/account";
import { fade, spring } from "@/lib/design/motion";
import { keepBoth, scheduleMerge, undoKeepBoth } from "@/lib/duplicates/actions";
import { useOpenDuplicateGroups } from "@/lib/duplicates/use-open-groups";
import type { OpenDuplicateGroup } from "@/lib/duplicates/read";
import type { LoggedFood } from "@/lib/types";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import KcalText from "@/components/ui/KcalText";
import styles from "./DuplicateEntryCard.module.css";

function entryTime(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  const h = d.getHours(), m = d.getMinutes();
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}`;
}

function GroupCard({ open, feedback, onDecided }: {
  open: OpenDuplicateGroup; feedback: ReturnType<typeof useActionFeedback>; onDecided: () => void;
}) {
  const { group, members } = open, when = entryTime(members[0].at);
  const keepKey = `keep:${group.id}`, mergeKey = `merge:${group.id}`;
  const run = (key: string, fn: () => Promise<void>, successMessage: string, failureMessage: string, undo: () => void) =>
    void feedback.run(fn, { kind: "change", key, successMessage, failureMessage, undo: { action: undo } });
  const h = accountHandle();
  return <CardFrame as="section" size="sm" titleAs="h3" meta="Both count until you choose."
    title={<span className={styles.title}><Copy size={16} strokeWidth={1.8} aria-hidden="true" className={styles.icon} />Logged twice?</span>}
    footer={<div className={styles.actions}>
      <Button variant="ghost" confirmLabel="Kept" {...feedback.controlPropsFor(keepKey)} aria-label={`Keep both entries from ${when}`}
        onClick={() => run(keepKey, async () => {
          const out = await keepBoth(h, group.id); onDecided();
          if (out === "missing") throw new Error("duplicate group not on this phone");
        }, "Kept both entries.", "That did not save. Try again.", () => void undoKeepBoth(h, group.id).then(onDecided))}>Keep both</Button>
      <Button variant="primary" confirmLabel="Merged" {...feedback.controlPropsFor(mergeKey)}
        aria-label={`Merge into one entry, keeping the ${when} entry`}
        onClick={() => {
          let held: ReturnType<typeof scheduleMerge> | null = null;
          run(mergeKey, async () => { held = scheduleMerge(h, open); onDecided(); },
            "Merged into one entry.", "Could not merge them. Try again.", () => { held?.undo(); onDecided(); });
        }}>Merge</Button>
    </div>}>
    <ul className={styles.entries} aria-label="The two entries">
      {members.map((m, i) => <li key={m.entryId} className={styles.entry}>
        <span className={`${styles.time} text-tiny tabular-nums`}>{entryTime(m.at)}</span>
        <span className={`${styles.foods} text-body-sm`}>{m.itemNames.length > 0 ? m.itemNames.join(" & ") : m.name || "Logged food"}</span>
        <span className={`${styles.kcal} text-tiny tabular-nums`}><KcalText text={m.kcal === null ? "kcal pending" : `${m.kcal} kcal`} /></span>
        {i === 0 && <span className="sr-only"> (kept if you merge)</span>}
      </li>)}
    </ul>
  </CardFrame>;
}

/** Compact card per open duplicate log group with Keep both / Merge actions and Undo toast. */
export default function DuplicateEntryCard({ date, extras, feedback: shared }: {
  date: string; extras: readonly LoggedFood[]; feedback?: ReturnType<typeof useActionFeedback>;
}) {
  const { groups, reload } = useOpenDuplicateGroups(date, extras);
  const own = useActionFeedback(), feedback = shared ?? own, reduce = useReducedMotionConfig();
  if (groups.length === 0 && (shared || !feedback.notice)) return null;
  return <>
    <AnimatePresence initial={false}>{groups.map((open) => (
      <motion.div key={open.group.id} className={styles.frame} data-testid="duplicate-entry-card"
        layout="position" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
        transition={{ height: spring("smooth", reduce), opacity: fade("base", reduce), layout: spring("smooth", reduce) }}>
        <GroupCard open={open} feedback={feedback} onDecided={() => void reload()} />
      </motion.div>
    ))}</AnimatePresence>
    {!shared && <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />}
  </>;
}
