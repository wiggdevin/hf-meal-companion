"use client";

import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import KcalText from "@/components/ui/KcalText";
import SummaryRow from "@/components/today/overview/SummaryRow";
import NextMealRow from "@/components/today/overview/NextMealRow";
import CompanionSlot from "@/components/today/overview/CompanionSlot";
import TrendsSlot from "@/components/today/overview/TrendsSlot";
import type { OverviewData } from "@/components/today/overview/types";
import { copyFor } from "@/lib/rebalance/copy";
import { nextStep } from "@/lib/today/board";
import styles from "@/components/today/overview/OverviewFace.module.css";

export type CockpitData = OverviewData & { eaten?: number };
export const COCKPIT_MAX_BLOCKS = 6;

/** Day card Overview cockpit: summary, next meal, optional rebalance line, next step, companion, and week trends. */
export default function OverviewFace({ data, active }: { data: CockpitData; active: boolean }) {
  const { targets, consumed, partial, rebalance, onOpenSlot } = data;
  const step = nextStep({ when: data.when, planned: data.planned, next: data.next, water: data.water });
  const rCopy = rebalance?.show ? copyFor(rebalance.copyKey, rebalance.numbers, rebalance.cards) : null;
  const rCard = rebalance?.show ? (rebalance.cards.find((i) => i.highlight) ?? rebalance.cards[0]) : undefined;
  return <div className={styles.face} data-cockpit="">
    <SummaryRow targets={targets} consumed={consumed} partial={partial} />
    <NextMealRow next={data.next} planned={data.planned} eaten={data.eaten} when={data.when}
      onMarkEaten={data.onMarkEaten} markEatenControl={data.markEatenControl} onOpenSlot={onOpenSlot} />
    {rCopy && <CardFrame size="sm" as="section" aria-label="Rebalance my day"
      title={<KcalText text={rCopy.headline} />} titleAs="h3"
      meta={rCopy.sub[0] ? <KcalText text={rCopy.sub[0]} /> : undefined}
      aside={rCard && onOpenSlot ? <Button variant="ghost" size="sm" onClick={() => onOpenSlot(rCard.slot)}
        aria-label={`View meal: ${rCard.label}`}>View meal</Button> : undefined} />}
    <p className={styles.step} data-next-step="">
      <span className={styles.stepMark} aria-hidden="true" /><span className={styles.stepText}>{step}</span>
    </p>
    <CompanionSlot data={data} active={active} />
    <TrendsSlot data={data} active={active} />
  </div>;
}
