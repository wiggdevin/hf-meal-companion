"use client";

import Button from "@/components/ui/Button";
import type { ReactNode } from "react";
import Ring from "@/components/today/island/Ring";
import LiquidRings, { type RingDatum } from "@/components/today/island/LiquidRings";
import ringStyles from "@/components/today/island/LiquidRings.module.css";
import { RebalanceCompact, RebalanceFull, rebalanceSpoken } from "@/components/today/RebalancePanelFace";
import { GRAM_MACROS, MACRO_SPEC, formatMacro, type MacroKey } from "@/components/nutrition/spec";
import { balanceBound, boundWords, eatenBound, withBound } from "@/lib/nutrition-display";
import { formatWater, formatWaterOf, stepPhrase, waterNumber } from "@/lib/water-units";
import type { OrbitWater } from "@/lib/today/health-orbit";
import type { RebalancePanel } from "@/lib/rebalance/panel";
import type { WidgetPanel } from "@/lib/today/widget-prefs";
import type { Macros, SlotId } from "@/lib/types";
import styles from "@/components/today/island/Island.module.css";

export type PanelData = {
  targets: Macros; consumed: Macros; partial: boolean; water?: OrbitWater;
  onAddCup?: () => void; rebalance?: RebalancePanel; onOpenSlot?: (slot: SlotId) => void;
};
export function balance(key: MacroKey, { targets, consumed }: Pick<PanelData, "targets" | "consumed">) {
  const diff = Math.round(targets[key] - consumed[key]);
  return { amount: Math.abs(diff), over: diff < 0 };
}
export const share = (value: number, target: number) => (target > 0 ? Math.max(0, Math.min(1, value / target)) : 0);
const ringKeys = (p: "rings" | "macroRings"): MacroKey[] => (p === "rings" ? ["kcal", ...GRAM_MACROS] : [...GRAM_MACROS]);
const eatenWords = (partial: boolean) => (partial ? boundWords(eatenBound(true)) : "");
const ringSpoken = (key: MacroKey, data: PanelData) => {
  const { amount, over } = balance(key, data), bound = balanceBound(data.partial, over);
  const unit = key === "kcal" ? "kcal" : `grams`, tail = key === "kcal" ? "" : ` ${MACRO_SPEC[key].label.toLowerCase()}`;
  return `${withBound(`${formatMacro(amount)} ${unit}`, bound)}${tail} ${over ? "over" : "left"}`;
};

/** Spoken summary for a live widget panel. */
export function panelSpoken(panel: WidgetPanel, data: PanelData): string {
  if (panel === "rebalance") return rebalanceSpoken(data.rebalance);
  if (panel === "water") {
    return data.water ? `Water: ${formatWaterOf(data.water.cups, data.water.goal, data.water.unit ?? "cups")}` : "Water: loading";
  }
  if (panel === "kcalLeft") {
    const k = balance("kcal", data);
    return `${withBound(`${formatMacro(k.amount)} kcal`, balanceBound(data.partial, k.over))} ${k.over ? "over" : "left of"} ${formatMacro(data.targets.kcal)}`;
  }
  if (panel === "kcalEaten") {
    return `${withBound(`${formatMacro(data.consumed.kcal)} kcal`, data.partial ? eatenBound(true) : undefined)} eaten of ${formatMacro(data.targets.kcal)}`;
  }
  return (panel === "macros" ? GRAM_MACROS : ringKeys(panel)).map((k) => ringSpoken(k, data)).join(", ");
}

/** Collapsed one-line readout for a live widget panel. */
export function CompactPanel({ panel, data }: { panel: WidgetPanel; data: PanelData }) {
  if (panel === "rebalance") return <RebalanceCompact panel={data.rebalance} />;
  if (panel === "water") {
    const unit = data.water?.unit ?? "cups";
    return <span className={styles.compactLine}>
      <span className={styles.numeral}>{data.water ? waterNumber(data.water.cups, unit) : "…"}</span>
      <span className={styles.word}>{data.water ? `of ${formatWater(data.water.goal, unit)}` : "water"}</span>
    </span>;
  }
  const key: MacroKey = panel === "macros" || panel === "macroRings" ? "protein" : "kcal";
  const isEaten = panel === "kcalEaten", bal = balance(key, data);
  const bound = isEaten ? eatenWords(data.partial) : boundWords(balanceBound(data.partial, bal.over));
  const value = isEaten ? data.consumed.kcal : bal.amount;
  const suffix = isEaten ? "kcal eaten" : `${key === "kcal" ? "kcal " : ""}${bal.over ? "over" : "left"}`;
  return <span className={styles.compactLine}>
    {bound && <span className={styles.word}>{bound}</span>}
    <span className={`${styles.numeral} ${key === "kcal" ? "macro-ink-kcal" : MACRO_SPEC.protein.ink}`}>
      {formatMacro(value)}{key === "kcal" ? "" : "g"}
    </span>
    {key === "protein" && <span className={styles.abbr}>{MACRO_SPEC.protein.abbr}</span>}
    <span className={styles.word}>{suffix}</span>
  </span>;
}

