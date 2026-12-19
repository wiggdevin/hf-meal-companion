"use client";

import RebalancePanel from "@/components/today/RebalancePanel";
import { copyFor } from "@/lib/rebalance/copy";
import type { RebalancePanel as RebalancePanelData } from "@/lib/rebalance/panel";
import type { SlotId } from "@/lib/types";
import styles from "@/components/today/island/Island.module.css";

/** Spoken, compact, and expanded rebalance face helpers for LiveWidgetPanels. */
export function rebalanceSpoken(panel: RebalancePanelData | undefined): string {
  if (!panel?.show) return "Rebalance my day: nothing to show yet";
  const copy = copyFor(panel.copyKey, panel.numbers, panel.cards);
  return [copy.headline, ...copy.sub].join(". ");
}
export function RebalanceCompact({ panel }: { panel: RebalancePanelData | undefined }) {
  const headline = panel?.show ? copyFor(panel.copyKey, panel.numbers, panel.cards).headline : "Rebalance my day";
  return <span className={styles.compactLine}><span className={styles.word}>{headline}</span></span>;
}
export function RebalanceFull({ panel, onOpenSlot }: { panel: RebalancePanelData | undefined; onOpenSlot?: (slot: SlotId) => void }) {
  return panel?.show ? <RebalancePanel panel={panel} onOpenSlot={onOpenSlot ?? (() => {})} /> : null;
}
