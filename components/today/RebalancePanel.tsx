"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Button from "@/components/ui/Button";
import KcalText from "@/components/ui/KcalText";
import { formatTime } from "@/components/SlotCard";
import { SWAP, spring } from "@/lib/design/motion";
import { copyFor } from "@/lib/rebalance/copy";
import type { RebalancePanel as RebalancePanelData } from "@/lib/rebalance/panel";
import type { SlotId } from "@/lib/types";

const SET_UP = "Set up";

/** Read-only Phase 19 "Rebalance my day" panel linking each listed meal to its Today card. */
export default function RebalancePanel({ panel, onOpenSlot }: { panel: RebalancePanelData; onOpenSlot: (slot: SlotId) => void }) {
  const reduce = useReducedMotion();
  if (!panel.show) return null;
  const copy = copyFor(panel.copyKey, panel.numbers, panel.cards);
  return <section aria-label="Rebalance my day" data-rebalance-state={panel.state} className="flex min-w-0 flex-col gap-3">
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={panel.state} className="flex min-w-0 flex-col gap-1"
        initial={reduce ? false : SWAP.hidden} animate={SWAP.shown} exit={reduce ? undefined : SWAP.hidden}
        transition={spring("smooth", reduce)}>
        <p className="m-0 text-caption font-semibold text-charcoal">
          {copy.headline.startsWith(SET_UP)
            ? <><a href="/onboarding" className="underline">{SET_UP}</a>{copy.headline.slice(SET_UP.length)}</>
            : <KcalText text={copy.headline} />}
        </p>
        {copy.sub.map((line, i) => <p key={i} className="m-0 text-caption text-muted"><KcalText text={line} /></p>)}
      </motion.div>
    </AnimatePresence>
    {panel.cards.length > 0 && <ul className="flex min-w-0 flex-col gap-1">
      {panel.cards.map((card) => (
        <li key={card.slot} data-rebalance-card={card.slot} data-rebalance-highlight={card.highlight || undefined}
          className="flex min-h-11 min-w-0 items-center justify-between gap-3">
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-caption font-medium text-charcoal">
              {card.status === "missed" ? `${card.label} went by` : card.label}
            </span>
            <span className="text-tiny tabular-nums text-muted">
              <KcalText text={`${formatTime(card.time)} · ${card.kcal} kcal`} />
            </span>
          </span>
          <Button variant="ghost" size="sm" onClick={() => onOpenSlot(card.slot)}>View meal</Button>
        </li>
      ))}
    </ul>}
  </section>;
}
