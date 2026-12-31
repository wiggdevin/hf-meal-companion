"use client";

import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { barPath, bars, columns, niceCeil, plotBox, round, yOf } from "@/lib/charts/geometry";
import { SPRINGS } from "@/lib/design/motion";
import type { TrendMetric } from "@/lib/trends/series";
import styles from "@/components/charts/Charts.module.css";

export type TrendColumn = {
  label: string; rowLabel?: string; describe: string;
  value: number | null; target: number | null; partial: boolean; trained?: boolean;
};
export const CHART_WIDTH = 320, CHART_HEIGHT = 160;
export const METRIC_CLASS: Record<TrendMetric, string> = {
  kcal: styles.kcal, protein: styles.protein, water: styles.water,
  sleep: styles.sleep, activity: styles.activity, weight: styles.weight,
};
export const MACRO_CLASS = { protein: styles.protein, carbs: styles.carbs, fat: styles.fat } as const;
export type ChartFrameProps = {
  cols: TrendColumn[]; metric: TrendMetric; tone?: string; selected: number | null; onSelect: (index: number) => void;
  summary: string; caption: string; valueHeading: string; periodHeading?: string;
};
type FrameCtx = { box: ReturnType<typeof plotBox>; slots: ReturnType<typeof columns>; reduce: boolean };

export function ChartFrame({ cols, metric, tone, selected, onSelect, summary, caption, valueHeading,
  periodHeading = "Day", pad = { top: 8, bottom: 28 }, children }: ChartFrameProps & {
  pad?: { top: number; bottom: number }; children: (ctx: FrameCtx) => ReactNode;
}) {
  const reduce = useReducedMotion() === true;
  const box = plotBox(CHART_WIDTH, CHART_HEIGHT, pad);
  const slots = columns(cols.length, box);
  return <div className={`relative ${tone ?? METRIC_CLASS[metric]}`}>
    <svg className={styles.chart} viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} role="img" aria-label={summary}>
      <line className={styles.baseline} x1={box.left} x2={box.right} y1={box.bottom} y2={box.bottom} />
      {children({ box, slots, reduce })}
      {cols.map((col, i) => <g key={i}>
        {col.trained && <circle className={styles.training} cx={round(slots[i].cx)} cy={box.bottom + 6} r={2.5} />}
        <text className={styles.axisLabel} x={round(slots[i].cx)} y={CHART_HEIGHT - 4} textAnchor="middle">{col.label}</text>
      </g>)}
    </svg>
    <div className={styles.hits}>{cols.map((col, i) => <button key={i} type="button" className={`${styles.hit} tap`}
      aria-label={col.describe} aria-pressed={selected === i} onClick={() => onSelect(i)} />)}</div>
    {/* The box is what is hidden: a table takes the width of its text and would let the page scroll sideways. */}
    <div className="sr-only"><table>
      <caption>{caption}</caption>
      <thead><tr><th scope="col">{periodHeading}</th><th scope="col">{valueHeading}</th></tr></thead>
      <tbody>{cols.map((col, i) => <tr key={i}><th scope="row">{col.rowLabel ?? col.label}</th><td>{col.describe}</td></tr>)}</tbody>
    </table></div>
  </div>;
}

export default function TrendBars({ edged = false, ...frame }: ChartFrameProps & { edged?: boolean }) {
  const { cols, metric, selected } = frame;
  const max = niceCeil(cols.flatMap((col) => [col.value, col.target])) ?? 1;
  return <ChartFrame {...frame}>{({ box, slots, reduce }) => <>
    {bars(cols.map((c) => c.value), box, max, { fill: 0.56, maxWidth: 28 }).map((bar) => {
      const col = cols[bar.index], dim = selected !== null && selected !== bar.index;
      const cls = `${styles.bar} ${col.partial ? styles.partial : ""} ${edged ? styles.edged : ""} ${dim ? styles.dimmed : ""}`;
      return <motion.path key={`${bar.index}-${metric}`} data-bar={bar.index} data-partial={col.partial || undefined}
        className={cls} d={barPath(bar)} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }}
        transition={reduce ? { duration: 0 } : SPRINGS.smooth} />;
    })}
    {cols.map((col, i) => {
      if (col.target === null) return null;
      const y = round(yOf(col.target, 0, max, box));
      return <line key={`t${i}`} className={styles.target} data-target={i}
        x1={round(slots[i].x + 2)} x2={round(slots[i].x + slots[i].width - 2)} y1={y} y2={y} />;
    })}
  </>}</ChartFrame>;
}
