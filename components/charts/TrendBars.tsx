"use client";

import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { barPath, bars, columns, niceCeil, plotBox, round, yOf } from "@/lib/charts/geometry";
import { SPRINGS } from "@/lib/design/motion";
import type { TrendMetric } from "@/lib/trends/series";
import styles from "@/components/charts/Charts.module.css";

export type TrendColumn = {
  label: string; rowLabel?: string; describe: string;
  value: number | null; target: number | null; partial: boolean; training?: boolean;
};

export const CHART_WIDTH = 320, CHART_HEIGHT = 160;
const FOOT = 28;
export const METRIC_CLASS: Record<TrendMetric, string> = {
  kcal: styles.kcal, protein: styles.protein, water: styles.water,
  sleep: styles.sleep, activity: styles.activity, weight: styles.weight,
};
export const MACRO_CLASS = { protein: styles.protein, carbs: styles.carbs, fat: styles.fat } as const;

export function ChartFrame({ cols, metric, tone, selected, onSelect, summary, caption, valueHeading,
  periodHeading = "Day", children }: {
  cols: TrendColumn[]; metric: TrendMetric; tone?: string; selected: number | null; onSelect: (index: number) => void;
  summary: string; caption: string; valueHeading: string; periodHeading?: string; children: ReactNode;
}) {
  const box = plotBox(CHART_WIDTH, CHART_HEIGHT, { top: 8, bottom: FOOT });
  const slots = columns(cols.length, box);
  return <div className={`relative ${tone ?? METRIC_CLASS[metric]}`}>
    <svg className={styles.chart} viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} role="img" aria-label={summary}>
      <line className={styles.baseline} x1={box.left} x2={box.right} y1={box.bottom} y2={box.bottom} />
      {children}
      {cols.map((col, i) => <g key={i}>
        {col.training && <circle className={styles.training} cx={round(slots[i].cx)} cy={box.bottom + 6} r={2.5} />}
        <text className={styles.axisLabel} x={round(slots[i].cx)} y={CHART_HEIGHT - 4} textAnchor="middle">{col.label}</text>
      </g>)}
    </svg>
    <div className={styles.hits}>{cols.map((col, i) => <button key={i} type="button" className={`${styles.hit} tap`}
      aria-label={col.describe} aria-pressed={selected === i} onClick={() => onSelect(i)} />)}</div>
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead><tr><th scope="col">{periodHeading}</th><th scope="col">{valueHeading}</th></tr></thead>
      <tbody>{cols.map((col, i) => <tr key={i}><th scope="row">{col.rowLabel ?? col.label}</th><td>{col.describe}</td></tr>)}</tbody>
    </table>
  </div>;
}

export default function TrendBars({ cols, metric, tone, edged = false, selected, onSelect, summary, caption,
  valueHeading, periodHeading }: {
  cols: TrendColumn[]; metric: TrendMetric; tone?: string; edged?: boolean; periodHeading?: string;
  selected: number | null; onSelect: (index: number) => void; summary: string; caption: string; valueHeading: string;
}) {
  const reduce = useReducedMotion() === true;
  const box = plotBox(CHART_WIDTH, CHART_HEIGHT, { top: 8, bottom: FOOT });
  const max = niceCeil(cols.flatMap((col) => [col.value, col.target])) ?? 1;
  const slots = columns(cols.length, box);
  return <ChartFrame cols={cols} metric={metric} tone={tone} selected={selected} onSelect={onSelect} summary={summary}
    caption={caption} valueHeading={valueHeading} periodHeading={periodHeading}>
    {bars(cols.map((c) => c.value), box, max, { fill: 0.56, maxWidth: 28 }).map((bar) => {
      const col = cols[bar.index], dim = selected !== null && selected !== bar.index;
      return <motion.path key={`${bar.index}-${metric}`} data-bar={bar.index} data-partial={col.partial || undefined}
        className={`${styles.bar} ${col.partial ? styles.partial : ""} ${edged ? styles.edged : ""} ${dim ? styles.dimmed : ""}`}
        d={barPath(bar)} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }}
        transition={reduce ? { duration: 0 } : SPRINGS.smooth} />;
    })}
    {cols.map((col, i) => col.target === null ? null : <line key={`t${i}`} className={styles.target} data-target={i}
      x1={round(slots[i].x + 2)} x2={round(slots[i].x + slots[i].width - 2)}
      y1={round(yOf(col.target, 0, max, box))} y2={round(yOf(col.target, 0, max, box))} />)}
  </ChartFrame>;
}