/** Expanded panel readout and gauges; `centre` renders inside the rings views. */
export function FullPanel({ panel, data, centre }: { panel: WidgetPanel; data: PanelData; centre?: ReactNode }) {
  if (panel === "rebalance") return <RebalanceFull panel={data.rebalance} onOpenSlot={data.onOpenSlot} />;
  if (panel === "kcalLeft" || panel === "kcalEaten") {
    const kcal = balance("kcal", data), left = panel === "kcalLeft", ep = eatenWords(data.partial);
    const bound = left ? boundWords(balanceBound(data.partial, kcal.over)) : ep;
    return <div className={styles.kcalPanel} aria-hidden="true">
      <Ring share={share(data.consumed.kcal, data.targets.kcal)} size={88} stroke={7} colorClass={styles.arcKcal}>
        <span className={styles.ringPct}>{Math.round(share(data.consumed.kcal, data.targets.kcal) * 100)}%</span>
        <span className={styles.ringSub}>eaten</span>
      </Ring>
      <span className="flex min-w-0 flex-col gap-1">
        <span className={styles.heroLine}>{bound && <span className={styles.word}>{bound}</span>}
          <span className={`${styles.hero} macro-ink-kcal`}>{formatMacro(left ? kcal.amount : data.consumed.kcal)}</span></span>
        <span className={styles.word}>{left ? `kcal ${kcal.over ? "over" : "left"}` : "kcal eaten"}</span>
        <span className={styles.meta}>{ep ? `${ep} ` : ""}{formatMacro(data.consumed.kcal)} eaten of {formatMacro(data.targets.kcal)}</span>
      </span>
    </div>;
  }
  if (panel === "macros") {
    return <ul className={styles.rings} aria-hidden="true">{GRAM_MACROS.map((key) => {
      const { amount, over } = balance(key, data), bound = boundWords(balanceBound(data.partial, over));
      return <li key={key} className={styles.ringItem}>
        <Ring share={share(data.consumed[key], data.targets[key])} size={64} stroke={6}
          colorClass={`${MACRO_SPEC[key].fill} ${styles.arcCurrent}`}>
          <span className={`${styles.figure} ${MACRO_SPEC[key].ink}`}>{formatMacro(amount)}g</span>
        </Ring>
        <span className={styles.abbr}>{MACRO_SPEC[key].abbr}</span>
        <span className={styles.word}>{bound ? `${bound} ` : ""}{over ? "over" : "left"}</span>
      </li>;
    })}</ul>;
  }
  if (panel === "water") {
    const water = data.water, unit = water?.unit ?? "cups";
    return <div className={styles.waterPanel}>
      <Ring share={water ? share(water.cups, water.goal) : 0} size={72} stroke={6} colorClass={styles.arcWater}>
        <span className={styles.waterFigure} aria-hidden="true">{water ? waterNumber(water.cups, unit) : "…"}</span>
      </Ring>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5" aria-hidden="true">
        <span className={styles.word}>{water ? `of ${formatWater(water.goal, unit)}` : "Water"}</span>
        {water && <span className={styles.meta}>
          {water.cups >= water.goal ? "Goal reached" : `${formatWater(water.goal - water.cups, unit)} to go`}
        </span>}
      </span>
      {data.onAddCup && <Button variant="secondary" size="sm" onClick={data.onAddCup} className={styles.cup}>Add {stepPhrase(unit)}</Button>}
    </div>;
  }
  const keys = ringKeys(panel);
  const data_: RingDatum[] = keys.map((key) => ({ key, share: share(data.consumed[key], data.targets[key]) }));
  return <div className={ringStyles.ringsPanel}>
    <LiquidRings rings={data_} size={panel === "rings" ? 232 : 216}>{centre && <span className={ringStyles.pet}>{centre}</span>}</LiquidRings>
    <ul className={`${ringStyles.rings} ${ringStyles.legend}`} aria-hidden="true">{keys.map((key) => {
      const { amount, over } = balance(key, data);
      return <li key={key} data-macro={key} className={ringStyles.legendItem}>
        <span className={ringStyles.legendDot} />
        <span className={ringStyles.legendFigure}>{formatMacro(amount)}{key === "kcal" ? "" : "g"}</span>
        <span>{MACRO_SPEC[key].abbr} {over ? "over" : "left"}</span>
      </li>;
    })}</ul>
  </div>;
}
