"use client";
/**
 * The live widget's "rebalance" face: the collapsed line and the full panel.
 * Kept out of components/today/LiveWidgetPanels.tsx so each face needs only one line to call this.
 */
import RebalancePanel from "@/components/today/RebalancePanel";
import { copyFor } from "@/lib/rebalance/copy";
import type { RebalancePanel as RebalancePanelData } from "@/lib/rebalance/panel";
import type { SlotId } from "@/lib/types";
import styles from "@/components/today/island/Island.module.css";

function headlineOf(panel: RebalancePanelData | undefined): string {
  return panel?.show ? copyFor(panel.copyKey, panel.numbers, panel.cards).headline : "Rebalance my day";
}

/** The widget toggle's spoken line for this face. */
export function rebalanceSpoken(panel: RebalancePanelData | undefined): string {
  if (!panel?.show) return "Rebalance my day: nothing to show yet";
  const copy = copyFor(panel.copyKey, panel.numbers, panel.cards);
  return [copy.headline, ...copy.sub].join(". ");
}

/** Collapsed: the panel's headline beside the orb, like every other panel's one-liner. */
export function RebalanceCompact({ panel }: { panel: RebalancePanelData | undefined }) {
  return <span className={styles.compactLine}>
    <span className={styles.word}>{headlineOf(panel)}</span>
  </span>;
}

/** Expanded: the real read-only panel, risen through the glass. */
export function RebalanceFull({ panel, onOpenSlot }: {
  panel: RebalancePanelData | undefined;
  onOpenSlot?: (slot: SlotId) => void;
}) {
  if (!panel?.show) return null;
  return <RebalancePanel panel={panel} onOpenSlot={onOpenSlot ?? (() => {})} />;
}
